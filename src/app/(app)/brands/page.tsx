import Link from "next/link";
import { Plus } from "lucide-react";
import { ArchiveBrandButton, SelectBrandButton } from "@/features/brands/brand-buttons";
import { LanguageSwitch } from "@/features/i18n/language-switch";
import { localizeChoice, MESSAGES } from "@/features/i18n/messages";
import { getBrandState, listArchivedBrands } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export default async function BrandsPage() {
  const { workspace } = await resolveWorkspaceContext();
  const language = await getUiLanguage(workspace.id);
  const t = MESSAGES[language].brands;
  const { ready, active, selected } = await getBrandState(workspace.id);
  if (!ready) return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10"><p role="status" className="rounded-2xl border border-line bg-white p-6 text-sm text-muted">{t.notReady}</p></div>;
  const archived = await listArchivedBrands(workspace.id);
  return <div lang={language} className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <div className="mb-5"><LanguageSwitch language={language} /></div>
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div className="max-w-2xl"><h1 className="text-3xl font-semibold tracking-tight">{t.title}</h1><p className="mt-2 text-sm text-muted">{t.intro}</p></div><Link href="/brands/new" className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white"><Plus size={16} aria-hidden />{t.add}</Link></header>
    {active.length === 0 ? <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center"><h2 className="font-semibold">{t.emptyTitle}</h2><p className="mt-2 text-sm text-muted">{t.emptyText}</p><Link href="/brands/new" className="mt-5 inline-block text-sm font-semibold text-brand">{t.addFirst}</Link></div> :
      <ul className="grid gap-4 md:grid-cols-2">{active.map((brand) => <li key={brand.id} className={`rounded-2xl border bg-white p-5 shadow-panel ${brand.id === selected?.id ? "border-brand" : "border-line"}`}>
        <p className="break-words text-xs text-brand">{localizeChoice("niches", brand.niche, language)}{brand.instagramUsername && ` · @${brand.instagramUsername}`}</p>
        <h2 className="mt-1 break-words font-semibold"><Link href={`/brands/${brand.id}`} className="hover:underline">{brand.name}</Link></h2>
        <p className="mt-2 line-clamp-2 break-words text-sm text-muted">{brand.description}</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">{brand.id === selected?.id ? <span className="rounded-full bg-brand/10 px-3 py-1.5 text-xs font-medium">{t.selected}</span> : <SelectBrandButton brandId={brand.id} language={language} />}<Link href={`/brands/${brand.id}`} className="text-sm font-semibold text-brand">{t.view}</Link><Link href={`/brands/${brand.id}/edit`} className="text-sm font-semibold text-brand">{t.edit}</Link></div>
      </li>)}</ul>}
    {archived.length > 0 && <section className="mt-10"><h2 className="font-semibold">{t.archived}</h2><p className="mt-1 text-sm text-muted">{t.archivedText}</p><ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-white">{archived.map((brand) => <li key={brand.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><Link href={`/brands/${brand.id}`} className="min-w-0 break-words text-sm font-medium hover:underline">{brand.name}</Link><ArchiveBrandButton brandId={brand.id} archived language={language} /></li>)}</ul></section>}
  </div>;
}
