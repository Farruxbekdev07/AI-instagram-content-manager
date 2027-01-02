import "server-only";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { orderItem } from "@/features/billing/order-text";
import { getDb, type Transaction } from "../db/client";
import { paymentOrders, type PaymentOrder, type Subscription } from "../db/schema";
import { logger } from "../logger";
import { consumeRateLimit } from "../rate-limit";
import { billingConfig, billingEnabled, billingPrices, isBillingAdmin, PLAN_IDS, PlanLimitError, type PlanId } from "./config";
import { syncAccount } from "./credits";
import { PAYMENT_PROVIDERS, type OrderGateway, type OrderOperations, type PaidOutcome, type PaymentProvider, type RefundOutcome } from "./provider";
import { BillingChangeError, changeBillingIn, type BillingChange } from "./subscriptions";
import { testPaymentRequest } from "./test-provider";

const ORDER_LIFETIME_MS = 24 * 60 * 60_000;
const MAX_WEBHOOK_BYTES = 64 * 1024;
export const MAX_ORDER_MONTHS = 12;

const CHECKOUT_ERRORS = {
  unavailable: "Online payment is not available yet.",
  not_for_sale: "This is not for sale right now. Reload the page.",
  lower_plan: "You are on a larger plan. You can buy a smaller one when it ends.",
  key_conflict: "This order was already used. Reload the page and try again.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  provider_failed: "The payment page could not be opened. Nothing was paid. Try again.",
} as const;

export class CheckoutError extends Error {
  constructor(readonly reason: keyof typeof CHECKOUT_ERRORS) {
    super(CHECKOUT_ERRORS[reason]);
    this.name = "CheckoutError";
  }
}

type Customer = { authSubject: string };
export type OrderItem = { kind: "plan"; planId: string; months: number } | { kind: "credits"; packId: string };

export const availableProviders = (user: Customer, providers = PAYMENT_PROVIDERS): PaymentProvider[] =>
  billingEnabled() ? Object.values(providers).filter((provider) => provider.isConfigured() && (!provider.testOnly || isBillingAdmin(user))) : [];

/** What buying a plan does to the one the workspace has. Null: it would be a step down, which a payment must not do. */
export function purchaseEffect(current: Pick<Subscription, "planId"> | null, planId: string): "activate" | "extend" | "upgrade" | null {
  if (!current) return "activate";
  if (current.planId === planId) return "extend";
  return PLAN_IDS.indexOf(planId as PlanId) > PLAN_IDS.indexOf(current.planId as PlanId) ? "upgrade" : null;
}

/** The server's price and contents; the browser only names what it wants. */
function priced(item: OrderItem) {
  const { plans, packs } = billingPrices();
  if (item.kind === "credits") {
    const pack = packs.find(({ id }) => id === item.packId);
    return pack ? { kind: "credits" as const, planId: null, months: null, credits: pack.credits, amountUzs: pack.price } : null;
  }
  // Own keys only: the name comes from the browser.
  const monthly = Object.hasOwn(plans, item.planId) ? plans[item.planId as keyof typeof plans] : undefined;
  if (!monthly || !Number.isInteger(item.months) || item.months < 1 || item.months > MAX_ORDER_MONTHS) return null;
  return { kind: "plan" as const, planId: item.planId, months: item.months, credits: null, amountUzs: monthly * item.months };
}

/** Creates an order and returns where to pay. `workspaceId` and `user` come from the session. Repeating `requestKey` returns to the same order. */
export async function startCheckout({ workspaceId, user, item, providerId, requestKey, now = new Date() }: { workspaceId: string; user: Customer; item: OrderItem; providerId: string; requestKey: string; now?: Date }, providers = PAYMENT_PROVIDERS): Promise<{ orderId: string; url: string }> {
  const provider = availableProviders(user, providers).find(({ id }) => id === providerId);
  if (!provider) throw new CheckoutError("unavailable");
  const offer = priced(item);
  if (!offer) throw new CheckoutError("not_for_sale");
  if (!(await consumeRateLimit("checkouts", workspaceId))) throw new CheckoutError("rate_limited");

  const order = await getDb().transaction(async (tx) => {
    const { subscription } = await syncAccount(tx, workspaceId, now);
    await tx.insert(paymentOrders).values({ ...offer, workspaceId, provider: provider.id, idempotencyKey: requestKey, expiresAt: new Date(now.getTime() + ORDER_LIFETIME_MS) }).onConflictDoNothing({ target: [paymentOrders.workspaceId, paymentOrders.idempotencyKey] });
    const [saved] = await tx.select().from(paymentOrders).where(and(eq(paymentOrders.workspaceId, workspaceId), eq(paymentOrders.idempotencyKey, requestKey)));
    if (saved.kind !== offer.kind || saved.planId !== offer.planId || saved.months !== offer.months || saved.credits !== offer.credits || saved.provider !== provider.id) throw new CheckoutError("key_conflict");
    // Thrown inside the transaction, so a refused order is not kept.
    if (saved.status === "pending" && offer.planId && !purchaseEffect(subscription, offer.planId)) throw new CheckoutError("lower_plan");
    return saved;
  });
  const returnPath = `/billing?order=${order.id}`;
  if (order.status !== "pending") return { orderId: order.id, url: returnPath };
  // Also covers a price that changed since: the order would ask for the old one.
  if (order.expiresAt <= now || order.amountUzs !== offer.amountUzs) throw new CheckoutError("key_conflict");
  if (order.checkoutUrl) return { orderId: order.id, url: order.checkoutUrl };
  try {
    const { url } = await provider.createCheckout({ id: order.id, amountUzs: order.amountUzs, description: orderItem(order), expiresAt: order.expiresAt, returnPath });
    await getDb().update(paymentOrders).set({ checkoutUrl: url }).where(eq(paymentOrders.id, order.id));
    logger.info("checkout_started", { orderId: order.id, provider: provider.id });
    return { orderId: order.id, url };
  } catch (error) {
    logger.error("checkout_failed", error, { orderId: order.id, provider: provider.id });
    // The provider may know this order already and refuse it a second time, so the next try makes a new one.
    await getDb().update(paymentOrders).set({ idempotencyKey: `failed:${order.id}`, expiresAt: now }).where(and(eq(paymentOrders.id, order.id), isNull(paymentOrders.checkoutUrl)));
    throw new CheckoutError("provider_failed");
  }
}

