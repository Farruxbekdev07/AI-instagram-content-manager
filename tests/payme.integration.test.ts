import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/payments/[provider]/route";
import { GET as returnGet, POST as returnPost } from "@/app/api/payments/[provider]/return/route";
import { availableProviders, getOrder, startCheckout, type OrderItem } from "@/server/billing/orders";
import { parseSigned, paymeSignature } from "@/server/billing/payme-checkout";
import { toTiyin } from "@/server/billing/payme-config";
import { getBillingOverview } from "@/server/billing/subscriptions";
import { getDb } from "@/server/db/client";
import { paymentOrders, paymeTransactions, workspaces } from "@/server/db/schema";

// Everything here is made up, and no request leaves the machine: `fetch` is replaced in every test.
const KEY = "fake-merchant-key-for-tests-only-0000";
const CHECKOUT_KEY = "fake-checkout-key";
const ADMIN = { id: randomUUID(), authSubject: "user_billing_admin" };
const CUSTOMER = { id: randomUUID(), authSubject: "user_customer" };
const PLAN: OrderItem = { kind: "plan", planId: "starter", months: 1 };
const PACK: OrderItem = { kind: "credits", packId: "small" };
const TIYIN = 5_000_000;
const HOURS = 60 * 60_000;
const network = vi.fn<typeof fetch>();

const basic = (login: string, key: string) => `Basic ${Buffer.from(`${login}:${key}`).toString("base64")}`;
const post = (provider: string, body: string, headers: Record<string, string> = {}) =>
  POST(new Request(`https://app.test/api/payments/${provider}`, { method: "POST", body, headers }), { params: Promise.resolve({ provider }) });

type Reply = { id: unknown; result?: Record<string, unknown>; error?: { code: number; message: Record<string, string>; data?: string } };
async function raw(body: string, authorization: string | null = basic("Paycom", KEY)): Promise<Reply> {
  const response = await post("payme", body, authorization ? { authorization } : {});
  expect(response.status).toBe(200);
  return response.json() as Promise<Reply>;
}
const rpc = (method: string, params: Record<string, unknown>) => raw(JSON.stringify({ method, params, id: 7 }));
const transactionId = () => randomUUID().replaceAll("-", "").slice(0, 24);

