"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { ContentDraft, ContentIdea } from "@/server/db/schema";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { saveDraftAction } from "./actions";

const fieldClass = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function DraftForm({ draft, ideas, defaultText, initialType, generationRunId, sourceIdeaId }: { draft?: ContentDraft; ideas: Pick<ContentIdea, "id" | "title">[]; defaultText?: string; initialType?: string; generationRunId?: string; sourceIdeaId?: string }) {
  const router = useRouter();
  const { state, pending, formProps } = usePreservedActionForm(saveDraftAction);
  useEffect(() => { if (state.redirectTo) router.replace(state.redirectTo); }, [router, state.redirectTo]);

  return (
    // Remount only when the stored draft changes, so fields pick up the saved or restored values.
    <form key={draft ? String(draft.updatedAt) : "new"} {...formProps} className="space-y-5 rounded-2xl border border-line bg-white p-6 shadow-panel">
      <input type="hidden" name="id" value={draft?.id ?? ""} />
      <input type="hidden" name="generationRunId" value={draft?.generationRunId ?? generationRunId ?? ""} />
      <label className="block text-sm font-medium">Title<input className={fieldClass} name="title" required maxLength={160} defaultValue={draft?.title ?? ""} placeholder="Draft title" /></label>
      {state.fieldErrors?.title?.[0] && <p className="text-xs text-red-600">{state.fieldErrors.title[0]}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium">Format<select className={fieldClass} name="draftType" defaultValue={draft?.draftType ?? initialType ?? "caption"}><option value="caption">Caption</option><option value="carousel">Carousel</option><option value="reel_script">Reel script</option><option value="story">Story sequence</option></select></label>
        <label className="block text-sm font-medium">Status<select className={fieldClass} name="status" defaultValue={draft?.status ?? "draft"}><option value="draft">Draft</option><option value="ready">Ready</option><option value="archived">Archived</option></select></label>
      </div>
      <label className="block text-sm font-medium">Related idea <span className="font-normal text-muted">(optional)</span><select className={fieldClass} name="sourceIdeaId" defaultValue={draft?.sourceIdeaId ?? sourceIdeaId ?? ""}><option value="">No related idea</option>{ideas.map((idea) => <option key={idea.id} value={idea.id}>{idea.title}</option>)}</select></label>
      {state.message && <p role="status" className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
      <label className="block text-sm font-medium">Content<textarea className={`${fieldClass} min-h-72 resize-y`} name="text" maxLength={20000} defaultValue={draft?.body.text ?? defaultText ?? ""} placeholder="Write your content draft…" /></label>
      {state.fieldErrors?.text?.[0] && <p className="text-xs text-red-600">{state.fieldErrors.text[0]}</p>}
      <button disabled={pending} className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save draft"}</button>
    </form>
  );
}
