import "server-only";
import type { Transaction } from "../db/client";
import { paymeCheckoutProvider } from "./payme-checkout";
import { paymeMerchantProvider } from "./payme-merchant";
import { testPaymentProvider } from "./test-provider";

/** What a provider may know about an order. */
export type OrderForPayment = { id: string; amountUzs: number; status: "pending" | "paid" | "refunded"; reference: string | null; /** A new payment may begin. */ payable: boolean };
export type PaidOutcome = "paid" | "repeated" | "not_found" | "wrong_amount" | "already_paid";
export type RefundOutcome = "refunded" | "repeated" | "not_found" | "other_payment";

/** All a provider can do here. It sees only its own orders; prices, plans and credits are out of its reach. */
export interface OrderOperations {
  find(orderId: string): Promise<OrderForPayment | null>;
  /** The money has arrived. `reference` is the provider's ID of the payment; repeating it changes nothing. */
  markPaid(payment: { orderId: string; reference: string; amountUzs: number }): Promise<PaidOutcome>;
  /** The money went back. An order not known to be paid is closed, so that a late report of the payment gives nothing. */
  markRefunded(refund: { orderId: string; reference: string }): Promise<RefundOutcome>;
}

export interface OrderGateway extends OrderOperations {
  /** For a provider that keeps records of its own: they change together with the order, which `find` locks. */
  transaction<T>(work: (orders: OrderOperations, tx: Transaction) => Promise<T>): Promise<T>;
}

/**
 * What an integration such as Payme or Click has to implement. Both ask several
 * questions per payment and expect answers in their own format, so an adapter
 * receives the whole request and returns the response.
 */
export interface PaymentProvider {
  /** Lowercase, stored with orders and used in the webhook's address; never "manual". */
  readonly id: string;
  readonly name: string;
  /** Offered to billing administrators only. */
  readonly testOnly?: boolean;
  isConfigured(): boolean;
  /** Where to send the customer to pay. `returnPath` only shows the order; coming back proves nothing. */
  createCheckout(order: { id: string; amountUzs: number; description: string; expiresAt: Date; returnPath: string }): Promise<{ url: string }>;
  /** Must check the sender before it touches an order. */
  handleWebhook(request: Request, orders: OrderGateway): Promise<Response>;
}

export const PAYMENT_PROVIDERS: Readonly<Record<string, PaymentProvider>> = Object.fromEntries([paymeMerchantProvider, paymeCheckoutProvider, testPaymentProvider].map((provider) => [provider.id, provider]));
