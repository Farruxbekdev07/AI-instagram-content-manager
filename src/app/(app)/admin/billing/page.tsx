import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ChangeBillingForm, FindWorkspaceForm } from "@/features/billing/admin-forms";
import { PlanSummary } from "@/features/billing/plan-summary";
import { billingConfig, billingEnabled, isBillingAdmin } from "@/server/billing/config";
import { getBillingAdminView } from "@/server/billing/subscriptions";
import { isMissingTable } from "@/server/db/errors";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const panel = "mt-6 rounded-2xl border border-line bg-white p-6 shadow-panel";

/** Manual plans for customers. For everyone but the administrators in the server's settings this page does not exist. */
export default async function BillingAdminPage({ searchParams }: { searchParams: Promise<{ workspace?: string }> }) {
  const { user } = await resolveWorkspaceContext();
  if (!isBillingAdmin(user)) notFound();
  const id = z.uuid().safeParse((await searchParams).workspace);
  const view = id.success ? await getBillingAdminView(user, id.data).catch((error: unknown) => {
    if (isMissingTable(error)) return "not_ready" as const;
    throw error;
  }) : null;
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <header><p className="text-sm text-muted">Administration</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Customer plans</h1>
      {!billingEnabled() && <p role="note" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Billing is off on this server: plans can be prepared here, but nobody is charged or limited by them yet.</p>}</header>
    <section className={panel}><FindWorkspaceForm /></section>
    {view === "not_ready" && <p role="status" className="mt-6 text-sm text-red-600">The database update for plans has not been applied yet.</p>}
    {id.success && !view && <p role="status" className="mt-6 text-sm text-red-600">No workspace was found.</p>}
    {view && view !== "not_ready" && <>
      <section className={panel}><h2 className="font-semibold">{view.workspace.name}</h2><p className="mb-2 break-all text-xs text-muted">{view.workspace.id}</p><PlanSummary billing={view.overview} /></section>
      <section className={panel}><h2 className="mb-4 font-semibold">Make a change</h2><ChangeBillingForm key={view.workspace.id} workspaceId={view.workspace.id} requestKey={randomUUID()} plans={Object.values(billingConfig().plans).filter((plan) => plan.id !== "free").map(({ id: planId, name }) => ({ id: planId, name }))} /></section>
      <section className={panel}><h2 className="font-semibold">History</h2>
        {view.events.length ? <ul className="divide-y divide-line">{view.events.map((event) => <li key={event.id} className="py-3 text-sm"><p className="font-medium">{event.action} · {event.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p><p className="break-words text-muted">{event.reason}</p><p className="break-all text-xs text-muted">{event.actor} · {String(event.before.planId)} → {String(event.after.planId)}{"extra" in event.after ? ` · extra credits ${event.before.extra} → ${event.after.extra}` : ""}</p></li>)}</ul> : <p className="mt-2 text-sm text-muted">No changes yet.</p>}
      </section></>}
  </div>;
}
