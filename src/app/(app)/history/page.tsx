import Link from "next/link";
import { listGenerationRuns } from "@/server/generation-repository";
import { runBrandNames } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";

/** Explains a stored error category without exposing provider details. */
function failureReason(category: string | null): string {
  if (!category) return "Failed";
  if (category.startsWith("configuration")) return "AI is not configured on the server";
  if (category === "abandoned" || category.startsWith("deadline")) return "Took too long";
  if (category.startsWith("provider_http_401") || category.startsWith("provider_http_403")) return "AI provider refused the server's key";
  if (category.startsWith("provider_http_404")) return "Configured AI model was not found";
  if (category.startsWith("provider_http_429")) return "AI provider limit reached";
  if (category.startsWith("provider_http_402")) return "AI provider credits are used up";
  if (category.startsWith("provider_http") || category.startsWith("transport")) return "AI provider was unavailable";
  if (category.startsWith("json_parse") || category.startsWith("output_schema") || category.startsWith("response_")) return "AI returned an unusable answer";
  if (category === "circuit_open") return "AI provider was unavailable";
  if (category === "budget_misconfigured") return "AI spending limits are not configured on the server";
  if (category === "budget_workspace_exhausted") return "Workspace AI spending limit reached";
  // "AiBudgetError" is what earlier runs stored.
  if (category === "budget_exhausted" || category === "AiBudgetError") return "AI spending limit reached";
  return "Failed";
}

export default async function GenerationHistoryPage() {
  const { workspace } = await resolveWorkspaceContext();
  const [runs, brandNames] = await Promise.all([listGenerationRuns(workspace.id), runBrandNames(workspace.id)]);
  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Workspace activity</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Generation history</h1><p className="mt-2 text-sm text-muted">Recent AI requests and their status. Generated output is attached to saved ideas and drafts.</p></header>
    {runs.length === 0 ? <section className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">No generations yet</h2><p className="mt-2 text-sm text-muted">Your successful and failed AI requests will appear here.</p><Link href="/ideas" className="mt-5 inline-block text-sm font-semibold text-brand">Generate your first ideas</Link></section> :
      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-panel"><div className="divide-y divide-line">{runs.map((run) => <article key={run.id} className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="font-medium capitalize">{run.taskType.replaceAll("_", " ")}</h2><p className="mt-1 text-xs text-muted">{brandNames.has(run.id) && <span className="font-medium text-ink">{brandNames.get(run.id)} · </span>}{run.provider} · {run.model} · {run.latencyMs === null ? "—" : `${run.latencyMs} ms`} · {run.createdAt.toLocaleString()}</p>{run.status === "failed" && <p className="mt-1 text-xs text-red-600">{failureReason(run.errorCategory)}</p>}</div><span className={`rounded-full px-3 py-1 text-xs font-medium ${run.status === "succeeded" ? "bg-emerald-50 text-emerald-700" : run.status === "failed" ? "bg-red-50 text-red-700" : "bg-neutral-100 text-neutral-700"}`}>{run.status}</span></article>)}</div></div>}
  </div>;
}
