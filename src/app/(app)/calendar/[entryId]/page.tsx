import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { BrandBadge } from "@/features/brands/brand-badge";
import { EntryActions, RefreshWhilePosting } from "@/features/calendar/calendar-controls";
import { EntryForm } from "@/features/calendar/entry-form";
import { reasonText, STATUS_STYLE } from "@/features/calendar/reasons";
import { toLocal } from "@/features/calendar/time";
import { MESSAGES } from "@/features/i18n/messages";
import { getBrand } from "@/server/brands";
import { autopilotEntries, getEntry } from "@/server/calendar";
import { entryFormOptions } from "@/server/calendar-form";
import { getPublishingSettings } from "@/server/publishing/settings";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export default async function EntryPage({ params }: { params: Promise<{ entryId: string }> }) {
  const { workspace, user } = await resolveWorkspaceContext();
  const settings = await getPublishingSettings(workspace.id);
  if (!settings.ready) redirect("/calendar");
  const { entryId } = await params;
  const entry = z.string().uuid().safeParse(entryId).success ? await getEntry(workspace.id, entryId) : null;
  if (!entry) notFound();
  const language = await getUiLanguage(workspace.id);
  const t = MESSAGES[language].calendar;
  const brand = entry.brandId ? await getBrand(workspace.id, entry.brandId) : null;
  const at = toLocal(entry.scheduledAt, settings.timeZone);
  const byAutopilot = (await autopilotEntries(workspace.id, [entry.id])).size > 0;
  const finished = ["posting", "posted", "done"].includes(entry.status);
  const reason = reasonText(entry, MESSAGES[language]);
  const when = new Intl.DateTimeFormat(language, { timeZone: settings.timeZone, dateStyle: "long", timeStyle: "short" }).format(entry.scheduledAt);
  return <div lang={language} className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    {entry.status === "posting" && <RefreshWhilePosting />}
    <Link href={`/calendar?month=${at.slice(0, 7)}`} className="text-sm text-brand">← {t.back}</Link>
    <header className="mb-6 mt-5"><p className="text-sm text-muted">{t.editTitle}</p><h1 className="mt-1 break-words text-3xl font-semibold tracking-tight">{entry.title}</h1><p className="mt-2 text-sm text-muted">{when} ({settings.timeZone})</p>
      <p className={`mt-3 inline-block rounded-full border px-3 py-1 text-xs font-medium ${STATUS_STYLE[entry.status]}`}>{t.status[entry.status]}</p> <BrandBadge brand={brand} language={language} />{reason && <p className="mt-3 text-sm text-red-600">{reason}</p>}</header>
    <div className="mb-6 space-y-3">
      <EntryActions id={entry.id} done={entry.status === "done"} canMark={!["posting", "posted"].includes(entry.status)} cancelable={entry.cancelable} canDelete={entry.status !== "posting"} language={language} />
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-brand">{entry.permalink && <a href={entry.permalink} target="_blank" rel="noreferrer">{t.view}</a>}{entry.draftId && <Link href={`/drafts/${entry.draftId}`}>{t.openDraft}</Link>}{entry.videoAssetId && <Link href={`/videos/${entry.videoAssetId}`}>{t.openVideo}</Link>}</div>
    </div>
    {byAutopilot && !finished && <p role="status" className="mb-6 rounded-2xl border border-line bg-white p-5 text-sm">{MESSAGES[language].autopilot.entryNote}</p>}
    {finished ? entry.note && <p className="whitespace-pre-wrap break-words rounded-2xl border border-line bg-white p-6 text-sm">{entry.note}</p>
      : <EntryForm key={entry.updatedAt.toISOString()} language={language} timeZone={settings.timeZone} brandId={entry.brandId ?? ""} {...await entryFormOptions(workspace.id, user.id, entry.brandId, entry, settings)}
        entry={{ id: entry.id, title: entry.title, note: entry.note, at, draftId: entry.draftId ?? "", videoAssetId: entry.videoAssetId ?? "", fingerprint: entry.approvedFingerprint, aiLabel: entry.aiLabel, repeat: entry.repeat }} />}
  </div>;
}
