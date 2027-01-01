"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cancelVideoAction } from "@/features/video-generation/actions";
import type { StoryScene } from "@/server/db/schema";
import type { SceneClipView } from "@/server/scene-clips";
import { isClip, type SceneMedia } from "./media-types";
import { generateSceneClipAction } from "./scene-clip-actions";
import { clipSeconds } from "./story-format";

const POLL_MS = 5000;
const ACTIVE: Record<string, string> = { not_sent: "Saved, not sent yet", queued: "Waiting to start…", canceling: "Canceling…" };
export const isActive = (job: SceneClipView) => job.status === "running" || job.status in ACTIVE;

/** Follows the generated clips or voices of an episode; `onReady` runs once for each that finishes while the page is open. */
export function useSceneJobs<T extends SceneClipView>(episodeId: string, list: "clips" | "voices", initial: T[], onReady: (job: T) => void) {
  const [jobs, setJobs] = useState(initial);
  const finished = useRef(new Set(initial.filter((job) => !isActive(job)).map((job) => job.id)));
  const ready = useRef(onReady);
  useEffect(() => { ready.current = onReady; });

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/stories/${episodeId}/${list}`, { cache: "no-store" });
      if (!response.ok) return;
      const current = ((await response.json()) as Record<string, T[]>)[list];
      setJobs(current);
      for (const job of current) {
        if (isActive(job) || finished.current.has(job.id)) continue;
        finished.current.add(job.id);
        if (job.media) ready.current(job);
      }
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [episodeId, list]);
  const active = jobs.some(isActive);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);
  return { jobs, refresh };
}

export type SceneRequestProps = {
  episodeId: string;
  index: number;
  /** Why nothing can be requested now. */
  blocked: string | null;
  onBusy: (busy: boolean) => void;
  onIdentified: (sceneId: string) => void;
  refresh: () => Promise<void>;
};

/** One request for a scene at a time, and what went wrong with it. */
export function useSceneRequest({ onBusy, onIdentified, refresh }: Pick<SceneRequestProps, "onBusy" | "onIdentified" | "refresh">) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const request = async (action: () => Promise<{ sceneId?: string; error?: string }>) => {
    setPending(true);
    setProblem("");
    onBusy(true);
    try {
      const result = await action();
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
  return { pending, problem, request };
}

type ProgressProps = { job: SceneClipView; running: string; progress: string; cancel: string; note: string; refresh: () => Promise<void> };
export function SceneJobProgress({ job, running, progress, cancel, note, refresh }: ProgressProps) {
  const stop = async () => {
    await cancelVideoAction(job.id).catch(() => null);
    await refresh();
  };
  return <div className="grid gap-2 text-sm" role="status">
    <div className="flex items-center justify-between gap-4">
      <span>{ACTIVE[job.status] ?? running}</span>
      {job.status !== "canceling" && <button type="button" onClick={() => void stop()} className="text-xs font-medium text-red-600">{cancel}</button>}
    </div>
    {job.status !== "not_sent" && <div role="progressbar" aria-label={progress} className="h-1.5 animate-pulse rounded-full bg-brand/40" />}
    <span className="text-xs text-muted">{note}</span>
  </div>;
}

type Props = SceneRequestProps & {
  scene: StoryScene;
  /** The episode's files. */
  media: Map<string, SceneMedia>;
  durations: number[];
  acceptsImage: boolean;
  clip?: SceneClipView;
  onUse: (media: SceneMedia) => void;
};

/** Generates the clip of a scene from its prompt, or from its picture if it has one. */
export function SceneClip({ episodeId, index, scene, media, durations, acceptsImage, clip, blocked, onBusy, onIdentified, onUse, refresh }: Props) {
  const { pending, problem, request } = useSceneRequest({ onBusy, onIdentified, refresh });
  const seconds = clipSeconds(durations, scene.durationSeconds);
  if (clip && isActive(clip)) return <SceneJobProgress job={clip} running="Generating the clip…" progress={`Generating the clip of scene ${index + 1}`} cancel="Cancel clip" note="It usually takes a few minutes. You can leave this page; the clip is added to the scene when it is ready." refresh={refresh} />;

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
      <button type="button" onClick={() => void request(() => generateSceneClipAction({ episodeId, index, sceneId: scene.id, visualId: scene.visualId }))} disabled={pending || Boolean(blocked)} className="rounded-xl border border-line px-3 py-2 font-medium disabled:opacity-60">{pending ? "Starting…" : label}</button>
      {finished && <button type="button" onClick={() => onUse(finished)} className="font-semibold text-brand">Use the generated clip</button>}
      {blocked && !pending && <span className="text-xs text-muted">{blocked}</span>}
    </div>
    <span className="text-xs text-muted">{visual ? `Makes a ${seconds}-second clip that starts from this picture and replaces it` : `Makes a ${seconds}-second clip from the video prompt below`}, using your AI budget.{seconds < scene.durationSeconds ? " Its last frame is held until the scene ends." : ""}</span>
    {message && <span role="alert" className="text-xs text-red-600">{message}</span>}
  </div>;
}
