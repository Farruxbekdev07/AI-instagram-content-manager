import Link from "next/link";
import { Plus } from "lucide-react";
import { DraftActions } from "@/features/drafts/draft-actions";
import { Pager } from "@/features/pagination/pager";
import { pageQuery, pageSlice, parsePage } from "@/server/pagination";
import { RATE_LIMITED_MESSAGE } from "@/server/rate-limit";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function DraftsPage({ searchParams }: { searchParams: Promise<{ page?: string; notice?: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const { notice, page: requested } = await searchParams;
  const page = parsePage(requested);
  const { scope } = await getBrandState(workspace.id);
  const { items: drafts, hasNext } = pageSlice(await new DrizzleContentRepository(getDb()).listDrafts(workspace.id, { ...pageQuery(page), scope }));

  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm text-muted">Workspace library</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Drafts</h1><p className="mt-2 text-sm text-muted">Write, edit, and keep a version history for each draft.</p></div><Link href="/drafts/new" className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white"><Plus size={16} />New draft</Link></header>
    {notice === "rate_limited" && <p role="alert" className="mb-4 text-sm text-red-600">{RATE_LIMITED_MESSAGE}</p>}
    {drafts.length === 0 ? <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">No drafts yet</h2><p className="mt-2 text-sm text-muted">Create a draft to start your content library.</p><Link href="/drafts/new" className="mt-5 inline-block text-sm font-semibold text-brand">Create your first draft</Link></div> :
      <div className="grid gap-4 md:grid-cols-2">{drafts.map((draft) => <article key={draft.id} className="rounded-2xl border border-line bg-white p-5 shadow-panel"><div className="mb-3 flex items-start justify-between gap-4"><div><p className="text-xs capitalize text-brand">{draft.draftType.replace("_", " ")} · {draft.status}</p><h2 className="mt-1 font-semibold">{draft.title}</h2></div><DraftActions draftId={draft.id} /></div><p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted">{draft.body.text || "Empty draft"}</p><Link href={`/drafts/${draft.id}`} className="mt-4 inline-block text-sm font-semibold text-brand">Open draft</Link></article>)}</div>
    }
    <Pager path="/drafts" page={page} hasNext={hasNext} />
  </div>;
}
