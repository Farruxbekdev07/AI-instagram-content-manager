import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PaymentProvider } from "./provider";

/**
 * A pretend provider for trying the whole purchase without money. Only for billing
 * administrators, who can give plans anyway, and only with PAYMENTS_TEST_MODE=true.
 */

/** Known to this process only, so nobody outside can sign a test payment. */
const secret = randomBytes(32);
const sign = (body: string) => createHmac("sha256", secret).update(body).digest();
const eventSchema = z.object({ event: z.enum(["paid", "refunded"]), orderId: z.uuid(), reference: z.string().min(1).max(100), amountUzs: z.number().int() });

export const testPaymentProvider: PaymentProvider = {
  id: "test",
  name: "Test payment (no money)",
  testOnly: true,
  isConfigured: () => process.env.PAYMENTS_TEST_MODE?.trim() === "true",
  createCheckout: async ({ id }) => ({ url: `/billing/test-payment?order=${id}` }),
  async handleWebhook(request, orders) {
    const body = await request.text();
    const supplied = Buffer.from(request.headers.get("x-test-signature") ?? "", "hex");
    const expected = sign(body);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return Response.json({ error: "Wrong signature." }, { status: 401 });
    const { event, ...payment } = eventSchema.parse(JSON.parse(body));
    const outcome = event === "paid" ? await orders.markPaid(payment) : await orders.markRefunded(payment);
    return Response.json({ outcome }, { status: ["paid", "refunded", "repeated"].includes(outcome) ? 200 : 409 });
  },
};

/** What the pretend provider would send. */
export function testPaymentRequest(payment: z.input<typeof eventSchema>): Request {
  const body = JSON.stringify(payment);
  return new Request("http://localhost/api/payments/test", { method: "POST", body, headers: { "content-type": "application/json", "x-test-signature": sign(body).toString("hex") } });
}
