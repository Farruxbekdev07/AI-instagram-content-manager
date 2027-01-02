"use client";

import { useCallback, useEffect, useState } from "react";
import { generateIdeasAction, saveGeneratedIdeaAction } from "./actions";
import type { FormActionState } from "@/features/forms/action-state";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import type { GeneratedIdea } from "@/server/ai/content-generator";

const field = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function IdeaGenerator({ brandId = "", defaultLanguage = "uz" }: { brandId?: string; defaultLanguage?: "uz" | "ru" | "en" }) {
  const { state, pending, formProps } = usePreservedActionForm(generateIdeasAction, { retainData: true });
  const [requestKey, setRequestKey] = useState("");
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, [state]);
  const runId = typeof state.data?.runId === "string" ? state.data.runId : "";
  const ideas = Array.isArray(state.data?.ideas) ? state.data.ideas as GeneratedIdea[] : [];
  return <section className="mb-8 rounded-2xl border border-line bg-white p-6 shadow-panel">
    <h2 className="font-semibold">Generate ideas with AI</h2>
    <p className="mt-1 text-sm text-muted">Leave the topic empty for suggestions from {brandId ? "the selected brand" : "your creator profile"}, or type your own topic. Uzbek, Russian and English.</p>
    <form {...formProps} className="mt-5 grid gap-4 sm:grid-cols-4">
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="brandId" value={brandId} />
      <label className="text-sm font-medium sm:col-span-2">Topic or seed (optional)<input className={field} name="topic" maxLength={300} placeholder="For example, affordable meal prep" /></label>
      <label className="text-sm font-medium">Language<select className={field} name="language" defaultValue={defaultLanguage}><option value="uz">Uzbek</option><option value="ru">Russian</option><option value="en">English</option></select></label>
      <label className="text-sm font-medium">Ideas<select className={field} name="count" defaultValue="4">{[3, 4, 5, 6, 8].map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
      <div className="sm:col-span-4"><button disabled={pending || !requestKey} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Generating…" : "Generate ideas"}</button></div>
    </form>
    {state.message && <p role="status" className={`mt-4 text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
    {ideas.length > 0 && <div className="mt-5 grid gap-4 md:grid-cols-2">{ideas.map((idea, index) => <article key={`${runId}-${index}`} className="rounded-xl border border-line p-4">
      <div className="mb-2 flex items-start justify-between gap-3"><div><span className="text-xs capitalize text-brand">{idea.contentFormat} · {idea.angle}</span><h3 className="mt-1 font-semibold">{idea.title}</h3></div><SaveGeneratedIdeaForm payload={JSON.stringify({ ...idea, generationRunId: runId })} /></div>
      <p className="text-sm text-muted">{idea.description}</p><p className="mt-3 text-sm"><span className="font-medium">Hook:</span> {idea.hook}</p><ol className="mt-3 list-inside list-decimal space-y-1 text-xs text-muted">{idea.outline.map((point, itemIndex) => <li key={itemIndex}>{point}</li>)}</ol><p className="mt-3 text-xs text-muted">CTA: {idea.callToAction}</p>
    </article>)}</div>}
  </section>;
}

// A thrown save must not reach the error boundary and discard the generated ideas.
function SaveGeneratedIdeaForm({ payload }: { payload: string }) {
  const save = useCallback(async (_previous: FormActionState, formData: FormData): Promise<FormActionState> => {
    return saveGeneratedIdeaAction(formData);
  }, []);
  const { state, pending, formProps } = usePreservedActionForm(save);
  return <form {...formProps}><input type="hidden" name="idea" value={payload} /><button disabled={pending || state.status === "success"} className="shrink-0 rounded-lg bg-ink px-3 py-2 text-xs font-medium text-white disabled:opacity-60">Save idea</button>{state.message && <p role="status" className={`mt-1 text-xs ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}</form>;
}
