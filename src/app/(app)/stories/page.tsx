import Link from "next/link";
import { Plus } from "lucide-react";
import { Pager } from "@/features/pagination/pager";
import { SOURCE_TYPES, STORY_LANGUAGES } from "@/features/stories/story-format";
import { getBrandState } from "@/server/brands";
import { isMissingTable } from "@/server/db/errors";
import { pageQuery, pageSlice, parsePage } from "@/server/pagination";
import { listSeries } from "@/server/story-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function StoriesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const page = parsePage((await searchParams).page);
  const { scope } = await getBrandState(workspace.id);
  let rows: Awaited<ReturnType<typeof listSeries>>;
  try {
    rows = await listSeries(workspace.id, { ...pageQuery(page), scope });
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10"><p role="status" className="rounded-2xl border border-line bg-white p-6 text-sm text-muted">Story studio is not ready on this server yet.</p></div>;
  }
  const { items, hasNext } = pageSlice(rows);
  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm text-muted">Animated episodic Reels</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Story studio</h1><p className="mt-2 text-sm text-muted">Turn a tale, legend or your own idea into episodes with the same characters and style.</p></div><Link href="/stories/new" className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white"><Plus size={16} />New series</Link></header>
    {items.length === 0 ? <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">No series yet</h2><Link href="/stories/new" className="mt-4 inline-block text-sm font-semibold text-brand">Create your first series</Link></div> :
      <ul className="grid gap-4 md:grid-cols-2">{items.map((series) => <li key={series.id} className="rounded-2xl border border-line bg-white p-5 shadow-panel">
        <p className="text-xs text-brand">{SOURCE_TYPES[series.sourceType as keyof typeof SOURCE_TYPES]} · {STORY_LANGUAGES[series.language as keyof typeof STORY_LANGUAGES]}</p>
        <h2 className="mt-1 break-words font-semibold">{series.title}</h2>
        <p className="mt-2 line-clamp-3 text-sm text-muted">{series.logline}</p>
        <p className="mt-3 text-xs text-muted">{series.storyboarded} of {series.episodes} episodes storyboarded</p>
        <Link href={`/stories/${series.id}`} className="mt-3 inline-block text-sm font-semibold text-brand">Open series</Link>
      </li>)}</ul>}
    <Pager path="/stories" page={page} hasNext={hasNext} />
  </div>;
}