/**
 * Gives what was paid for, judged by what the workspace has now. If that is not
 * possible the payment is still recorded, and waits for an administrator.
 */
async function fulfill(tx: Transaction, order: PaymentOrder, now: Date): Promise<boolean> {
  const change = (value: BillingChange, step: string) => (inner: Transaction) => changeBillingIn(inner, {
    workspaceId: order.workspaceId, change: value, actor: { type: "provider", provider: order.provider, reference: order.providerReference ?? undefined }, reason: `Order ${order.id}`, idempotencyKey: `${order.id}:${step}`, now,
  });
  try {
    // A savepoint: what fails here must not undo the record of the payment.
    await tx.transaction(async (inner) => {
      if (order.kind === "credits") {
        await change({ action: "adjust_credits", credits: order.credits! }, "credits")(inner);
        return;
      }
      const months = order.months!;
      const planId = order.planId as Exclude<PlanId, "free">;
      const { subscription } = await syncAccount(inner, order.workspaceId, now);
      const effect = purchaseEffect(subscription, planId);
      if (!effect) throw new CheckoutError("lower_plan");
      if (effect === "upgrade") await change({ action: "end" }, "end")(inner);
      await change(effect === "extend" ? { action: "extend", months } : { action: "activate", planId, months }, "plan")(inner);
    });
  } catch (error) {
    const known = error instanceof BillingChangeError || error instanceof CheckoutError || error instanceof PlanLimitError;
    // The workspace was deleted after the order was made.
    const gone = (error as { cause?: { code?: unknown } }).cause?.code === "23503";
    if (!known && !gone) throw error;
    logger.error("paid_order_not_fulfilled", error, { orderId: order.id, reason: known ? error.reason : "workspace_gone" });
    return false;
  }
  await tx.update(paymentOrders).set({ fulfilledAt: now }).where(eq(paymentOrders.id, order.id));
  return true;
}

/** The orders of one provider, as that provider may see and change them, inside a transaction. */
function orderOperations(tx: Transaction, provider: string, now: () => Date): OrderOperations {
  const own = (orderId: string) => and(eq(paymentOrders.id, orderId), eq(paymentOrders.provider, provider));
  const locked = async (orderId: string) => (await tx.select().from(paymentOrders).where(own(orderId)).for("update"))[0];
  const report = <T extends string>(event: string, orderId: string, outcome: T): T => {
    logger.info(event, { orderId, provider, outcome });
    return outcome;
  };
  return {
    async find(orderId) {
      const order = await locked(orderId);
      return order ? { id: order.id, amountUzs: order.amountUzs, status: order.status, reference: order.providerReference, payable: order.status === "pending" && order.expiresAt > now() } : null;
    },
    async markPaid({ orderId, reference, amountUzs }) {
      const done = (outcome: PaidOutcome) => report("payment_reported", orderId, outcome);
      const order = await locked(orderId);
      if (!order) return done("not_found");
      if (order.amountUzs !== amountUzs) return done("wrong_amount");
      if (order.status !== "pending") {
        if (order.status !== "paid" || order.providerReference !== reference) return done("already_paid");
        if (!order.fulfilledAt) await fulfill(tx, order, now());
        return done("repeated");
      }
      // The unique index makes one payment pay for one order, also if both arrive at once.
      const [paid] = await tx.update(paymentOrders).set({ status: "paid", providerReference: reference, paidAt: now() }).where(own(orderId)).returning();
      await fulfill(tx, paid, now());
      return done("paid");
    },
    async markRefunded({ orderId, reference }) {
      const done = (outcome: RefundOutcome) => report("payment_refund_reported", orderId, outcome);
      const order = await locked(orderId);
      if (!order) return done("not_found");
      if (order.status !== "pending" && order.providerReference !== reference) return done("other_payment");
      if (order.status === "refunded") return done("repeated");
      await tx.update(paymentOrders).set({ status: "refunded", providerReference: reference, paidAt: order.paidAt ?? now(), refundedAt: now() }).where(own(orderId));
      return done("refunded");
    },
  };
}

