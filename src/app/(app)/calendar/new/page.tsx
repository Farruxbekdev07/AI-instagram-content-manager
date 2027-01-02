import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { BrandBadge } from "@/features/brands/brand-badge";
import { EntryForm } from "@/features/calendar/entry-form";
import { isDay, toLocal } from "@/features/calendar/time";
import { MESSAGES } from "@/features/i18n/messages";
import { videoTitle } from "@/features/videos/post-content";
import { brandOf, getBrandState } from "@/server/brands";
import { entryFormOptions } from "@/server/calendar-form";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { getPublishingSettings } from "@/server/publishing/settings";
import { findVideoAsset, isCompletedVideo } from "@/server/video-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

const id = z.string().uuid();

export default async function NewEntryPage({ searchParams }: { searchParams: Promise<{ date?: string; draft?: string; video?: string }> }) {
  const { workspace, user } = await resolveWorkspaceContext();
  const settings = await getPublishingSettings(workspace.id);
  if (!settings.ready) redirect("/calendar");
  const language = await getUiLanguage(workspace.id);
  const t = MESSAGES[language].calendar;
  const query = await searchParams;
  const draft = id.safeParse(query.draft).success ? await new DrizzleContentRepository(getDb()).getDraft(workspace.id, query.draft!) : null;
  const [found] = id.safeParse(query.video).success ? await findVideoAsset(workspace.id, query.video!) : [];
  const video = found && isCompletedVideo(found) ? found : null;
  // A draft is planned for its own brand, whichever is selected.
  const brand = draft ? await brandOf(workspace.id, "draftId", draft.id) : (await getBrandState(workspace.id)).selected;
  const options = await entryFormOptions(workspace.id, user.id, brand?.id ?? null, { draftId: draft?.id, videoAssetId: video?.id }, settings);
  const tomorrow = toLocal(new Date(Date.now() + 24 * 60 * 60_000), settings.timeZone).slice(0, 10);
  const at = `${isDay(query.date ?? "") ? query.date : tomorrow}T18:00`;
  return <div lang={language} className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/calendar" className="text-sm text-brand">← {t.back}</Link>
    <header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">{t.newTitle}</h1><BrandBadge brand={brand} language={language} /></header>
    <EntryForm key={`${brand?.id}-${draft?.id}-${video?.id}-${at}`} language={language} timeZone={settings.timeZone} brandId={brand?.id ?? ""} {...options}
      entry={{ id: "", title: (draft?.title ?? (video ? videoTitle(video) : "")).slice(0, 140), note: "", at, draftId: draft?.id ?? "", videoAssetId: video?.id ?? "", fingerprint: null, aiLabel: false, repeat: false }} />
  </div>;
}
