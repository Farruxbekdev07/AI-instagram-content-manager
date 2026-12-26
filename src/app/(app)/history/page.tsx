import Link from "next/link";
import { listGenerationRuns } from "@/server/generation-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function GenerationHistoryPage() {
  const { workspace } = await resolveWorkspaceContext();
  const runs = await listGenerationRuns(workspace.id);
  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Workspace activity</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Generation history</h1><p className="mt-2 text-sm text-muted">Recent AI requests and their status. Generated output is attached to saved ideas and drafts.</p></header>
    {runs.length === 0 ? <section className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">No generations yet</h2><p className="mt-2 text-sm text-muted">Your successful and failed AI requests will appear here.</p><Link href="/drafts/new" className="mt-5 inline-block text-sm font-semibold text-brand">Open content studio</Link></section> :
      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-panel"><div className="divide-y divide-line">{runs.map((run) => <article key={run.id} className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="font-medium capitalize">{run.taskType.replaceAll("_", " ")}</h2><p className="mt-1 text-xs text-muted">{run.provider} · {run.model} · {run.latencyMs === null ? "—" : `${run.latencyMs} ms`} · {run.createdAt.toLocaleString()}</p></div><span className={`rounded-full px-3 py-1 text-xs font-medium ${run.status === "succeeded" ? "bg-emerald-50 text-emerald-700" : run.status === "failed" ? "bg-red-50 text-red-700" : "bg-neutral-100 text-neutral-700"}`}>{run.status}</span></article>)}</div></div>}
  </div>;
}
