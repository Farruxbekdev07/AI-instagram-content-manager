import Link from "next/link";
import { IdeaForm } from "@/features/ideas/idea-form";
import { DeleteIdeaForm } from "@/features/ideas/delete-idea-form";
import { IdeaGenerator } from "@/features/ideas/idea-generator";
import { Pager } from "@/features/pagination/pager";
import { pageQuery, pageSlice, parsePage } from "@/server/pagination";
import { DrizzleContentRepository } from "@/server/content-repository";
import { BrandForms } from "@/features/brands/brand-forms";
import { getUiLanguage } from "@/server/workspace-settings";
import { defaultContentLanguage, getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

// Generation actions run under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const page = parsePage((await searchParams).page);
  const content = new DrizzleContentRepository(getDb());
  const { scope, selected } = await getBrandState(workspace.id);
  const [listed, profile] = await Promise.all([content.listIdeas(workspace.id, { ...pageQuery(page), scope }), content.getProfile(workspace.id)]);
  const { items: ideas, hasNext } = pageSlice(listed);
  const brandId = selected?.id ?? "";
  const language = await defaultContentLanguage(workspace.id, profile?.language, selected);

  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Workspace library</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Ideas</h1><p className="mt-2 text-sm text-muted">Generate ideas from {selected ? <strong className="font-medium text-ink">{selected.name}</strong> : "your creator profile"}, then edit and organize them here.</p></header>
    {!selected && !profile?.niche && <p className="mb-4 rounded-xl border border-line bg-white p-4 text-sm text-muted">Suggestions are generic until you <Link href="/profile" className="font-semibold text-brand">fill in your creator profile</Link>.</p>}
    <BrandForms brandId={brandId} name={selected?.name} language={await getUiLanguage(workspace.id)}>
    <IdeaGenerator brandId={brandId} defaultLanguage={language} />
    <section className="mb-8 rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 className="mb-5 font-semibold">Write your own idea</h2><IdeaForm compact brandId={brandId} /></section>
    </BrandForms>
    {ideas.length === 0 ? <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">No ideas saved yet</h2><p className="mt-2 text-sm text-muted">Add your first idea above to start your content library.</p></div> :
      <div className="grid gap-4 md:grid-cols-2">{ideas.map((idea) => <article key={idea.id} className="rounded-2xl border border-line bg-white p-5 shadow-panel"><div className="mb-4 flex items-start justify-between gap-4"><div><span className="text-xs capitalize text-brand">{idea.contentFormat} · {idea.status}</span><h2 className="mt-1 font-semibold">{idea.title}</h2></div><DeleteIdeaForm id={idea.id} /></div><details><summary className="cursor-pointer text-sm font-medium text-neutral-600">Edit idea</summary><div className="mt-4"><IdeaForm idea={idea} compact /></div></details></article>)}</div>
    }
    <Pager path="/ideas" page={page} hasNext={hasNext} />
  </div>;
}
