import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); }, unstable_rethrow: vi.fn() }));

import BillingPage from "@/app/(app)/billing/page";
import TestPaymentPage from "@/app/(app)/billing/test-payment/page";
import { POST } from "@/app/api/payments/[provider]/route";
import { retryOrderAction, sendTestPaymentAction, startCheckoutAction } from "@/features/billing/checkout-actions";
import { idleActionState } from "@/features/forms/action-state";
import { getOrder, handlePaymentWebhook, listOrders, orderGateway, ordersNeedingAttention, retryOrder, startCheckout, type OrderItem } from "@/server/billing/orders";
import type { PaymentProvider } from "@/server/billing/provider";
import { changeBilling, getBillingOverview, type BillingChange } from "@/server/billing/subscriptions";
import { testPaymentRequest } from "@/server/billing/test-provider";
import { getDb } from "@/server/db/client";
import { billingEvents, creditLedger, paymentOrders, rateLimitCounters, subscriptions, workspaces } from "@/server/db/schema";

const ADMIN = { id: randomUUID(), authSubject: "user_billing_admin" };
const CUSTOMER = { id: randomUUID(), authSubject: "user_customer" };
const PRICES = { plans: { starter: 50_000, pro: 200_000 }, packs: [{ id: "small", credits: 100, price: 20_000 }] };
const START = new Date("2027-01-10T10:00:00Z");
const LAST_WEEK = new Date(Date.now() - 7 * 24 * 60 * 60_000);

const fake = (overrides: Partial<PaymentProvider> = {}): Record<string, PaymentProvider> => ({ fakepay: {
  id: "fakepay", name: "Fake Pay", isConfigured: () => true, createCheckout: async ({ id }) => ({ url: `https://pay.test/${id}` }), handleWebhook: async () => Response.json({}), ...overrides,
} });
const orders = (provider = "fakepay", now?: Date) => orderGateway(provider, now ? () => now : undefined);

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "payments", slug: `payments-${id}` });
  return id;
}
const PLAN: OrderItem = { kind: "plan", planId: "starter", months: 2 };
const checkout = (workspaceId: string, item: OrderItem = PLAN, { requestKey = randomUUID() as string, now = new Date(), providers = fake() } = {}) => startCheckout({ workspaceId, user: CUSTOMER, item, providerId: "fakepay", requestKey, now }, providers);
const pay = async (workspaceId: string, orderId: string, { reference = `p-${orderId}`, amountUzs, now }: { reference?: string; amountUzs?: number; now?: Date } = {}) =>
  orders("fakepay", now).markPaid({ orderId, reference, amountUzs: amountUzs ?? (await getOrder(workspaceId, orderId))!.amountUzs });
const change = (workspaceId: string, value: BillingChange, now = new Date()) => changeBilling({ workspaceId, change: value, actor: { type: "admin", user: ADMIN }, reason: "test", idempotencyKey: randomUUID(), now });
const actions = async (workspaceId: string) => (await getDb().select().from(billingEvents).where(eq(billingEvents.workspaceId, workspaceId)).orderBy(billingEvents.createdAt)).map(({ action }) => action);

