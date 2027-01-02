import "server-only";
import type { PlanId } from "./config";
import { changeBilling, type BillingChange } from "./subscriptions";

/** What a payment provider reported, after its signature and amount were checked. */
export type PaymentEvent = {
  /** The provider's own ID of the event; the same one delivered again changes nothing. */
  eventId: string;
  workspaceId: string;
  /** The provider's ID of the payment or subscription. */
  reference: string;
  change: BillingChange;
};

/**
 * What an integration such as Payme or Click has to implement. None exists yet.
 * An adapter only talks to its provider: plans, credits and audit stay here.
 */
export interface PaymentProvider {
  /** Lowercase, stored with subscriptions; never "manual". */
  readonly id: string;
  isConfigured(): boolean;
  /** Creates a payment for a price decided on the server and returns where to send the customer. */
  createCheckout(order: { workspaceId: string; planId: Exclude<PlanId, "free">; months: number; orderId: string; returnUrl: string }): Promise<{ url: string }>;
  /**
   * Authenticates a webhook and translates it. Must throw if the signature is wrong
   * or the amount is not the price of the order. Null: nothing to do for this event.
   */
  readEvent(request: Request): Promise<PaymentEvent | null>;
}

/** Connected providers, by ID. Empty: paid plans are activated by an administrator. */
export const PAYMENT_PROVIDERS: Readonly<Record<string, PaymentProvider>> = {};

/** For a future webhook route. Safe to call again with the same delivery. */
export async function receivePaymentEvent(provider: PaymentProvider, request: Request): Promise<"applied" | "repeated" | "ignored"> {
  if (provider.id === "manual") throw new Error("A payment provider cannot act as an administrator.");
  const event = await provider.readEvent(request);
  if (!event) return "ignored";
  return changeBilling({ workspaceId: event.workspaceId, change: event.change, actor: { type: "provider", provider: provider.id, reference: event.reference }, reason: `Event ${event.eventId}`, idempotencyKey: event.eventId });
}
