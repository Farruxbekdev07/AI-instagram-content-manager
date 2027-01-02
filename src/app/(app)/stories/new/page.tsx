import Link from "next/link";
import { NewSeriesForm } from "@/features/stories/new-series-form";
import { BrandBadge } from "@/features/brands/brand-badge";
import { defaultContentLanguage, getBrandState } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

// Generation actions run under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function NewSeriesPage() {
  const { workspace, profile } = await resolveWorkspaceContext();
  const { selected } = await getBrandState(workspace.id);
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/stories" className="text-sm text-brand">← Story studio</Link>
    <header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">New series</h1><p className="mt-2 text-sm text-muted">Let AI plan the characters and episodes, or write them yourself. You can edit everything later.</p><BrandBadge brand={selected} language={await getUiLanguage(workspace.id)} /></header>
    <NewSeriesForm key={selected?.id} brandId={selected?.id ?? ""} defaultLanguage={await defaultContentLanguage(workspace.id, profile.language, selected)} />
  </div>;
}
