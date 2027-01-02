import "server-only";
import { testPaymentProvider } from "./test-provider";

/** What a provider may know about an order. */
export type OrderForPayment = { id: string; amountUzs: number; status: "pending" | "paid" | "refunded"; reference: string | null; /** A new payment may begin. */ payable: boolean };
export type PaidOutcome = "paid" | "repeated" | "not_found" | "wrong_amount" | "already_paid";
export type RefundOutcome = "refunded" | "repeated" | "not_found" | "not_paid";

/** All a provider can do here. It sees only its own orders; prices, plans and credits are out of its reach. */
export interface OrderGateway {
  find(orderId: string): Promise<OrderForPayment | null>;
  /** The money has arrived. `reference` is the provider's ID of the payment; repeating it changes nothing. */
  markPaid(payment: { orderId: string; reference: string; amountUzs: number }): Promise<PaidOutcome>;
  /** The money went back. */
  markRefunded(refund: { orderId: string; reference: string }): Promise<RefundOutcome>;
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
  createCheckout(order: { id: string; amountUzs: number; returnPath: string }): Promise<{ url: string }>;
  /** Must check the sender before it touches an order. */
  handleWebhook(request: Request, orders: OrderGateway): Promise<Response>;
}

export const PAYMENT_PROVIDERS: Readonly<Record<string, PaymentProvider>> = { [testPaymentProvider.id]: testPaymentProvider };
