"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { VideoEditView } from "@/server/video-edit";
import { trimVideoAction } from "./actions";
import { MAX_TRIM_SECONDS, trimSchema } from "./trim";

const POLL_MS = 4000;
const round = (seconds: number) => Math.round(seconds * 10) / 10;
const field = "mt-1 w-28 rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand";

/** The preview, and the part of it to keep as a new video. */
export function TrimPanel({ assetId, title, available, initialEdits }: { assetId: string; title: string; available: boolean; initialEdits: VideoEditView[] }) {
  const player = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("");
  const [edits, setEdits] = useState(initialEdits);
  const [error, setError] = useState("");
  const [pending, begin] = useTransition();

  // Metadata can load before React attaches its handler.
  const readLength = useCallback(() => {
    const length = player.current?.duration;
    if (length && Number.isFinite(length)) setEnd((current) => current || String(Math.min(Math.floor(length * 10) / 10, MAX_TRIM_SECONDS)));
  }, []);
  useEffect(readLength, [readLength]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/videos/${assetId}/edits`, { cache: "no-store" });
      if (response.ok) setEdits(((await response.json()) as { edits: VideoEditView[] }).edits);
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [assetId]);
  const active = edits.some((edit) => edit.status === "processing");
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const here = (set: (value: string) => void) => () => { if (player.current) set(String(round(player.current.currentTime))); };
  const valid = start.trim() !== "" && end.trim() !== "" ? trimSchema.safeParse({ start: Number(start), end: Number(end) }) : null;
  const save = () => begin(async () => {
    const result = await trimVideoAction({ assetId, start: Number(start), end: Number(end) }).catch(() => ({ status: "error", message: "The request did not complete. Try again." }));
    setError(result.status === "error" ? result.message ?? "" : "");
    await refresh();
  });
  const remove = async (id: string) => {
    const response = await fetch(`/api/videos/${id}`, { method: "DELETE" }).catch(() => null);
    setError(response?.ok || response?.status === 404 ? "" : "It could not be canceled. Try again.");
    await refresh();
  };

  return <section aria-label="Trim" className="space-y-4">
    <video ref={player} controls playsInline preload="metadata" onLoadedMetadata={readLength} aria-label={`Preview of ${title}`} src={`/api/videos/${assetId}/download`} className="max-h-[70vh] w-full rounded-2xl border border-line bg-black" />
    <div className="rounded-2xl border border-line bg-white p-6 shadow-panel">
      <h2 className="font-semibold">Trim</h2>
      <p className="mt-1 text-sm text-muted">Pause the video where it should start and end, or type the seconds. The part between is saved as a new MP4, also when you keep everything; this video stays as it is.</p>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        {([["Start", start, setStart], ["End", end, setEnd]] as const).map(([label, value, set]) => <div key={label} className="flex items-end gap-2">
          <label className="text-sm font-medium">{label} (seconds)<input type="number" min={0} step={0.1} value={value} onChange={(event) => set(event.target.value)} className={`${field} block`} /></label>
          <button type="button" onClick={here(set)} className="rounded-xl border border-line px-3 py-2 text-sm font-medium">{label} here</button>
        </div>)}
      </div>
      <p className="mt-3 text-sm text-muted">{valid?.success ? `The new video lasts ${round(valid.data.end - valid.data.start)} seconds.` : valid?.error.issues[0].message ?? "Choose where the video ends."}</p>
      <button type="button" onClick={save} disabled={!available || pending || active || !valid?.success} className="mt-3 rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Starting…" : "Save as new video"}</button>
      {!available && <p className="mt-2 text-sm text-muted">Trimming is not set up on this server yet.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {edits.length > 0 && <ul className="mt-4 grid gap-3 border-t border-line pt-4 text-sm" aria-live="polite">{edits.map((edit) => <li key={edit.id} className="flex flex-wrap items-center justify-between gap-3">
        {edit.status === "done" ? <><span className="font-medium">New video is ready</span><Link href={`/videos/${edit.id}`} className="font-medium text-brand">Open</Link></>
          : <><span className={edit.status === "failed" ? "text-red-600" : "font-medium"}>{edit.message ?? "Making the new video… You can leave this page."}</span><button type="button" onClick={() => void remove(edit.id)} className="text-xs font-medium text-red-600">{edit.status === "failed" ? "Remove" : "Cancel"}</button></>}
      </li>)}</ul>}
    </div>
  </section>;
}
