import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { DraftActions, RestoreRevisionForm } from "@/features/drafts/draft-actions";
import { DraftForm } from "@/features/drafts/draft-form";
import { LANGUAGES } from "@/server/ai/prompts/registry";
import { QualityPanel } from "@/features/quality/quality-panel";
import { draftQuality } from "@/server/quality";
import { RATE_LIMITED_MESSAGE } from "@/server/rate-limit";
import { DrizzleContentRepository } from "@/server/content-repository";
import { BrandBadge } from "@/features/brands/brand-badge";
import { brandOf, getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { MESSAGES } from "@/features/i18n/messages";
import { getUiLanguage } from "@/server/workspace-settings";

// Regenerating a section runs under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function DraftDetailPage({ params, searchParams }: { params: Promise<{ draftId: string }>; searchParams?: Promise<{ notice?: string }> }) {
  const [{ draftId }, { workspace }] = await Promise.all([params, resolveWorkspaceContext()]);
  // A malformed ID would otherwise reach PostgreSQL and fail as a server error.
  if (!z.string().uuid().safeParse(draftId).success) notFound();
  const content = new DrizzleContentRepository(getDb());
  const [draft, revisions] = await Promise.all([
    content.getDraft(workspace.id, draftId),
    content.getDraftRevisions(workspace.id, draftId),
  ]);
  if (!draft) notFound();
  // The draft's own brand counts here, not the selected one.
  const [brand, { ready }] = [await brandOf(workspace.id, "draftId", draft.id), await getBrandState(workspace.id)];
  const [ideas, sourceIdea, profile] = await Promise.all([
    content.listIdeaOptions(workspace.id, draft.sourceIdeaId, ready ? brand?.id ?? null : undefined),
    draft.sourceIdeaId ? content.getIdea(workspace.id, draft.sourceIdeaId) : null,
    content.getProfile(workspace.id),
  ]);
  const quality = await draftQuality(draft, sourceIdea, brand ? brand.targetAudience : profile?.targetAudience.description);
  const language = await getUiLanguage(workspace.id);
  const notice = (await searchParams)?.notice;

  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/drafts" className="text-sm text-brand">← Drafts</Link>
    {notice === "rate_limited" && <p role="alert" className="mb-4 text-sm text-red-600">{RATE_LIMITED_MESSAGE}</p>}
    <header className="mb-6 mt-5 flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm text-muted">Draft editor</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{draft.title}</h1><p className="mt-2 text-sm text-muted">Every saved edit creates an immutable revision.</p><BrandBadge brand={brand} language={language} /></div><div className="flex flex-wrap items-center gap-3"><Link href={`/calendar/new?draft=${draft.id}`} lang={language} className="rounded-lg border border-line px-3 py-2 text-xs font-medium">{MESSAGES[language].calendar.plan}</Link><DraftActions draftId={draft.id} /></div></header>
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]"><DraftForm draft={draft} ideas={ideas} /><div className="min-w-0 space-y-6">{quality && <QualityPanel report={quality.report} basis={`The saved version, read as ${LANGUAGES[quality.language]}.${sourceIdea ? "" : " Link a related idea to check relevance too."}`} />}<aside className="rounded-2xl border border-line bg-white p-5 shadow-panel"><h2 className="font-semibold">Version history</h2><p className="mt-1 text-xs text-muted">{revisions[0]?.revisionNumber ?? 0} saved {revisions[0]?.revisionNumber === 1 ? "version" : "versions"}{(revisions[0]?.revisionNumber ?? 0) > revisions.length ? `, latest ${revisions.length} shown` : ""}</p><ol className="mt-5 space-y-4">{revisions.map((revision) => <li key={revision.id} className="border-t border-line pt-3"><div className="flex justify-between gap-2"><span className="text-sm font-medium">Version {revision.revisionNumber}</span><time className="text-[11px] text-muted">{revision.createdAt.toLocaleString()}</time></div><p className="mt-1 text-xs text-muted">{revision.changeDescription || "Saved revision"}</p><p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs">{revision.body.text || "Empty draft"}</p>{revision.id !== revisions[0]?.id && <div className="mt-2"><RestoreRevisionForm draftId={draft.id} revisionId={revision.id} /></div>}</li>)}</ol></aside></div></div>
  </div>;
}
