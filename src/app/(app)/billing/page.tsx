import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { BuyForm } from "@/features/billing/buy-form";
import { day, orderItem, orderStatus, soum } from "@/features/billing/order-text";
import { billingEnabled } from "@/server/billing/config";
import { availableProviders, getOffers, listOrders } from "@/server/billing/orders";
import { isMissingTable } from "@/server/db/errors";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const panel = "rounded-2xl border border-line bg-white p-6 shadow-panel";
const count = (value: number, what: string) => (value ? `${value.toLocaleString("en-US")} ${what}` : `No ${what}`);

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { user, workspace } = await resolveWorkspaceContext();
  if (!billingEnabled()) notFound();
  const providers = availableProviders(user).map(({ id, name }) => ({ id, name }));
  const { current, plans, packs } = await getOffers(workspace.id);
  const orders = await listOrders(workspace.id).catch((error: unknown) => {
    // Deployed before its migration: plans can be shown, not bought.
    if (isMissingTable(error)) return null;
    throw error;
  });
  const canBuy = providers.length > 0 && orders !== null;
  // Coming back from the payment page proves nothing, so this shows what the provider reported.
  const { order: returned } = await searchParams;
  const latest = orders?.find(({ id }) => id === returned);

  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Account</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Plans</h1>
      <p className="mt-2 text-sm text-muted">{current ? `You are on ${current.name} until ${day(current.endsAt)}.` : "You are on the Free plan."} Plans do not renew by themselves.</p></header>
    {latest && <p role="status" className="mb-6 rounded-xl border border-line bg-white px-4 py-3 text-sm"><span className="font-medium">{orderItem(latest)}:</span> {orderStatus(latest)}.{latest.status === "pending" && " If you have paid, reload this page in a minute."}</p>}
    {!canBuy && <p role="note" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Online payment is not available yet.</p>}
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{plans.map(({ plan, price, effect }) => <section key={plan.id} className={panel}>
      <h2 className="text-lg font-semibold">{plan.name}</h2>
      <p className="mt-1 text-sm font-medium">{plan.id === "free" ? "0 UZS" : price ? `${soum(price)} a month` : "Not on sale yet"}</p>
      <ul className="mt-3 space-y-1 text-sm text-muted"><li>{count(plan.credits, "credits a month")}</li><li>{count(plan.text, "text generations")}</li><li>{count(plan.voice, "voice-overs")}</li><li>{count(plan.video, "videos")}</li><li>{plan.videoStorageGb} GB for videos, {plan.sceneStorageGb} GB for scene files</li></ul>
      {canBuy && price && effect && <BuyForm item={{ kind: "plan", planId: plan.id }} requestKey={randomUUID()} providers={providers} label={effect === "extend" ? "Add months" : "Buy"}
        confirm={effect === "upgrade" && current ? `${plan.name} starts as soon as you pay. The time left on ${current.name} (until ${day(current.endsAt)}) is not carried over. Continue?` : undefined} />}
    </section>)}</div>
    {canBuy && packs.length > 0 && <section className={`mt-6 ${panel}`}><h2 className="font-semibold">Extra credits</h2><p className="mt-1 text-sm text-muted">They do not expire. Your plan&apos;s limits still apply.</p>
      <ul className="divide-y divide-line">{packs.map((pack) => <li key={pack.id} className="py-3 text-sm"><span className="font-medium">{pack.credits.toLocaleString("en-US")} credits</span> for {soum(pack.price)}<BuyForm item={{ kind: "credits", packId: pack.id }} requestKey={randomUUID()} providers={providers} label="Buy" /></li>)}</ul></section>}
    {orders && orders.length > 0 && <section className={`mt-6 ${panel}`}><h2 className="font-semibold">Orders</h2>
      <ul className="divide-y divide-line">{orders.map((order) => <li key={order.id} className="py-3 text-sm"><p className="font-medium">{orderItem(order)} · {soum(order.amountUzs)}</p><p className="text-muted">{orderStatus(order)} · {day(order.createdAt)}</p><p className="break-all text-xs text-muted">{order.id}</p></li>)}</ul></section>}
  </div>;
}
