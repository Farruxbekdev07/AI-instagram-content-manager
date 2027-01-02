import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ChangeBillingForm, FindWorkspaceForm } from "@/features/billing/admin-forms";
import { retryOrderAction } from "@/features/billing/checkout-actions";
import { orderItem, orderStatus, soum } from "@/features/billing/order-text";
import { PlanSummary } from "@/features/billing/plan-summary";
import { billingConfig, billingEnabled, isBillingAdmin } from "@/server/billing/config";
import { listOrders, ordersNeedingAttention } from "@/server/billing/orders";
import { getBillingAdminView } from "@/server/billing/subscriptions";
import { isMissingTable } from "@/server/db/errors";
import type { PaymentOrder } from "@/server/db/schema";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const panel = "mt-6 rounded-2xl border border-line bg-white p-6 shadow-panel";

/** Before migration 0010 there are no orders. */
const orNone = (orders: Promise<PaymentOrder[]>) => orders.catch((error: unknown) => {
  if (isMissingTable(error)) return [];
  throw error;
});

/** Manual plans for customers. For everyone but the administrators in the server's settings this page does not exist. */
export default async function BillingAdminPage({ searchParams }: { searchParams: Promise<{ workspace?: string }> }) {
  const { user } = await resolveWorkspaceContext();
  if (!isBillingAdmin(user)) notFound();
  const id = z.uuid().safeParse((await searchParams).workspace);
  const view = id.success ? await getBillingAdminView(user, id.data).catch((error: unknown) => {
    if (isMissingTable(error)) return "not_ready" as const;
    throw error;
  }) : null;
  const attention = await orNone(ordersNeedingAttention(user));
  const orders = view && view !== "not_ready" ? await orNone(listOrders(view.workspace.id)) : [];
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <header><p className="text-sm text-muted">Administration</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Customer plans</h1>
      {!billingEnabled() && <p role="note" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Billing is off on this server: plans can be prepared here, but nobody is charged or limited by them yet.</p>}</header>
    {attention.length > 0 && <section className={panel}><h2 className="font-semibold">Orders that need you</h2><p className="mt-1 text-sm text-muted">Paid, but the plan or credits could not be given; or refunded in the last 30 days, where nothing was taken back automatically.</p>
      <ul className="divide-y divide-line">{attention.map((order) => <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><p className="font-medium">{orderItem(order)} · {soum(order.amountUzs)} · {order.status === "paid" ? "paid, nothing given" : "refunded"}</p><p className="break-all text-xs text-muted">Order {order.id} · workspace {order.workspaceId}</p></div>
        {order.status === "paid" && <form action={retryOrderAction}><input type="hidden" name="orderId" value={order.id} /><button className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium">Try again</button></form>}</li>)}</ul></section>}
    <section className={panel}><FindWorkspaceForm /></section>
    {view === "not_ready" && <p role="status" className="mt-6 text-sm text-red-600">The database update for plans has not been applied yet.</p>}
    {id.success && !view && <p role="status" className="mt-6 text-sm text-red-600">No workspace was found.</p>}
    {view && view !== "not_ready" && <>
      <section className={panel}><h2 className="font-semibold">{view.workspace.name}</h2><p className="mb-2 break-all text-xs text-muted">{view.workspace.id}</p><PlanSummary billing={view.overview} /></section>
      <section className={panel}><h2 className="mb-4 font-semibold">Make a change</h2><ChangeBillingForm key={view.workspace.id} workspaceId={view.workspace.id} requestKey={randomUUID()} plans={Object.values(billingConfig().plans).filter((plan) => plan.id !== "free").map(({ id: planId, name }) => ({ id: planId, name }))} /></section>
      {orders.length > 0 && <section className={panel}><h2 className="font-semibold">Orders</h2><ul className="divide-y divide-line">{orders.map((order) => <li key={order.id} className="py-3 text-sm"><p className="font-medium">{orderItem(order)} · {soum(order.amountUzs)}</p><p className="break-all text-xs text-muted">{orderStatus(order)} · {order.provider} · {order.id}</p></li>)}</ul></section>}
      <section className={panel}><h2 className="font-semibold">History</h2>
        {view.events.length ? <ul className="divide-y divide-line">{view.events.map((event) => <li key={event.id} className="py-3 text-sm"><p className="font-medium">{event.action} · {event.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p><p className="break-words text-muted">{event.reason}</p><p className="break-all text-xs text-muted">{event.actor} · {String(event.before.planId)} → {String(event.after.planId)}{"extra" in event.after ? ` · extra credits ${event.before.extra} → ${event.after.extra}` : ""}</p></li>)}</ul> : <p className="mt-2 text-sm text-muted">No changes yet.</p>}
      </section></>}
  </div>;
}
