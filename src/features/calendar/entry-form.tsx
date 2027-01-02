"use client";

import Link from "next/link";
import { useState } from "react";
import { FieldError, fieldClass } from "@/features/forms/choice-fields";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { fill, MESSAGES } from "@/features/i18n/messages";
import { VideoPreview } from "@/features/videos/video-preview";
import type { VideoOption } from "@/server/calendar";
import type { ContentLanguage } from "@/server/db/schema";
import { saveEntryAction } from "./actions";

export type EntryFormProps = {
  language: ContentLanguage;
  timeZone: string;
  brandId: string;
  entry: { id: string; title: string; note: string; at: string; draftId: string; videoAssetId: string; /** What the owner approved earlier. */ fingerprint: string | null; aiLabel: boolean; repeat: boolean };
  drafts: { id: string; title: string }[];
  videos: VideoOption[];
  /** Null while nothing can be posted from here. */
  account: { id: string; username: string } | null;
  automation: boolean;
};

export function EntryForm({ language, timeZone, brandId, entry, drafts, videos, account, automation }: EntryFormProps) {
  const { state, pending, formProps } = usePreservedActionForm(saveEntryAction);
  const [videoId, setVideoId] = useState(entry.videoAssetId);
  const approvedBefore = (id: string) => Boolean(entry.fingerprint) && videos.find((option) => option.id === id)?.fingerprint === entry.fingerprint;
  const [approve, setApprove] = useState(approvedBefore(entry.videoAssetId));
  const messages = MESSAGES[language];
  const t = messages.calendar;
  const video = videos.find(({ id }) => id === videoId);
  const error = (name: string) => state.fieldErrors?.[name]?.[0];
  const optional = <span className="ml-1 font-normal text-muted">({messages.common.optional})</span>;
  const canApprove = Boolean(account && automation && video?.supported);
  const hint = !account ? t.byHand : !automation ? t.automationHint : !video ? t.pickVideo : !video.supported ? t.notSupported : null;
  return <form {...formProps} className="space-y-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
    <input type="hidden" name="id" value={entry.id} /><input type="hidden" name="brandId" value={brandId} /><input type="hidden" name="timeZone" value={timeZone} />
    <label className="block text-sm font-medium">{t.name}<input className={fieldClass} name="title" required maxLength={140} defaultValue={entry.title} aria-invalid={Boolean(error("title"))} /><FieldError text={error("title")} /></label>
    <label className="block text-sm font-medium">{t.when}<input className={fieldClass} type="datetime-local" name="at" required defaultValue={entry.at} aria-invalid={Boolean(error("at"))} /><span className="mt-1 block text-xs font-normal text-muted">{fill(t.zoneNote, { zone: timeZone })}</span><FieldError text={error("at")} /></label>
    <div className="grid gap-6 sm:grid-cols-2">
      <label className="block min-w-0 text-sm font-medium">{t.draft}{optional}<select className={fieldClass} name="draftId" defaultValue={entry.draftId}><option value="">{t.noDraft}</option>{drafts.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select><FieldError text={error("draftId")} /></label>
      <label className="block min-w-0 text-sm font-medium">{t.video}{optional}<select className={fieldClass} name="videoAssetId" value={videoId} onChange={(event) => { setVideoId(event.target.value); setApprove(approvedBefore(event.target.value)); }}><option value="">{t.noVideo}</option>{videos.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select><FieldError text={error("videoAssetId")} /></label>
    </div>
    <label className="block text-sm font-medium">{t.note}{optional}<textarea className={`${fieldClass} min-h-24 resize-y font-normal`} name="note" maxLength={1000} defaultValue={entry.note} aria-invalid={Boolean(error("note"))} /><FieldError text={error("note")} /></label>
    {video && <section aria-label={t.video} className="space-y-3 rounded-xl border border-line p-4"><VideoPreview assetId={video.id} title={video.title} /><p className="whitespace-pre-wrap break-words text-sm">{video.caption || <span className="text-muted">{t.noCaption}</span>}</p></section>}
    {canApprove && video && account ? <fieldset className="space-y-3 rounded-xl border border-line bg-canvas p-4 text-sm">
      <legend className="sr-only">{t.auto}</legend>
      <label className="flex items-start gap-2 font-medium"><input type="checkbox" className="mt-1" name="approve" checked={approve} onChange={(event) => setApprove(event.target.checked)} /><span className="min-w-0 break-words">{fill(t.approve, { name: account.username })}</span></label>
      <p className="text-xs text-muted">{t.approveText}</p>
      {approve && <><input type="hidden" name="accountId" value={account.id} /><input type="hidden" name="fingerprint" value={video.fingerprint} />
        <label key={`ai-${video.id}`} className="flex items-start gap-2"><input type="checkbox" className="mt-1" name="aiLabel" defaultChecked={approvedBefore(video.id) ? entry.aiLabel : video.madeWithAi} />{t.aiLabel}</label>
        {(state.data?.code === "repeat" || (entry.repeat && approvedBefore(video.id))) && <label key={`repeat-${video.id}`} className="flex items-start gap-2"><input type="checkbox" className="mt-1" name="repeat" defaultChecked={entry.repeat && approvedBefore(video.id)} />{t.repeat}</label>}</>}
    </fieldset> : hint && <p className="rounded-xl bg-canvas p-4 text-sm text-muted">{hint}</p>}
    {state.status === "error" && <p role="alert" className="text-sm text-red-600">{state.message}</p>}
    <div className="flex items-center gap-3"><button disabled={pending} className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white disabled:opacity-60">{pending ? messages.common.saving : t.save}</button><Link href={`/calendar?month=${entry.at.slice(0, 7)}`} className="rounded-xl px-4 py-3 text-sm text-neutral-600 hover:bg-neutral-100">{messages.common.cancel}</Link></div>
  </form>;
}
