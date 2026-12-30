"use client";

import { useEffect, useState } from "react";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { createSeriesAction } from "./actions";
import { SOURCE_TYPES, STORY_LANGUAGES, VISUAL_STYLES } from "./story-format";

export const field = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function NewSeriesForm({ defaultLanguage = "uz" }: { defaultLanguage?: keyof typeof STORY_LANGUAGES }) {
  const { state, pending, formProps } = usePreservedActionForm(createSeriesAction);
  const [requestKey, setRequestKey] = useState("");
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, [state]);
  const [sourceType, setSourceType] = useState<keyof typeof SOURCE_TYPES>("fairy_tale");
  return <form {...formProps} className="grid gap-4 rounded-2xl border border-line bg-white p-6 shadow-panel sm:grid-cols-2">
    <input type="hidden" name="requestKey" value={requestKey} />
    <label className="text-sm font-medium">Kind of story<select className={field} name="sourceType" value={sourceType} onChange={(event) => setSourceType(event.target.value as keyof typeof SOURCE_TYPES)}>{Object.entries(SOURCE_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="text-sm font-medium">Language<select className={field} name="language" defaultValue={defaultLanguage}>{Object.entries(STORY_LANGUAGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="text-sm font-medium sm:col-span-2">Story<textarea className={`${field} min-h-36`} name="sourceText" required minLength={10} maxLength={6000} placeholder="Name the tale, describe your idea, or paste your own text. Example: Zumrad va Qimmat" /></label>
    <label className="text-sm font-medium">Visual style<select className={field} name="visualStyle" defaultValue="storybook">{Object.entries(VISUAL_STYLES).map(([value, style]) => <option key={value} value={value}>{style.label}</option>)}</select></label>
    <label className="text-sm font-medium">Episodes<select className={field} name="episodeCount" defaultValue="5">{[2, 3, 4, 5, 6, 8, 10].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
    {sourceType === "literary" && <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="rights" className="mt-1" />The work is in the public domain, or I have permission to adapt it.</label>}
    <div className="sm:col-span-2"><button disabled={pending || !requestKey} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Writing the series…" : "Create series"}</button></div>
    {state.status === "error" && <p role="alert" className="text-sm text-red-600 sm:col-span-2">{state.message}</p>}
  </form>;
}