describe("Payme amounts and signatures", () => {
  it("converts so'm to tiyin exactly and refuses anything that would be rounded", () => {
    expect([1, 50_000, 19_999_999, 90_071_992_547_409].map(toTiyin)).toEqual([100, 5_000_000, 1_999_999_900, 9_007_199_254_740_900]);
    for (const amount of [0, -1, 0.1, 50_000.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) expect(() => toTiyin(amount)).toThrow();
  });

  it("signs like Payme's own published examples", () => {
    // The pages show merchant 4056281 and UZS, but their signatures were made with these values.
    expect(paymeSignature("test", { server_callback_url: "http://myshop/callback/", order_id: "TestOrder2", currency: "USD", merchant_id: 1396424, order_desc: "Test payment", amount: 1000, signature: "ignored" })).toBe("91ea7da493a8367410fe3d7f877fb5e0ed666490");
    expect(paymeSignature("test", { version: "1.0.1", order_id: "test_order_id_132412412", currency: "GEL", merchant_id: 1396424, order_desc: "Test order", amount: 10025, response_url: "https://example.com/thankyoupage", server_callback_url: "https://example.com/api/callback" })).toBe("7f52380cefaf3cb793746e2deeb56cf7cd75d532");
    expect(paymeSignature("test", { order_id: "TestOrder2", version: "1.0.1", merchant_id: "1396424", rrn: "", fee: null })).toBe("bb0798a53ab63eb99584859ba46deb9d461b3993");
  });

  it("keeps numbers as they were written", () => {
    expect(parseSigned('{"payment_id": 9007199254740993123, "fee": 0.0, "n": -1e5, "text": "a \\" 12 {\\"x\\": 3}", "none": null}')).toEqual({ payment_id: "9007199254740993123", fee: "0.0", n: "-1e5", text: 'a " 12 {"x": 3}', none: null });
  });
});

describe("return from the payment page", () => {
  it("turns Payme's POST into an ordinary visit and never leaves the site", () => {
    const id = randomUUID();
    const at = (query: string) => new Request(`https://app.test/api/payments/payme-checkout/return${query}`, { method: "POST", body: "order_status=approved" });
    expect(returnPost(at(`?order=${id}`)).headers.get("location")).toBe(`/billing?order=${id}`);
    expect(returnPost(at(`?order=${id}`)).status).toBe(303);
    expect(returnGet(at("?order=https://evil.test")).headers.get("location")).toBe("/billing");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Payme", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    for (const [name, value] of Object.entries({
      BILLING_ENABLED: "true", BILLING_PRICES: JSON.stringify({ plans: { starter: 50_000 }, packs: [{ id: "small", credits: 100, price: 50_000 }] }), BILLING_ADMIN_USER_IDS: ADMIN.authSubject, NEXT_PUBLIC_APP_URL: "https://app.test",
      PAYME_MODE: "live", PAYME_MERCHANT_ID: "587f72c72cac0d162c722ae2", PAYME_MERCHANT_KEY: KEY, PAYME_MERCHANT_LOGIN: "", PAYME_CHECKOUT_MERCHANT_ID: "1234567", PAYME_CHECKOUT_KEY: CHECKOUT_KEY, PAYMENTS_TEST_MODE: "",
    })) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    network.mockReset().mockRejectedValue(new Error("no network in tests"));
    vi.stubGlobal("fetch", network);
    await getDb().delete(paymeTransactions);
    await getDb().delete(paymentOrders);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function buy(providerId = "payme", item: OrderItem = PLAN, user = CUSTOMER) {
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "payme", slug: `payme-${workspaceId}` });
    return { workspaceId, ...(await startCheckout({ workspaceId, user, item, providerId, requestKey: randomUUID() })) };
  }
  const given = async (workspaceId: string) => { const { plan, extra } = await getBillingOverview(workspaceId); return { plan: plan.id, extra }; };
  const NOTHING = { plan: "free", extra: 0 };

  it("is absent until it is configured, and each product needs only its own keys", async () => {
    const ids = (user = CUSTOMER) => availableProviders(user).map(({ id }) => id);
    expect(ids()).toEqual(["payme", "payme-checkout"]);
    vi.stubEnv("PAYME_CHECKOUT_KEY", "");
    expect(ids()).toEqual(["payme"]);
    for (const [name, value] of [["PAYME_MODE", ""], ["PAYME_MODE", "yes"], ["PAYME_MERCHANT_KEY", ""], ["PAYME_MERCHANT_ID", "a;b=c"], ["NEXT_PUBLIC_APP_URL", "http://app.test"], ["NEXT_PUBLIC_APP_URL", ""]]) {
      const before = process.env[name]!;
      vi.stubEnv(name, value);
      expect(ids()).toEqual([]);
      expect((await post("payme", "{}")).status).toBe(404);
      vi.stubEnv(name, before);
    }
    // The published test account must not sell for real: everyone knows its key.
    vi.stubEnv("PAYME_CHECKOUT_KEY", "test");
    vi.stubEnv("PAYME_CHECKOUT_MERCHANT_ID", "4056281");
    expect(ids()).toEqual(["payme"]);
  });

  it("offers the sandbox to administrators only, next to the pretend provider", async () => {
    vi.stubEnv("PAYME_MODE", "test");
    vi.stubEnv("PAYMENTS_TEST_MODE", "true");
    expect(availableProviders(CUSTOMER)).toEqual([]);
    expect(availableProviders(ADMIN).map(({ id }) => id)).toEqual(["payme", "payme-checkout", "test"]);
    expect((await buy("payme", PLAN, ADMIN)).url).toMatch(/^https:\/\/test\.paycom\.uz\//);
    await expect(buy()).rejects.toMatchObject({ reason: "unavailable" });
  });

  describe("Merchant API", () => {
    const account = (orderId: string) => ({ account: { order_id: orderId } });
    const create = (orderId: string, id: string, { amount = TIYIN, time = Date.now() } = {}) => rpc("CreateTransaction", { id, time, amount, ...account(orderId) });
    const code = async (reply: Promise<Reply>) => (await reply).error?.code;

    it("sends the customer to a link with the order and the amount in tiyin, without any request", async () => {
      const { url, orderId } = await buy();
      const [, base, params] = /^(https:\/\/[^/]+)\/(.+)$/.exec(url)!;
      expect(base).toBe("https://checkout.paycom.uz");
      expect(Buffer.from(params, "base64").toString()).toBe(`m=587f72c72cac0d162c722ae2;ac.order_id=${orderId};a=${TIYIN};c=https://app.test/billing`);
      expect(network).not.toHaveBeenCalled();
    });

    it("gives the plan only when the payment is performed, and answers repeats the same", async () => {
      const { workspaceId, orderId } = await buy();
      const id = transactionId();
      expect(await rpc("CheckPerformTransaction", { amount: TIYIN, ...account(orderId) })).toEqual({ id: 7, result: { allow: true } });
      const time = Date.now() - 1_000;
      const created = await create(orderId, id, { time });
      expect(created.result).toEqual({ create_time: expect.any(Number), transaction: orderId, state: 1 });
      expect(await create(orderId, id, { time })).toEqual(created);
      expect(await given(workspaceId)).toEqual(NOTHING);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "pending" });

      const performed = await Promise.all(Array.from({ length: 4 }, () => rpc("PerformTransaction", { id })));
      expect(performed[0].result).toEqual({ transaction: orderId, perform_time: expect.any(Number), state: 2 });
      for (const reply of performed) expect(reply).toEqual(performed[0]);
      expect(await given(workspaceId)).toEqual({ plan: "starter", extra: 0 });
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "paid", providerReference: id });
      expect((await rpc("CheckTransaction", { id })).result).toEqual({ create_time: created.result!.create_time, perform_time: performed[0].result!.perform_time, cancel_time: 0, transaction: orderId, state: 2, reason: null });
      // Paid: nobody can pay a second time.
      expect(await code(create(orderId, transactionId()))).toBe(-31051);
      expect(await code(rpc("CheckPerformTransaction", { amount: TIYIN, ...account(orderId) }))).toBe(-31051);
    });

    it("gives credits once for repeated calls", async () => {
      const { workspaceId, orderId } = await buy("payme", PACK);
      const id = transactionId();
      const made = await Promise.all([create(orderId, id), create(orderId, id), create(orderId, id)]);
      for (const reply of made) expect(reply).toEqual(made[0]);
      expect(made[0].error).toBeUndefined();
      await Promise.all([rpc("PerformTransaction", { id }), rpc("PerformTransaction", { id })]);
      expect(await given(workspaceId)).toEqual({ plan: "free", extra: 100 });
    });

    it("refuses everything without the right key, whatever is asked", async () => {
      const { workspaceId, orderId } = await buy();
      const body = JSON.stringify({ method: "CreateTransaction", params: { id: transactionId(), time: Date.now(), amount: TIYIN, ...account(orderId) }, id: 3 });
      for (const header of [null, "", "Bearer x", "Basic", basic("Paycom", "wrong"), basic("Paycom", ""), basic("paycom", KEY), basic("Paycom", `${KEY}x`), `Basic ${KEY}`]) {
        expect(await raw(body, header)).toMatchObject({ id: 3, error: { code: -32504 } });
      }
      expect((await raw("not json", null)).error!.code).toBe(-32504);
      expect(await getDb().select().from(paymeTransactions)).toEqual([]);
      expect(await given(workspaceId)).toEqual(NOTHING);
      vi.stubEnv("PAYME_MERCHANT_LOGIN", "Other");
      expect((await raw(body)).error!.code).toBe(-32504);
      expect((await raw(body, basic("Other", KEY))).error).toBeUndefined();
    });

    it("refuses a wrong amount, also so'm instead of tiyin", async () => {
      const { orderId } = await buy();
      for (const amount of [1, 50_000, TIYIN - 1, TIYIN + 1, TIYIN * 100]) {
        expect(await code(rpc("CheckPerformTransaction", { amount, ...account(orderId) }))).toBe(-31001);
        expect(await code(create(orderId, transactionId(), { amount }))).toBe(-31001);
      }
      for (const amount of [0, -5, 1.5, String(TIYIN)]) expect(await code(rpc("CheckPerformTransaction", { amount, ...account(orderId) }))).toBe(-32600);
      const id = transactionId();
      await create(orderId, id);
      expect(await code(create(orderId, id, { amount: TIYIN + 1 }))).toBe(-31008);
    });

    it("refuses unknown orders and orders of other providers, naming the field", async () => {
      vi.stubEnv("PAYMENTS_TEST_MODE", "true");
      const other = await buy("test", PLAN, ADMIN);
      for (const order of [randomUUID(), "197", "", 5, null, other.orderId]) {
        const reply = await rpc("CreateTransaction", { id: transactionId(), time: Date.now(), amount: TIYIN, account: { order_id: order } });
        expect(reply.error).toMatchObject({ code: -31050, data: "order_id", message: { ru: expect.any(String), uz: expect.any(String), en: expect.any(String) } });
      }
      expect(await code(rpc("CheckPerformTransaction", { amount: TIYIN, account: {} }))).toBe(-31050);
    });

    it("lets one payment at a time hold an order, and never moves a payment to another order", async () => {
      const [one, two] = [await buy(), await buy()];
      const ids = [transactionId(), transactionId()];
      const replies = await Promise.all(ids.map((id) => create(one.orderId, id)));
      expect(replies.map(({ error }) => error?.code).sort()).toEqual([-31008, undefined]);
      const winner = ids[replies.findIndex(({ result }) => result)];
      expect(await code(rpc("CheckPerformTransaction", { amount: TIYIN, ...account(one.orderId) }))).toBe(-31052);
      expect(await code(create(two.orderId, winner))).toBe(-31008);
      // Canceled: the customer may try again.
      await rpc("CancelTransaction", { id: winner, reason: 3 });
      expect((await create(one.orderId, transactionId())).result).toMatchObject({ state: 1 });
    });

    it("cancels before the payment, and then it can no longer be performed", async () => {
      const { workspaceId, orderId } = await buy();
      const id = transactionId();
      await create(orderId, id);
      const canceled = await rpc("CancelTransaction", { id, reason: 3 });
      expect(canceled.result).toEqual({ transaction: orderId, cancel_time: expect.any(Number), state: -1 });
      expect(await rpc("CancelTransaction", { id, reason: 5 })).toEqual(canceled);
      expect(await code(rpc("PerformTransaction", { id }))).toBe(-31008);
      expect(await code(create(orderId, id))).toBe(-31008);
      expect((await rpc("CheckTransaction", { id })).result).toMatchObject({ state: -1, reason: 3, perform_time: 0, cancel_time: canceled.result!.cancel_time });
      expect(await given(workspaceId)).toEqual(NOTHING);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "pending" });
    });

    it("records a refund after the payment", async () => {
      const { workspaceId, orderId } = await buy();
      const id = transactionId();
      await create(orderId, id);
      await rpc("PerformTransaction", { id });
      const canceled = await rpc("CancelTransaction", { id, reason: 5 });
      expect(canceled.result).toMatchObject({ state: -2 });
      expect(await rpc("CancelTransaction", { id, reason: 5 })).toEqual(canceled);
      expect(await code(rpc("PerformTransaction", { id }))).toBe(-31008);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "refunded" });
      expect((await rpc("CheckTransaction", { id })).result).toMatchObject({ state: -2, reason: 5, perform_time: expect.any(Number) });
    });

    it("gives up after 12 hours, counted from Payme's time, and frees the order", async () => {
      const { workspaceId, orderId } = await buy();
      const id = transactionId();
      expect(await code(create(orderId, transactionId(), { time: Date.now() - 12 * HOURS - 1_000 }))).toBe(-31008);
      await create(orderId, id);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 12 * HOURS + 1_000 });
      expect(await code(rpc("PerformTransaction", { id }))).toBe(-31008);
      expect((await rpc("CheckTransaction", { id })).result).toMatchObject({ state: -1, reason: 4, cancel_time: Date.now() });
      expect(await given(workspaceId)).toEqual(NOTHING);
      expect((await create(orderId, transactionId())).result).toMatchObject({ state: 1 });
    });

    it("performs a payment begun in time although the order has expired since, but begins no new one", async () => {
      const { workspaceId, orderId } = await buy();
      const id = transactionId();
      await create(orderId, id);
      await getDb().update(paymentOrders).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(paymentOrders.id, orderId));
      expect((await rpc("PerformTransaction", { id })).result).toMatchObject({ state: 2 });
      expect((await given(workspaceId)).plan).toBe("starter");
      const late = await buy();
      await getDb().update(paymentOrders).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(paymentOrders.id, late.orderId));
      expect(await code(create(late.orderId, transactionId()))).toBe(-31051);
    });

    it("knows nothing about unknown transactions", async () => {
      for (const method of ["PerformTransaction", "CheckTransaction", "CancelTransaction"]) expect(await code(rpc(method, { id: transactionId(), reason: 1 }))).toBe(-31003);
    });

    it("lists transactions by Payme's time, both ends included", async () => {
      const now = Date.now();
      const made: string[] = [];
      for (const time of [now - 1_000, now - 3_000, now - 2_000]) {
        const { orderId } = await buy();
        made.push(transactionId());
        await create(orderId, made.at(-1)!, { time });
      }
      const list = async (from: number, to: number) => (await rpc("GetStatement", { from, to })).result!.transactions as Record<string, unknown>[];
      expect((await list(now - 3_000, now - 1_000)).map(({ id }) => id)).toEqual([made[1], made[2], made[0]]);
      const [only] = await list(now - 2_000, now - 1_500);
      expect(only).toEqual({ id: made[2], time: now - 2_000, amount: TIYIN, account: { order_id: only.transaction }, create_time: expect.any(Number), perform_time: 0, cancel_time: 0, transaction: expect.any(String), state: 1, reason: null });
      expect(await list(1, 2)).toEqual([]);
    });

    it("explains broken requests, and hides its own failures", async () => {
      expect(await raw("{")).toMatchObject({ id: null, error: { code: -32700 } });
      for (const body of ["null", "[]", "5", '{"id":1}', '{"method":"CheckTransaction","id":1}', '{"method":"CheckTransaction","params":{},"id":1}']) expect((await raw(body)).error!.code).toBe(-32600);
      for (const method of ["ChangePassword", "toString", "__proto__"]) expect((await rpc(method, {})).error).toMatchObject({ code: -32601, data: method });
      // PostgreSQL cannot hold this character, so the query itself fails.
      const reply = await rpc("CheckTransaction", { id: "secret\u0000" });
      expect(reply.error!.code).toBe(-32400);
      expect(JSON.stringify(reply)).not.toMatch(/secret|select|payme_transactions/);
    });
  });

  describe("payment page API", () => {
    const PAGE = "https://pay.payme.uz/merchants/x/default/index.html?token=abc";
    const answers = (response: unknown, status = 200) => network.mockImplementation(async () => Response.json({ response }, { status }));
    beforeEach(() => { answers({ response_status: "success", checkout_url: PAGE, payment_id: "805230052" }); });
    const event = (orderId: string, values: Record<string, unknown> = {}) => ({
      order_id: orderId, merchant_id: 1234567, payment_id: 805243692, order_status: "approved", response_status: "success", tran_type: "purchase", amount: String(TIYIN), actual_amount: String(TIYIN), currency: "UZS", actual_currency: "UZS",
      reversal_amount: "0", rrn: "", fee: "", additional_info: '{"client_fee": 0.0, "is_test": false}', ...values,
    });
    const callback = (body: Record<string, unknown>, key = CHECKOUT_KEY) => post("payme-checkout", JSON.stringify({ ...body, signature: paymeSignature(key, body) }));
    const outcome = async (body: Record<string, unknown>) => { const response = await callback(body); return [response.status, ((await response.json()) as { outcome: string }).outcome]; };

    it("asks for the page with a signed order in tiyin and uses the returned checkout_url", async () => {
      const { url, orderId } = await buy("payme-checkout");
      expect(url).toBe(PAGE);
      const [address, init] = network.mock.calls[0];
      expect(address).toBe("https://pay.payme.uz/api/checkout/url");
      const { request } = JSON.parse(String(init!.body)) as { request: Record<string, unknown> };
      expect(request).toMatchObject({ order_id: orderId, merchant_id: 1234567, amount: TIYIN, currency: "UZS", order_desc: "Starter plan, 1 month", server_callback_url: "https://app.test/api/payments/payme-checkout", response_url: `https://app.test/api/payments/payme-checkout/return?order=${orderId}` });
      expect(request.lifetime).toBeGreaterThan(23 * 3600);
      expect(request.signature).toBe(paymeSignature(CHECKOUT_KEY, request));
      expect(String(init!.body)).not.toContain(CHECKOUT_KEY);
    });

    it("gives nothing and shows a plain error when Payme refuses, fails, or answers with a strange address", async () => {
      const refused = expect.objectContaining({ reason: "provider_failed" });
      answers({ response_status: "failure", error_code: 1014, error_message: "Invalid signature" });
      await expect(buy("payme-checkout")).rejects.toEqual(refused);
      answers({}, 502);
      await expect(buy("payme-checkout")).rejects.toEqual(refused);
      for (const checkout_url of ["http://pay.payme.uz/x", "https://payme.uz.evil.test/x", "https://evilpayme.uz/x", "javascript:alert(1)"]) {
        answers({ response_status: "success", checkout_url });
        await expect(buy("payme-checkout")).rejects.toEqual(refused);
      }
      network.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
      await expect(buy("payme-checkout")).rejects.toEqual(refused);
      // The other ways to pay go on working.
      vi.stubEnv("PAYMENTS_TEST_MODE", "true");
      expect((await buy("test", PLAN, ADMIN)).url).toContain("/billing/test-payment");
    });

    it("gives the plan once for an approved payment, however often it is reported", async () => {
      const { workspaceId, orderId } = await buy("payme-checkout");
      for (const order_status of ["created", "processing", "declined", "expired"]) expect(await outcome(event(orderId, { order_status }))).toEqual([200, "noted"]);
      expect(await given(workspaceId)).toEqual(NOTHING);
      const results = await Promise.all(Array.from({ length: 4 }, () => outcome(event(orderId))));
      expect(results.map(([, name]) => name).sort()).toEqual(["paid", "repeated", "repeated", "repeated"]);
      expect(results.every(([status]) => status === 200)).toBe(true);
      expect(await given(workspaceId)).toEqual({ plan: "starter", extra: 0 });
      expect(await outcome(event(orderId, { payment_id: 1 }))).toEqual([409, "already_paid"]);
    });

    it("refuses a callback that is unsigned, signed with another key or changed", async () => {
      const { workspaceId, orderId } = await buy("payme-checkout");
      const signed = { ...event(orderId, { amount: "1" }), signature: "" };
      signed.signature = paymeSignature(CHECKOUT_KEY, signed);
      for (const body of [event(orderId), { ...event(orderId), signature: "" }, { ...signed, amount: String(TIYIN) }, { ...signed, signature: signed.signature.toUpperCase() }, [], null, 5]) expect((await post("payme-checkout", JSON.stringify(body))).status).toBe(401);
      expect((await callback(event(orderId), "another")).status).toBe(401);
      expect((await post("payme-checkout", "{")).status).toBe(400);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "pending" });
      expect(await given(workspaceId)).toEqual(NOTHING);
    });

    it("refuses signed events that do not match the order", async () => {
      const { workspaceId, orderId } = await buy("payme-checkout");
      const merchantOrder = await buy("payme");
      for (const [values, reason] of [
        [{ amount: "50000", actual_amount: "50000" }, "wrong_amount"], [{ actual_amount: "100" }, "wrong_amount"], [{ currency: "USD" }, "wrong_currency"], [{ actual_currency: "USD" }, "wrong_currency"], [{ merchant_id: 999 }, "other_merchant"],
        [{ order_id: randomUUID() }, "not_found"], [{ order_id: "TestOrder2" }, "not_found"], [{ order_id: merchantOrder.orderId }, "not_found"], [{ tran_type: "verification" }, "other_operation"], [{ reversal_amount: "100" }, "partly_refunded"],
        [{ additional_info: '{"is_test": true}' }, "test_payment"],
      ] as const) expect(await outcome(event(orderId, values))).toEqual([409, reason]);
      expect(await given(workspaceId)).toEqual(NOTHING);
      expect(await given(merchantOrder.workspaceId)).toEqual(NOTHING);
    });

    it("records a refund, and a delayed approval after it gives nothing", async () => {
      const { workspaceId, orderId } = await buy("payme-checkout", PACK);
      const reversed = event(orderId, { order_status: "reversed", reversal_amount: String(TIYIN) });
      expect(await outcome(event(orderId))).toEqual([200, "paid"]);
      expect(await outcome(reversed)).toEqual([200, "refunded"]);
      expect(await outcome(reversed)).toEqual([200, "repeated"]);
      expect(await outcome(event(orderId))).toEqual([200, "repeated"]);
      expect(await getOrder(workspaceId, orderId)).toMatchObject({ status: "refunded" });
      const early = await buy("payme-checkout", PACK);
      const own = { payment_id: 42 };
      expect(await outcome({ ...event(early.orderId, own), order_status: "reversed" })).toEqual([200, "refunded"]);
      expect(await outcome(event(early.orderId, own))).toEqual([200, "repeated"]);
      expect(await given(early.workspaceId)).toEqual(NOTHING);
    });
  });
});
