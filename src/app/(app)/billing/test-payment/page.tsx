import { notFound } from "next/navigation";
import { z } from "zod";
import { sendTestPaymentAction } from "@/features/billing/checkout-actions";
import { orderItem, orderStatus, soum } from "@/features/billing/order-text";
import { isBillingAdmin } from "@/server/billing/config";
import { getOrder } from "@/server/billing/orders";
import { testPaymentProvider } from "@/server/billing/test-provider";
import { resolveWorkspaceContext } from "@/server/workspace-context";

/** Stands in for a provider's payment page. Exists only for billing administrators in test mode. */
export default async function TestPaymentPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { user, workspace } = await resolveWorkspaceContext();
  const id = z.uuid().safeParse((await searchParams).order);
  if (!testPaymentProvider.isConfigured() || !isBillingAdmin(user) || !id.success) notFound();
  const order = await getOrder(workspace.id, id.data);
  if (order?.provider !== testPaymentProvider.id) notFound();
  const event = order.status === "pending" ? "paid" : "refunded";
  return <div className="mx-auto max-w-xl p-5 pt-20 md:p-10 md:pt-10">
    <h1 className="text-2xl font-semibold tracking-tight">Test payment</h1>
    <p role="note" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">No money is taken. This page stands in for a payment provider.</p>
    <p className="mt-6 text-sm"><span className="font-medium">{orderItem(order)}</span> · {soum(order.amountUzs)} · {orderStatus(order)}</p>
    {order.status !== "refunded" && <form action={sendTestPaymentAction} className="mt-4"><input type="hidden" name="orderId" value={order.id} /><input type="hidden" name="event" value={event} />
      <button className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white">{event === "paid" ? "Pretend to pay" : "Pretend to refund"}</button></form>}
  </div>;
}
