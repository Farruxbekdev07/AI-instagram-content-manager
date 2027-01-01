"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cancelVideoAction } from "@/features/video-generation/actions";
import type { StoryScene } from "@/server/db/schema";
import type { SceneClipView } from "@/server/scene-clips";
import { isClip, type SceneMedia } from "./media-types";
import { generateSceneClipAction } from "./scene-clip-actions";
import { clipSeconds } from "./story-format";

const POLL_MS = 5000;
const ACTIVE: Record<string, string> = { not_sent: "Saved, not sent yet", queued: "Waiting to start…", running: "Generating the clip…", canceling: "Canceling…" };
const isActive = (clip: SceneClipView) => clip.status in ACTIVE;

/** Follows the clips of an episode; `onReady` runs once for each that finishes while the page is open. */
export function useSceneClips(episodeId: string, initial: SceneClipView[], onReady: (clip: SceneClipView) => void) {
  const [clips, setClips] = useState(initial);
  const finished = useRef(new Set(initial.filter((clip) => !isActive(clip)).map((clip) => clip.id)));
  const ready = useRef(onReady);
  useEffect(() => { ready.current = onReady; });

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/stories/${episodeId}/clips`, { cache: "no-store" });
      if (!response.ok) return;
      const { clips: current } = (await response.json()) as { clips: SceneClipView[] };
      setClips(current);
      for (const clip of current) {
        if (isActive(clip) || finished.current.has(clip.id)) continue;
        finished.current.add(clip.id);
        if (clip.media) ready.current(clip);
      }
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [episodeId]);
  const active = clips.some(isActive);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);
  return { clips, refresh };
}

type Props = {
  episodeId: string;
  index: number;
  scene: StoryScene;
  /** The episode's files. */
  media: Map<string, SceneMedia>;
  durations: number[];
  acceptsImage: boolean;
  clip?: SceneClipView;
  /** Why a clip cannot be requested now. */
  blocked: string | null;
  onBusy: (busy: boolean) => void;
  onIdentified: (sceneId: string) => void;
  onUse: (media: SceneMedia) => void;
  refresh: () => Promise<void>;
};

/** Generates the clip of a scene from its prompt, or from its picture if it has one. */
export function SceneClip({ episodeId, index, scene, media, durations, acceptsImage, clip, blocked, onBusy, onIdentified, onUse, refresh }: Props) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const seconds = clipSeconds(durations, scene.durationSeconds);

  const generate = async () => {
    setPending(true);
    setProblem("");
    onBusy(true);
    try {
      const result = await generateSceneClipAction({ episodeId, index, sceneId: scene.id, visualId: scene.visualId });
      if (result.sceneId) onIdentified(result.sceneId);
      if (result.error) setProblem(result.error);
    } catch {
      setProblem("The request did not complete. Reload the page before trying again.");
    } finally {
      await refresh();
      setPending(false);
      onBusy(false);
    }
  };
  const cancel = async (jobId: string) => {
    await cancelVideoAction(jobId).catch(() => null);
    await refresh();
  };

  if (clip && isActive(clip)) return <div className="grid gap-2 text-sm" role="status">
    <div className="flex items-center justify-between gap-4">
      <span>{ACTIVE[clip.status]}</span>
      {clip.status !== "canceling" && <button type="button" onClick={() => void cancel(clip.id)} className="text-xs font-medium text-red-600">Cancel clip</button>}
    </div>
    {clip.status !== "not_sent" && <div role="progressbar" aria-label={`Generating the clip of scene ${index + 1}`} className="h-1.5 animate-pulse rounded-full bg-brand/40" />}
    <span className="text-xs text-muted">It usually takes a few minutes. You can leave this page; the clip is added to the scene when it is ready.</span>
  </div>;

  const visual = scene.visualId ? media.get(scene.visualId) : undefined;
  const finished = clip?.media;
  if (scene.visualId && (!visual || isClip(visual.contentType))) {
    const picture = clip?.sourceId && finished?.id === scene.visualId ? media.get(clip.sourceId) : undefined;
    return picture ? <div className="flex flex-wrap items-center gap-4 text-sm">
      <button type="button" onClick={() => onUse(picture)} className="font-semibold text-brand">Back to the picture</button>
      <span className="text-xs text-muted">The picture is kept for two days after the clip replaced it.</span>
    </div> : null;
  }
  if (visual && !acceptsImage) return null;

  const message = problem || clip?.message;
  const label = visual ? "Animate this picture" : clip ? "Generate again" : "Generate clip";
  return <div className="grid gap-1.5 text-sm">
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" onClick={() => void generate()} disabled={pending || Boolean(blocked)} className="rounded-xl border border-line px-3 py-2 font-medium disabled:opacity-60">{pending ? "Starting…" : label}</button>
      {finished && <button type="button" onClick={() => onUse(finished)} className="font-semibold text-brand">Use the generated clip</button>}
      {blocked && !pending && <span className="text-xs text-muted">{blocked}</span>}
    </div>
    <span className="text-xs text-muted">{visual ? `Makes a ${seconds}-second clip that starts from this picture and replaces it` : `Makes a ${seconds}-second clip from the video prompt below`}, using your AI budget.{seconds < scene.durationSeconds ? " Its last frame is held until the scene ends." : ""}</span>
    {message && <span role="alert" className="text-xs text-red-600">{message}</span>}
  </div>;
}
