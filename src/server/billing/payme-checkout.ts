import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { logger } from "../logger";
import { paymeMode, siteUrl, toTiyin } from "./payme-config";
import type { PaymentProvider } from "./provider";

/**
 * Payme's payment page API: we ask for a `checkout_url`, the customer pays there,
 * and Payme reports the result in a signed callback.
 * https://docs.payme.uz/api/create-order/
 */

const CREATE_URL = "https://pay.payme.uz/api/checkout/url";
/** Published in Payme's documentation together with its key, so anyone can sign for it. */
const PUBLIC_TEST_MERCHANT = "4056281";

const config = () => {
  const mode = paymeMode();
  const merchantId = process.env.PAYME_CHECKOUT_MERCHANT_ID?.trim() ?? "";
  const key = process.env.PAYME_CHECKOUT_KEY?.trim();
  if (!mode || !key || !/^\d{1,12}$/.test(merchantId) || (mode === "live" && merchantId === PUBLIC_TEST_MERCHANT)) return null;
  return { mode, merchantId, key };
};

/** SHA-1 of the key and every non-empty value in the order of their names: Payme's rule, not our choice. */
export function paymeSignature(key: string, params: Record<string, unknown>): string {
  const values = Object.keys(params).filter((name) => name !== "signature" && name !== "response_signature_string").sort()
    .map((name) => params[name]).filter((value) => value !== null && value !== undefined && value !== "");
  return createHash("sha1").update([key, ...values].join("|")).digest("hex");
}

/** Numbers stay text as they were sent: the signature covers the digits, and payment IDs can exceed what a number holds. */
export const parseSigned = (body: string): unknown => JSON.parse(body.replace(/("(?:[^"\\]|\\.)*")|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (found, text?: string) => text ?? `"${found}"`));

const createdSchema = z.object({ response: z.object({ response_status: z.literal("success"), checkout_url: z.url({ protocol: /^https$/, hostname: /(^|\.)payme\.uz$/ }) }) });
const digits = z.string().regex(/^\d{1,15}$/);
const callbackSchema = z.object({
  signature: z.string(), merchant_id: z.string(), order_id: z.string(), payment_id: z.string().regex(/^\d{1,19}$/), order_status: z.string(), response_status: z.string(), tran_type: z.string(),
  amount: digits, currency: z.string(), actual_amount: z.union([digits, z.literal("")]).optional(), actual_currency: z.string().optional(), reversal_amount: z.union([digits, z.literal("")]).optional(), additional_info: z.string().optional(),
});

function isTestPayment(info: string | undefined): boolean {
  try {
    return (JSON.parse(info || "{}") as { is_test?: unknown } | null)?.is_test === true;
  } catch {
    return false;
  }
}

const answer = (outcome: string, status = 200) => Response.json({ outcome }, { status });

export const paymeCheckoutProvider: PaymentProvider = {
  id: "payme-checkout",
  name: "Payme (bank card)",
  get testOnly() { return paymeMode() !== "live"; },
  isConfigured: () => config() !== null && siteUrl("/") !== null,

  async createCheckout({ id, amountUzs, description, expiresAt }) {
    const { merchantId, key } = config()!;
    const params = {
      version: "1.0.1", order_id: id, merchant_id: Number(merchantId), order_desc: description, amount: toTiyin(amountUzs), currency: "UZS",
      response_url: siteUrl(`/api/payments/payme-checkout/return?order=${id}`)!, server_callback_url: siteUrl("/api/payments/payme-checkout")!, lifetime: Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
    };
    const response = await fetch(CREATE_URL, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: { ...params, signature: paymeSignature(key, params) } }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    const body: unknown = await response.json().catch(() => null);
    const created = createdSchema.safeParse(body);
    if (!response.ok || !created.success) {
      const code = Number((body as { response?: { error_code?: unknown } } | null)?.response?.error_code);
      throw new Error(`Payme refused the order (HTTP ${response.status}${Number.isInteger(code) ? `, code ${code}` : ""}).`);
    }
    return { url: created.data.response.checkout_url };
  },

  /** Payme repeats a callback for a day until it gets HTTP 200, so anything that needs no repeat gets one. */
  async handleWebhook(request, orders) {
    const { mode, merchantId, key } = config()!;
    let body: unknown;
    try {
      body = parseSigned(await request.text());
    } catch {
      return answer("unreadable", 400);
    }
    const parsed = callbackSchema.safeParse(body);
    const expected = Buffer.from(paymeSignature(key, (body ?? {}) as Record<string, unknown>));
    const supplied = Buffer.from(parsed.success ? parsed.data.signature : "");
    if (!parsed.success || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      logger.warn("payme_callback_rejected", { reason: parsed.success ? "signature" : "format" });
      return answer("wrong_signature", 401);
    }
    const event = parsed.data;
    const refuse = (reason: string) => {
      // Signed by Payme but not what we asked for: somebody has to look.
      logger.error("payme_callback_refused", undefined, { reason, orderId: event.order_id.slice(0, 64) });
      return answer(reason, 409);
    };
    if (event.merchant_id !== merchantId) return refuse("other_merchant");
    if (!z.uuid().safeParse(event.order_id).success) return refuse("not_found");
    if (mode === "live" && isTestPayment(event.additional_info)) return refuse("test_payment");
    const payment = { orderId: event.order_id, reference: event.payment_id };

    if (event.order_status === "reversed") {
      const outcome = await orders.markRefunded(payment);
      return outcome === "refunded" || outcome === "repeated" ? answer(outcome) : refuse(outcome);
    }
    // Created, in processing, declined or expired: nothing was paid.
    if (event.order_status !== "approved" || event.response_status !== "success") return answer("noted");
    if (event.tran_type !== "purchase") return refuse("other_operation");
    if (event.currency !== "UZS" || (event.actual_currency && event.actual_currency !== "UZS")) return refuse("wrong_currency");
    if (event.actual_amount && Number(event.actual_amount) < Number(event.amount)) return refuse("wrong_amount");
    // Part of it went back: how much to give for the rest is a person's decision.
    if (Number(event.reversal_amount || 0) > 0) return refuse("partly_refunded");
    const order = await orders.find(event.order_id);
    if (!order) return refuse("not_found");
    if (Number(event.amount) !== toTiyin(order.amountUzs)) return refuse("wrong_amount");
    const outcome = await orders.markPaid({ ...payment, amountUzs: order.amountUzs });
    // After a refund a delayed repeat of "approved" means nothing.
    if (outcome === "already_paid" && order.reference === payment.reference) return answer("repeated");
    return outcome === "paid" || outcome === "repeated" ? answer(outcome) : refuse(outcome);
  },
};
