import Link from "next/link";
import { DraftForm } from "@/features/drafts/draft-form";
import { ContentGenerator } from "@/features/drafts/content-generator";
import { DrizzleContentRepository } from "@/server/content-repository";
import { BrandForms } from "@/features/brands/brand-forms";
import { BrandBadge } from "@/features/brands/brand-badge";
import { defaultContentLanguage, getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

// Generation actions run under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function NewDraftPage() {
  const { workspace, profile } = await resolveWorkspaceContext();
  const { scope, selected } = await getBrandState(workspace.id);
  const brandId = selected?.id ?? "";
  const uiLanguage = await getUiLanguage(workspace.id);
  const language = await defaultContentLanguage(workspace.id, profile.language, selected);
  const ideas = await new DrizzleContentRepository(getDb()).listIdeaOptions(workspace.id, null, scope);
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10"><Link href="/drafts" className="text-sm text-brand">← Drafts</Link><header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">Content studio</h1><p className="mt-2 text-sm text-muted">Generate a first version or start with a blank draft. Every save is editable and versioned.</p><BrandBadge brand={selected} language={uiLanguage} /></header><BrandForms brandId={brandId} name={selected?.name} language={uiLanguage}><ContentGenerator ideas={ideas} brandId={brandId} defaultLanguage={language} /><section className="mt-10"><h2 className="mb-3 text-lg font-semibold">Start with a blank draft</h2><DraftForm ideas={ideas} brandId={brandId} /></section></BrandForms></div>;
}
