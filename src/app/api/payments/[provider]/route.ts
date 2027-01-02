import { handlePaymentWebhook } from "@/server/billing/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Called by payment providers. Each adapter authenticates its own caller. */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  return handlePaymentWebhook((await params).provider, request);
}