export function orderGateway(provider: string, now = () => new Date()): OrderGateway {
  const transaction: OrderGateway["transaction"] = (work) => getDb().transaction((tx) => work(orderOperations(tx, provider, now), tx));
  return {
    transaction,
    find: (orderId) => transaction((orders) => orders.find(orderId)),
    markPaid: (payment) => transaction((orders) => orders.markPaid(payment)),
    markRefunded: (refund) => transaction((orders) => orders.markRefunded(refund)),
  };
}

/** Passes a provider's call to its adapter. Unknown and switched-off providers do not exist. */
export async function handlePaymentWebhook(providerId: string, request: Request, providers = PAYMENT_PROVIDERS): Promise<Response> {
  const provider = Object.hasOwn(providers, providerId) ? providers[providerId] : undefined;
  if (!provider?.isConfigured()) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of (request.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_WEBHOOK_BYTES) return Response.json({ error: "Too large." }, { status: 413 });
      chunks.push(chunk);
    }
    return await provider.handleWebhook(new Request(request.url, { method: "POST", headers: request.headers, body: Buffer.concat(chunks) }), orderGateway(provider.id));
  } catch (error) {
    // Not a success, so the provider sends it again.
    logger.error("payment_webhook_failed", error, { provider: provider.id });
    return Response.json({ error: "The event could not be processed." }, { status: 500 });
  }
}

/** One order of this workspace, for showing. */
export async function getOrder(workspaceId: string, orderId: string): Promise<PaymentOrder | null> {
  const [order] = await getDb().select().from(paymentOrders).where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.workspaceId, workspaceId)));
  return order ?? null;
}

/** Paid and refunded orders, and ones that can still be paid. */
export function listOrders(workspaceId: string, now = new Date()): Promise<PaymentOrder[]> {
  return getDb().select().from(paymentOrders)
    .where(and(eq(paymentOrders.workspaceId, workspaceId), or(eq(paymentOrders.status, "paid"), eq(paymentOrders.status, "refunded"), gt(paymentOrders.expiresAt, now))))
    .orderBy(desc(paymentOrders.createdAt)).limit(20);
}

/** Plays the pretend provider for an administrator's own test order, through the same webhook a real one uses. */
export async function sendTestPayment({ workspaceId, user, orderId, event }: { workspaceId: string; user: Customer; orderId: string; event: "paid" | "refunded" }): Promise<boolean> {
  if (!isBillingAdmin(user)) return false;
  const order = await getOrder(workspaceId, orderId);
  if (!order || order.provider !== "test") return false;
  return (await handlePaymentWebhook("test", testPaymentRequest({ event, orderId, reference: `test-${orderId}`, amountUzs: order.amountUzs }))).ok;
}

/** For administrators only: paid orders that gave nothing yet, and refunds of the last 30 days, whose plan or credits are not taken back automatically. */
export async function ordersNeedingAttention(admin: Customer, now = new Date()): Promise<PaymentOrder[]> {
  if (!isBillingAdmin(admin)) throw new BillingChangeError("forbidden");
  return getDb().select().from(paymentOrders).where(or(
    and(eq(paymentOrders.status, "paid"), isNull(paymentOrders.fulfilledAt)),
    and(eq(paymentOrders.status, "refunded"), gt(paymentOrders.refundedAt, new Date(now.getTime() - 30 * 24 * 60 * 60_000))),
  )).orderBy(desc(paymentOrders.paidAt)).limit(50);
}

/** For administrators only: tries again to give what was paid for, after the obstacle is gone. */
export async function retryOrder(admin: Customer, orderId: string, now = new Date()): Promise<boolean> {
  if (!isBillingAdmin(admin)) throw new BillingChangeError("forbidden");
  return getDb().transaction(async (tx) => {
    const [order] = await tx.select().from(paymentOrders).where(eq(paymentOrders.id, orderId)).for("update");
    if (order?.status !== "paid") return false;
    return order.fulfilledAt ? true : fulfill(tx, order, now);
  });
}

/** What the pricing page offers this workspace. */
export async function getOffers(workspaceId: string, now = new Date()) {
  const { plans, packs } = billingPrices();
  const { subscription, all } = await getDb().transaction(async (tx) => ({ subscription: (await syncAccount(tx, workspaceId, now)).subscription, all: billingConfig().plans }));
  return {
    current: subscription ? { name: all[subscription.planId as PlanId].name, endsAt: subscription.endsAt } : null,
    plans: PLAN_IDS.map((id) => ({ plan: all[id], price: id === "free" ? null : plans[id] ?? null, effect: id === "free" ? null : purchaseEffect(subscription, id) })),
    packs,
  };
}
