"use client";

import { useEffect, useRef } from "react";
import type { ContentIdea } from "@/server/db/schema";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { saveIdeaAction } from "./actions";

const inputClass = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function IdeaForm({ idea, compact = false, brandId = "" }: { idea?: ContentIdea; compact?: boolean; brandId?: string }) {
  const { state, pending, formProps } = usePreservedActionForm(saveIdeaAction);
  const formRef = useRef<HTMLFormElement>(null);
  const isNew = !idea;
  // A successfully added idea clears the "new idea" form; a failure never does.
  useEffect(() => {
    if (isNew && state.status === "success") formRef.current?.reset();
  }, [isNew, state]);

  return (
    <form ref={formRef} key={idea ? String(idea.updatedAt) : "new"} {...formProps} className="space-y-4">
      <input type="hidden" name="id" value={idea?.id ?? ""} />
      <input type="hidden" name="brandId" value={brandId} />
      <label className="block text-sm font-medium">Title<input className={inputClass} name="title" required maxLength={140} defaultValue={idea?.title ?? ""} placeholder="A useful content idea" /></label>
      {state.fieldErrors?.title?.[0] && <p className="text-xs text-red-600">{state.fieldErrors.title[0]}</p>}
      <div className={compact ? "grid gap-4 sm:grid-cols-2" : "space-y-4"}>
        <label className="block text-sm font-medium">Format<select className={inputClass} name="contentFormat" defaultValue={idea?.contentFormat ?? "reel"}><option value="reel">Reel</option><option value="carousel">Carousel</option><option value="post">Post</option><option value="story">Story</option></select></label>
        <label className="block text-sm font-medium">Status<select className={inputClass} name="status" defaultValue={idea?.status ?? "proposed"}><option value="proposed">Proposed</option><option value="saved">Saved</option><option value="dismissed">Dismissed</option><option value="converted">Converted</option></select></label>
      </div>
      <label className="block text-sm font-medium">Audience<textarea className={`${inputClass} min-h-16`} name="targetAudience" maxLength={300} defaultValue={idea?.targetAudience ?? ""} placeholder="Who is this for?" /></label>
      <label className="block text-sm font-medium">Hook<textarea className={`${inputClass} min-h-16`} name="hook" maxLength={500} defaultValue={idea?.hook ?? ""} placeholder="Opening line or angle" /></label>
      <input type="hidden" name="generationRunId" value={idea?.generationRunId ?? ""} />
      <label className="block text-sm font-medium">Angle<input className={inputClass} name="angle" maxLength={500} defaultValue={idea?.angle ?? ""} /></label>
      <label className="block text-sm font-medium">Outline<textarea className={`${inputClass} min-h-24`} name="outline" defaultValue={idea?.outline.join("\n") ?? ""} placeholder="One step per line" /></label>
      <label className="block text-sm font-medium">Call to action<input className={inputClass} name="callToAction" maxLength={300} defaultValue={idea?.callToAction ?? ""} /></label>
      <label className="block text-sm font-medium">Why it may resonate<textarea className={`${inputClass} min-h-16`} name="rationale" maxLength={800} defaultValue={idea?.rationale ?? ""} /></label>
      <label className="block text-sm font-medium">Description<textarea className={`${inputClass} min-h-24`} name="description" maxLength={4000} defaultValue={idea?.description ?? ""} placeholder="What would this piece of content cover?" /></label>
      {state.message && <p role="status" className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
      <button disabled={pending} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : idea ? "Save changes" : "Save idea"}</button>
    </form>
  );
}