describe.skipIf(!process.env.TEST_DATABASE_URL)("orders and payments", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("BILLING_ENABLED", "true");
    vi.stubEnv("BILLING_PRICES", JSON.stringify(PRICES));
    vi.stubEnv("BILLING_ADMIN_USER_IDS", ADMIN.authSubject);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    await getDb().delete(paymentOrders);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  describe("checkout", () => {
    it("fixes the server's price and gives nothing before payment", async () => {
      const workspaceId = await createWorkspace();
      const { orderId, url } = await checkout(workspaceId);
      expect(url).toBe(`https://pay.test/${orderId}`);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ kind: "plan", planId: "starter", months: 2, amountUzs: 100_000, status: "pending", fulfilledAt: null });
      expect(await getBillingOverview(workspaceId)).toMatchObject({ plan: { id: "free" }, extra: 0 });
      // A later price change does not touch an order that was made.
      vi.stubEnv("BILLING_PRICES", JSON.stringify({ plans: { starter: 90_000 } }));
      expect(await pay(workspaceId, orderId, { amountUzs: 100_000 })).toBe("paid");
    });

    it("makes one order for a repeated request", async () => {
      const workspaceId = await createWorkspace();
      const requestKey = randomUUID();
      const made = await Promise.all(Array.from({ length: 4 }, () => checkout(workspaceId, PLAN, { requestKey })));
      expect(new Set(made.map(({ orderId }) => orderId)).size).toBe(1);
      await expect(checkout(workspaceId, { ...PLAN, months: 3 } as OrderItem, { requestKey })).rejects.toMatchObject({ reason: "key_conflict" });
      await pay(workspaceId, made[0].orderId);
      // Paid already: show the order instead of asking for money again.
      expect((await checkout(workspaceId, PLAN, { requestKey })).url).toBe(`/billing?order=${made[0].orderId}`);
      expect(await listOrders(workspaceId)).toHaveLength(1);
    });

    it("does not reopen an order that expired or whose price changed", async () => {
      const workspaceId = await createWorkspace();
      const requestKey = randomUUID();
      await checkout(workspaceId, PLAN, { requestKey, now: LAST_WEEK });
      await expect(checkout(workspaceId, PLAN, { requestKey })).rejects.toMatchObject({ reason: "key_conflict" });
      const other = randomUUID();
      await checkout(workspaceId, PLAN, { requestKey: other });
      vi.stubEnv("BILLING_PRICES", JSON.stringify({ plans: { starter: 90_000 } }));
      await expect(checkout(workspaceId, PLAN, { requestKey: other })).rejects.toMatchObject({ reason: "key_conflict" });
    });

    it("refuses what is not for sale, a smaller plan, and everything while billing is off", async () => {
      const workspaceId = await createWorkspace();
      for (const item of [{ ...PLAN, planId: "creator" }, { ...PLAN, planId: "free" }, { ...PLAN, planId: "toString" }, { ...PLAN, months: 0 }, { ...PLAN, months: 1.5 }, { ...PLAN, months: 13 }, { kind: "credits", packId: "big" }] as OrderItem[]) await expect(checkout(workspaceId, item)).rejects.toMatchObject({ reason: "not_for_sale" });
      await change(workspaceId, { action: "activate", planId: "pro", months: 1 });
      await expect(checkout(workspaceId)).rejects.toMatchObject({ reason: "lower_plan" });
      await expect(checkout(workspaceId, PLAN, { providers: fake({ isConfigured: () => false }) })).rejects.toMatchObject({ reason: "unavailable" });
      await expect(checkout(workspaceId, PLAN, { providers: fake({ testOnly: true }) })).rejects.toMatchObject({ reason: "unavailable" });
      vi.stubEnv("BILLING_ENABLED", "");
      await expect(checkout(workspaceId)).rejects.toMatchObject({ reason: "unavailable" });
      expect(await listOrders(workspaceId)).toHaveLength(0);
    });

    it("lets the customer try again when the provider does not answer", async () => {
      const workspaceId = await createWorkspace();
      const requestKey = randomUUID();
      await expect(checkout(workspaceId, PLAN, { requestKey, providers: fake({ createCheckout: async () => { throw new Error("down"); } }) })).rejects.toMatchObject({ reason: "provider_failed" });
      expect((await checkout(workspaceId, PLAN, { requestKey })).url).toContain("https://pay.test/");
      expect(await listOrders(workspaceId)).toHaveLength(1);
    });
  });

  describe("a payment", () => {
    it("gives the plan once, however often it is reported", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId);
      const outcomes = await Promise.all(Array.from({ length: 5 }, () => pay(workspaceId, orderId)));
      expect(outcomes.sort()).toEqual(["paid", "repeated", "repeated", "repeated", "repeated"]);
      const [subscription] = await getDb().select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
      expect(subscription).toMatchObject({ planId: "starter", months: 2, status: "active", provider: "fakepay", providerReference: `p-${orderId}` });
      expect(await actions(workspaceId)).toEqual(["activate"]);
      expect((await getOrder(workspaceId, orderId))!.fulfilledAt).not.toBeNull();
    });

    it("gives extra credits once", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId, { kind: "credits", packId: "small" });
      await Promise.all([pay(workspaceId, orderId), pay(workspaceId, orderId)]);
      expect((await getBillingOverview(workspaceId)).extra).toBe(100);
      expect((await getDb().select().from(creditLedger).where(eq(creditLedger.workspaceId, workspaceId))).filter(({ type }) => type === "adjustment")).toHaveLength(1);
    });

    it("is refused for a wrong amount, another provider's order, a second payment and an unknown order", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId);
      expect(await pay(workspaceId, orderId, { amountUzs: 1 })).toBe("wrong_amount");
      expect(await orders("otherpay").markPaid({ orderId, reference: "x", amountUzs: 100_000 })).toBe("not_found");
      expect(await orders("otherpay").find(orderId)).toBeNull();
      expect(await orders().markPaid({ orderId: randomUUID(), reference: "x", amountUzs: 1 })).toBe("not_found");
      expect((await getBillingOverview(workspaceId)).plan.id).toBe("free");
      await pay(workspaceId, orderId);
      expect(await pay(workspaceId, orderId, { reference: "second" })).toBe("already_paid");
    });

    it("cannot pay for two orders", async () => {
      const workspaceId = await createWorkspace();
      const [one, two] = [await checkout(workspaceId), await checkout(workspaceId)];
      const results = await Promise.allSettled([pay(workspaceId, one.orderId, { reference: "same" }), pay(workspaceId, two.orderId, { reference: "same" })]);
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect((await listOrders(workspaceId)).map(({ status }) => status).sort()).toEqual(["paid", "pending"]);
      expect(await actions(workspaceId)).toEqual(["activate"]);
    });

    it("adds months to the same plan and replaces a smaller one at once", async () => {
      const workspaceId = await createWorkspace();
      await change(workspaceId, { action: "activate", planId: "starter", months: 1 }, START);
      await change(workspaceId, { action: "cancel" }, START);
      const more = await checkout(workspaceId, PLAN, { now: START });
      await pay(workspaceId, more.orderId, { now: START });
      expect(await getBillingOverview(workspaceId, START)).toMatchObject({ plan: { id: "starter" }, status: "active", endsAt: new Date("2027-04-10T10:00:00Z") });
      const later = new Date("2027-01-20T10:00:00Z");
      const bigger = await checkout(workspaceId, { kind: "plan", planId: "pro", months: 1 }, { now: later });
      await pay(workspaceId, bigger.orderId, { now: later });
      expect(await getBillingOverview(workspaceId, later)).toMatchObject({ plan: { id: "pro" }, endsAt: new Date("2027-02-20T10:00:00Z"), allowance: 3_000 });
      expect(await actions(workspaceId)).toEqual(["activate", "cancel", "extend", "end", "activate"]);
    });

    it("that arrives late is still accepted, but a new one may not begin", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId, PLAN, { now: LAST_WEEK });
      expect(await orders("fakepay", LAST_WEEK).find(orderId)).toMatchObject({ payable: true, status: "pending", amountUzs: 100_000 });
      expect(await orders().find(orderId)).toMatchObject({ payable: false });
      expect(await pay(workspaceId, orderId)).toBe("paid");
      expect((await getBillingOverview(workspaceId)).plan.id).toBe("starter");
    });

    it("is never lost: what cannot be given waits for an administrator", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId);
      await change(workspaceId, { action: "activate", planId: "pro", months: 1 });
      expect(await pay(workspaceId, orderId)).toBe("paid");
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "paid", fulfilledAt: null });
      expect((await getBillingOverview(workspaceId)).plan.id).toBe("pro");
      await expect(ordersNeedingAttention(CUSTOMER)).rejects.toMatchObject({ reason: "forbidden" });
      await expect(retryOrder(CUSTOMER, orderId)).rejects.toMatchObject({ reason: "forbidden" });
      expect((await ordersNeedingAttention(ADMIN)).map(({ id }) => id)).toEqual([orderId]);
      expect(await retryOrder(ADMIN, orderId)).toBe(false);
      await change(workspaceId, { action: "end" });
      session.current = { user: ADMIN, workspace: { id: randomUUID() } };
      const form = new FormData();
      form.set("orderId", orderId);
      await retryOrderAction(form);
      await retryOrderAction(form);
      expect(await getBillingOverview(workspaceId)).toMatchObject({ plan: { id: "starter" } });
      expect(await ordersNeedingAttention(ADMIN)).toEqual([]);
      expect((await getDb().select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId))).map(({ months }) => months).sort()).toEqual([1, 2]);
    });

    it("is recorded even if the workspace is gone, and its record stays", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId);
      await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
      expect(await pay(workspaceId, orderId)).toBe("paid");
      expect(await ordersNeedingAttention(ADMIN)).toMatchObject([{ id: orderId, status: "paid", fulfilledAt: null }]);
    });

    it("that is refunded is shown to administrators and takes nothing back by itself", async () => {
      const workspaceId = await createWorkspace();
      const { orderId } = await checkout(workspaceId);
      const refund = (reference = `p-${orderId}`) => orders().markRefunded({ orderId, reference });
      await pay(workspaceId, orderId);
      expect(await refund("another")).toBe("other_payment");
      expect((await Promise.all([refund(), refund()])).sort()).toEqual(["refunded", "repeated"]);
      expect(await pay(workspaceId, orderId)).toBe("already_paid");
      expect((await getBillingOverview(workspaceId)).plan.id).toBe("starter");
      expect(await ordersNeedingAttention(ADMIN)).toMatchObject([{ id: orderId, status: "refunded" }]);
    });
  });

  it("opens the same payment page again, and a new order if the page could not be made", async () => {
    const workspaceId = await createWorkspace();
    const requestKey = randomUUID();
    const createCheckout = vi.fn(async ({ id }: { id: string }) => ({ url: `https://pay.test/${id}` }));
    const providers = fake({ createCheckout });
    const first = await checkout(workspaceId, PLAN, { requestKey, providers });
    expect(await checkout(workspaceId, PLAN, { requestKey, providers })).toEqual(first);
    expect(createCheckout).toHaveBeenCalledTimes(1);
    const key = randomUUID();
    createCheckout.mockRejectedValueOnce(new Error("timeout"));
    await expect(checkout(workspaceId, PLAN, { requestKey: key, providers })).rejects.toMatchObject({ reason: "provider_failed" });
    await checkout(workspaceId, PLAN, { requestKey: key, providers });
    const [, failed, retried] = createCheckout.mock.calls.map(([{ id }]) => id);
    expect(retried).not.toBe(failed);
  });

  it("closes an order whose refund is reported before its payment", async () => {
    const workspaceId = await createWorkspace();
    const { orderId } = await checkout(workspaceId);
    expect(await orders().markRefunded({ orderId, reference: `p-${orderId}` })).toBe("refunded");
    expect(await pay(workspaceId, orderId)).toBe("already_paid");
    expect((await getBillingOverview(workspaceId)).plan.id).toBe("free");
  });

  describe("webhook", () => {
    const post = (provider: string, request: Request) => POST(request, { params: Promise.resolve({ provider }) });
    const request = (body: string) => new Request("https://app.test/api/payments/x", { method: "POST", body });

    it("exists only for providers that are switched on, and accepts only signed events", async () => {
      const workspaceId = await createWorkspace();
      const order = { event: "paid" as const, orderId: randomUUID(), reference: "r", amountUzs: 1 };
      for (const id of ["test", "payme", "constructor", "__proto__"]) expect((await post(id, testPaymentRequest(order))).status).toBe(404);
      vi.stubEnv("PAYMENTS_TEST_MODE", "true");
      expect((await post("test", request(JSON.stringify(order)))).status).toBe(401);
      const signed = testPaymentRequest(order);
      expect((await post("test", new Request(signed.url, { method: "POST", headers: signed.headers, body: JSON.stringify({ ...order, orderId: randomUUID() }) }))).status).toBe(401);
      expect((await post("test", testPaymentRequest(order))).status).toBe(409);
      expect((await getBillingOverview(workspaceId)).plan.id).toBe("free");
    });

    it("limits the size, and asks for a repeat after an unexpected problem without showing it", async () => {
      expect((await handlePaymentWebhook("fakepay", request("x".repeat(70_000)), fake())).status).toBe(413);
      const failed = await handlePaymentWebhook("fakepay", request("{}"), fake({ handleWebhook: async () => { throw new Error("secret detail"); } }));
      expect(failed.status).toBe(500);
      expect(await failed.text()).not.toContain("secret");
      const echoed = await handlePaymentWebhook("fakepay", request("body ✓"), fake({ handleWebhook: async (received) => new Response(await received.text()) }));
      expect(await echoed.text()).toBe("body ✓");
    });
  });

  describe("pages", () => {
    const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data; };
    const page = async (order?: string) => renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ order }) }));
    const buy = () => form({ kind: "plan", planId: "starter", months: "1", requestKey: randomUUID(), provider: "test", amountUzs: "1", price: "1" });

    it("lets an administrator go through a whole purchase and refund in test mode", async () => {
      vi.stubEnv("PAYMENTS_TEST_MODE", "true");
      const workspaceId = await createWorkspace();
      session.current = { user: ADMIN, workspace: { id: workspaceId } };
      expect(await page()).toContain("50,000 UZS a month");
      const url = await startCheckoutAction(idleActionState, buy()).then(() => "", (error: Error) => error.message);
      const orderId = url.split("order=")[1];
      expect(url).toBe(`redirect:/billing/test-payment?order=${orderId}`);
      const testPage = () => TestPaymentPage({ searchParams: Promise.resolve({ order: orderId }) });
      expect(renderToStaticMarkup(await testPage())).toContain("Pretend to pay");
      expect(await page(orderId)).toContain("Waiting for payment");
      await expect(sendTestPaymentAction(form({ orderId, event: "paid" }))).rejects.toThrow(`redirect:/billing?order=${orderId}`);
      const html = await page(orderId);
      for (const text of ["You are on Starter until", "Starter plan, 1 month", "50,000 UZS", "Add months"]) expect(html).toContain(text);
      await expect(sendTestPaymentAction(form({ orderId, event: "refunded" }))).rejects.toThrow("redirect:");
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "refunded", amountUzs: 50_000 });
    });

    it("never lets a customer use test payments or another workspace's order", async () => {
      vi.stubEnv("PAYMENTS_TEST_MODE", "true");
      const [mine, other] = [await createWorkspace(), await createWorkspace()];
      const { orderId } = await startCheckout({ workspaceId: mine, user: ADMIN, item: PLAN, providerId: "test", requestKey: randomUUID() });
      session.current = { user: CUSTOMER, workspace: { id: mine } };
      expect(await startCheckoutAction(idleActionState, buy())).toMatchObject({ status: "error", message: "Online payment is not available yet." });
      await expect(TestPaymentPage({ searchParams: Promise.resolve({ order: orderId }) })).rejects.toThrow("NOT_FOUND");
      await sendTestPaymentAction(form({ orderId, event: "paid" })).catch(() => undefined);
      session.current = { user: ADMIN, workspace: { id: other } };
      await expect(TestPaymentPage({ searchParams: Promise.resolve({ order: orderId }) })).rejects.toThrow("NOT_FOUND");
      await sendTestPaymentAction(form({ orderId, event: "paid" })).catch(() => undefined);
      expect(await page(orderId)).not.toContain(orderId);
      expect(await getOrder(other, orderId)).toBeNull();
      expect(await getOrder(mine, orderId)).toMatchObject({ status: "pending" });
    });

    it("shows plans without a way to pay when no provider is connected, and nothing while billing is off", async () => {
      session.current = { user: CUSTOMER, workspace: { id: await createWorkspace() } };
      const html = await page();
      expect(html).toContain("Online payment is not available yet.");
      expect(html).toContain("Not on sale yet");
      expect(html).not.toContain("<form");
      vi.stubEnv("BILLING_ENABLED", "");
      await expect(page()).rejects.toThrow("NOT_FOUND");
    });

    it("limits how often orders can be made", async () => {
      const workspaceId = await createWorkspace();
      for (let index = 0; index < 20; index += 1) await checkout(workspaceId);
      await expect(checkout(workspaceId)).rejects.toMatchObject({ reason: "rate_limited" });
      await getDb().delete(rateLimitCounters);
    });
  });
});
