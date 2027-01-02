"use client";

import { useEffect, useState } from "react";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import type { ContentIdea } from "@/server/db/schema";
import { QualityPanel } from "@/features/quality/quality-panel";
import type { QualityReport } from "@/features/quality/report";
import { generateContentAction } from "./actions";
import { DraftForm } from "./draft-form";

const field = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function ContentGenerator({ ideas, brandId = "", defaultLanguage = "uz" }: { ideas: Pick<ContentIdea, "id" | "title">[]; brandId?: string; defaultLanguage?: "uz" | "ru" | "en" }) {
  const { state, pending, formProps } = usePreservedActionForm(generateContentAction, { retainData: true });
  const [requestKey, setRequestKey] = useState("");
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, [state]);
  const text = typeof state.data?.text === "string" ? state.data.text : "";
  const runId = typeof state.data?.runId === "string" ? state.data.runId : "";
  const quality = state.data?.quality as QualityReport | null | undefined;
  const format = typeof state.data?.format === "string" ? state.data.format : "caption";
  const sourceIdeaId = typeof state.data?.sourceIdeaId === "string" ? state.data.sourceIdeaId : "";
  return <>
    <section className="mb-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
      <h2 className="font-semibold">Generate with AI</h2><p className="mt-1 text-sm text-muted">Generated text stays editable. Choose an idea to use its outline and hook as context.</p>
      <form {...formProps} className="mt-5 grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="requestKey" value={requestKey} />
        <input type="hidden" name="brandId" value={brandId} />
        <label className="text-sm font-medium sm:col-span-2">Topic<textarea className={`${field} min-h-20`} name="topic" required maxLength={500} placeholder="What should this content help your audience understand?" /></label>
        <label className="text-sm font-medium">Format<select className={field} name="format" defaultValue="reel_script"><option value="caption">Caption</option><option value="carousel">Carousel</option><option value="reel_script">Reel script</option><option value="story">Story sequence</option></select></label>
        <label className="text-sm font-medium">Language<select className={field} name="language" defaultValue={defaultLanguage}><option value="uz">Uzbek</option><option value="ru">Russian</option><option value="en">English</option></select></label>
        <label className="text-sm font-medium sm:col-span-2">Use a saved idea (optional)<select className={field} name="sourceIdeaId" defaultValue=""><option value="">No linked idea</option>{ideas.map((idea) => <option key={idea.id} value={idea.id}>{idea.title}</option>)}</select></label>
        <div className="sm:col-span-2"><button disabled={pending || !requestKey} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Generating…" : "Generate draft"}</button></div>
      </form>
      {state.message && <p role="status" className={`mt-4 text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
    </section>
    {text && <section><h2 className="mb-3 text-lg font-semibold">Edit and save your generated draft</h2>{quality && <QualityPanel report={quality} basis="Scores of the text as it was generated." className="mb-6" />}<DraftForm key={runId} ideas={ideas} brandId={brandId} defaultText={text} initialType={format} generationRunId={runId} sourceIdeaId={sourceIdeaId} /></section>}
  </>;
}
