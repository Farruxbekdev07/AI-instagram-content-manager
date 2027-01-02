import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ArchiveBrandButton, SelectBrandButton } from "@/features/brands/brand-buttons";
import { LANGUAGE_LABELS, localizeChoice, MESSAGES } from "@/features/i18n/messages";
import { countBrandContent, getBrand, getBrandState } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export default async function BrandPage({ params }: { params: Promise<{ brandId: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const id = z.string().uuid().safeParse((await params).brandId);
  if (!id.success) notFound();
  const { ready, selected } = await getBrandState(workspace.id);
  if (!ready) redirect("/brands");
  const brand = await getBrand(workspace.id, id.data);
  if (!brand) notFound();
  const content = await countBrandContent(workspace.id, brand.id);
  const language = await getUiLanguage(workspace.id);
  const { brands: t, fields, goals } = MESSAGES[language];
  const details: [string, string][] = [
    [fields.description, brand.description],
    [fields.instagramUsername, brand.instagramUsername ? `@${brand.instagramUsername}` : ""],
    [fields.niche, localizeChoice("niches", brand.niche, language)],
    [fields.targetAudience, brand.targetAudience],
    [fields.languages, brand.languages.map((code) => LANGUAGE_LABELS[code]).join(", ")],
    [fields.tone, localizeChoice("tones", brand.tone, language)],
    [fields.personality, brand.personality],
    [fields.guidelines, brand.guidelines],
    [fields.goals, brand.goals.map((goal) => goals[goal as keyof typeof goals] ?? goal).join(", ")],
  ];
  return <div lang={language} className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/brands" className="text-sm text-brand">← {t.title}</Link>
    <header className="mb-6 mt-5"><h1 className="break-words text-3xl font-semibold tracking-tight">{brand.name}</h1>{brand.archivedAt && <p role="status" className="mt-2 text-sm text-muted">{t.archivedNotice}</p>}</header>
    <div className="mb-6 flex flex-wrap items-center gap-3">{brand.archivedAt ? null : brand.id === selected?.id ? <span className="rounded-full bg-brand/10 px-3 py-1.5 text-xs font-medium">{t.selected}</span> : <SelectBrandButton brandId={brand.id} language={language} />}<Link href={`/brands/${brand.id}/edit`} className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-neutral-50">{t.edit}</Link><ArchiveBrandButton brandId={brand.id} archived={Boolean(brand.archivedAt)} language={language} /></div>
    <section className="mb-6 rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 className="font-semibold">{t.content}</h2><dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">{(["ideas", "drafts", "series", "generations"] as const).map((kind) => <div key={kind}><dt className="text-xs text-muted">{t[kind]}</dt><dd className="mt-1 text-2xl font-semibold">{content[kind]}</dd></div>)}</dl></section>
    <section className="rounded-2xl border border-line bg-white p-6 shadow-panel"><dl className="divide-y divide-line">{details.map(([label, value]) => <div key={label} className="grid gap-1 py-4 first:pt-0 last:pb-0 sm:grid-cols-[180px_1fr]"><dt className="text-sm text-muted">{label}</dt><dd className={`min-w-0 whitespace-pre-wrap break-words text-sm ${value ? "" : "text-neutral-400"}`}>{value || t.notSet}</dd></div>)}</dl></section>
  </div>;
}
