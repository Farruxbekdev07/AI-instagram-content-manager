"use client";

import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { saveVideoPostAction } from "./actions";
import { MAX_CAPTION_LENGTH, MAX_HASHTAGS, MAX_TITLE_LENGTH, type VideoPost } from "./post-content";

const field = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function VideoPostForm({ assetId, post }: { assetId: string; post: VideoPost }) {
  const { state, pending, formProps } = usePreservedActionForm(saveVideoPostAction);
  return <form {...formProps} className="space-y-4">
    <input type="hidden" name="assetId" value={assetId} />
    <label className="block text-sm font-medium">Title (only you see it)<input className={field} name="title" maxLength={MAX_TITLE_LENGTH} defaultValue={post.title} /></label>
    <label className="block text-sm font-medium">Caption<textarea className={`${field} min-h-32`} name="caption" maxLength={MAX_CAPTION_LENGTH} defaultValue={post.caption} /></label>
    <label className="block text-sm font-medium">Hashtags (up to {MAX_HASHTAGS})<textarea className={`${field} min-h-16`} name="hashtags" maxLength={3000} defaultValue={post.hashtags.join(" ")} placeholder="#food #toshkent" /></label>
    {state.message && <p role="status" className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
    <button disabled={pending} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save details"}</button>
  </form>;
}
