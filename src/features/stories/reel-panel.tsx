"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import type { FormActionState } from "@/features/forms/action-state";
import type { ReelView } from "@/server/reels/service";
import { MUSIC_LEVELS, type MusicLevel, type SceneMedia } from "./media-types";
import { cancelReelAction, startReelAction } from "./reel-actions";
import { SceneFile } from "./scene-files";

const POLL_MS = 5000;
const LABELS: Record<ReelView["status"], string> = { queued: "Waiting to start…", running: "Making the Reel…", succeeded: "Ready", failed: "Failed", canceled: "Canceled" };
const isActive = (reel: ReelView) => reel.status === "queued" || reel.status === "running";

/** `blocked` says what is still missing before a Reel can be made. */
export function ReelPanel({ episodeId, blocked, initialReels, media }: { episodeId: string; blocked: string | null; initialReels: ReelView[]; media: SceneMedia[] }) {
  const [reels, setReels] = useState(initialReels);
  const [subtitles, setSubtitles] = useState(true);
  // The episode keeps the music of its latest Reel.
  const last = initialReels[0]?.music;
  const [music, setMusic] = useState(() => media.find((file) => file.id === last?.mediaId));
  const [level, setLevel] = useState<MusicLevel>(last?.level ?? "soft");
  const [uploading, setUploading] = useState(false);
  const [state, setState] = useState<FormActionState>({ status: "idle" });
  const [pending, start] = useTransition();

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/stories/${episodeId}/reels`, { cache: "no-store" });
      if (response.ok) setReels(((await response.json()) as { reels: ReelView[] }).reels);
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [episodeId]);
  const active = reels.some(isActive);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const create = () => start(async () => {
    setState(await startReelAction({ episodeId, subtitles, ...(music ? { music: { mediaId: music.id, level } } : {}) }).catch((): FormActionState => ({ status: "error", message: "The request did not complete. Try again." })));
    await refresh();
  });
  const cancel = async (id: string) => {
    await cancelReelAction(id).catch(() => null);
    setState({ status: "idle" });
    await refresh();
  };

  return <section className="grid gap-4 rounded-2xl border border-line bg-white p-5" aria-label="Reel">
    <div><h2 className="font-semibold">Finished Reel</h2><p className="mt-1 text-sm text-muted">Joins the scenes in order into one vertical video. A scene with a voice-over lasts at least as long as the voice.</p></div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={subtitles} onChange={(event) => setSubtitles(event.target.checked)} />Show the narration as subtitles in the video</label>
    <SceneFile episodeId={episodeId} kind="audio" label="Background music (optional)" media={music} onChange={setMusic} onBusy={setUploading} />
    {music && <label className="flex items-center gap-2 text-sm">Music volume<select value={level} onChange={(event) => setLevel(event.target.value as MusicLevel)} className="rounded-xl border border-line bg-white px-3 py-2">{Object.entries(MUSIC_LEVELS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></label>}
    <p className="text-xs text-muted">The music repeats to the end and gets quieter under voices. Use only music you have the right to publish.</p>
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" onClick={create} disabled={pending || active || uploading || Boolean(blocked)} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Starting…" : "Create Reel"}</button>
      {blocked && !active && <span className="text-sm text-muted">{blocked}</span>}
    </div>
    {state.message && (state.status === "error" || active) && <p role={state.status === "error" ? "alert" : "status"} className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
    {reels.length > 0 && <ul className="grid gap-4" aria-live="polite">{reels.map((reel) => <li key={reel.id} className="border-t border-line pt-4 text-sm">
      <div className="flex items-center justify-between gap-4">
        <span className="font-medium">{LABELS[reel.status]}</span>
        {isActive(reel) && <button type="button" onClick={() => void cancel(reel.id)} className="text-xs font-medium text-red-600">Cancel</button>}
      </div>
      {isActive(reel) && <div role="progressbar" aria-label="Making the Reel" className="mt-3 h-1.5 animate-pulse rounded-full bg-brand/40" />}
      {reel.message && <p className="mt-2 text-red-600">{reel.message}</p>}
      {reel.status === "succeeded" && !reel.videoId && <p className="mt-2 text-muted">This video was deleted.</p>}
      {reel.videoId && <div className="mt-3">
        <video controls preload="none" className="max-h-96 w-full rounded-xl bg-black" src={`/api/videos/${reel.videoId}/download`} />
        <div className="mt-2 flex gap-4 font-medium"><a href={`/api/videos/${reel.videoId}/download?download=1`} className="text-brand">Download</a><Link href={`/videos/${reel.videoId}`} className="text-brand">Open in library</Link></div>
      </div>}
    </li>)}</ul>}
  </section>;
}
