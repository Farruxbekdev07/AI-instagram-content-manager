"use client";

import { useState } from "react";
import { isClip, MEDIA_HINTS, MEDIA_TYPES, mediaTypeOf, type MediaKind, type SceneMedia } from "./media-types";
import { completeMediaAction, prepareMediaAction } from "./reel-actions";

async function upload(file: File, kind: MediaKind, episodeId: string): Promise<SceneMedia> {
  const type = mediaTypeOf(file.type);
  if (!type || MEDIA_TYPES[type].kind !== kind) throw new Error(`Choose ${MEDIA_HINTS[kind].hint}.`);
  if (file.size < 1 || file.size > MEDIA_TYPES[type].maxBytes) throw new Error(`This file is empty or too large. Choose ${MEDIA_HINTS[kind].hint}.`);
  const prepared = await prepareMediaAction({ episodeId, contentType: type, sizeBytes: file.size });
  if ("error" in prepared) throw new Error(prepared.error);
  const stored = await fetch(prepared.uploadUrl, { method: "PUT", headers: { "content-type": type, "if-none-match": "*" }, body: file }).catch(() => null);
  if (!stored?.ok) throw new Error("The file did not reach storage. Check your connection and try again.");
  const media = await completeMediaAction(prepared.mediaId);
  if ("error" in media) throw new Error(media.error);
  return media;
}

type Props = { episodeId: string; kind: MediaKind; label: string; media?: SceneMedia; onChange: (media: SceneMedia | undefined) => void; onBusy: (busy: boolean) => void };

/** One file slot of a scene: choose, preview, replace or remove. */
export function SceneFile({ episodeId, kind, label, media, onChange, onBusy }: Props) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setPending(true);
    setProblem("");
    onBusy(true);
    try {
      onChange(await upload(file, kind, episodeId));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The upload failed. Try again.");
    } finally {
      setPending(false);
      onBusy(false);
    }
  };
  const source = media && `/api/story-media/${media.id}`;

  return <div className="grid content-start gap-2 rounded-xl border border-dashed border-line p-3 text-sm">
    <span className="font-medium">{label}</span>
    {media && (media.kind === "audio" ? <audio controls preload="none" className="w-full" src={source} />
      : isClip(media.contentType) ? <video controls preload="metadata" className="max-h-56 rounded-lg bg-black" src={source} />
      // A private file behind a short-lived redirect: the image optimizer cannot fetch it.
      // eslint-disable-next-line @next/next/no-img-element
      : <img alt="" className="max-h-56 justify-self-start rounded-lg" src={source} />)}
    <div className="flex items-center gap-4">
      <label className={`font-semibold text-brand ${pending ? "opacity-60" : "cursor-pointer"}`}>{pending ? "Uploading…" : media ? "Replace" : "Choose file"}
        <input type="file" className="sr-only" aria-label={label} accept={MEDIA_HINTS[kind].accept} disabled={pending} onChange={(event) => { void choose(event.target.files?.[0]); event.currentTarget.value = ""; }} />
      </label>
      {media && !pending && <button type="button" className="text-xs font-medium text-red-600" onClick={() => onChange(undefined)}>Remove file</button>}
    </div>
    {!media && !pending && <span className="text-xs text-muted">{MEDIA_HINTS[kind].hint}</span>}
    {problem && <span role="alert" className="text-xs text-red-600">{problem}</span>}
  </div>;
}
