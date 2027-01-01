import "server-only";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, count, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { MAX_REEL_SECONDS, MEDIA_TYPES, type MediaType, type ReelMusic } from "@/features/stories/media-types";
import { totalSeconds } from "@/features/stories/story-format";
import { AiProviderError } from "../ai/core/errors";
import { operationalLimit } from "../ai/operational-limits";
import { getDb } from "../db/client";
import { reelRenders, type ReelRender, type StoryMedia } from "../db/schema";
import { MAX_GENERATED_VIDEO_BYTES, storeGeneratedVideo } from "../generated-video";
import { reelQueue, type ReelQueue } from "../jobs/queue";
import { logger } from "../logger";
import { findUploadedMedia, ownsSceneMedia } from "../story-media";
import { getEpisode } from "../story-repository";
import { isVideoStorageFull, markVideoAssetForDeletion } from "../video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "../video-storage";
import { getVideoUploadStatus } from "../video-upload-status";
import { composeReel, type ComposeScene } from "./compose";
import { ReelError } from "./format";

const ACTIVE: ReelRender["status"][] = ["queued", "running"];
/** After this an unfinished render is given up; nothing else will end it if the worker died. */
export const REEL_DEADLINE_MS = 60 * 60_000;

const owned = (workspaceId: string, renderId: string) => and(eq(reelRenders.workspaceId, workspaceId), eq(reelRenders.id, renderId));

/** Shown to the user as it is. */
export class ReelRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReelRequestError";
  }
}

/** Whether Reels can be made here. What is missing goes to the log, by name only. */
export function reelsReady(queue: Pick<ReelQueue, "isConfigured"> = reelQueue): boolean {
  const missing = [...(queue.isConfigured() ? [] : ["TRIGGER_SECRET_KEY"]), ...(getVideoUploadStatus().ready ? [] : ["private video storage"])];
  if (missing.length) logger.warn("reels_not_configured", { missing: missing.join(", ") });
  return !missing.length;
}

async function finish(workspaceId: string, renderId: string, status: "succeeded" | "failed" | "canceled", errorCategory: string | null = null): Promise<ReelRender | undefined> {
  const [row] = await getDb().update(reelRenders).set({ status, errorCategory, finishedAt: new Date() })
    .where(and(owned(workspaceId, renderId), inArray(reelRenders.status, ACTIVE))).returning();
  if (row) logger.info("reel_finished", { renderId, status, ...(errorCategory ? { errorCategory } : {}) });
  return row;
}

/** Makes a Reel from the episode as last saved. `workspaceId` comes from the session. */
export async function startReel({ workspaceId, episodeId, subtitles, music }: { workspaceId: string; episodeId: string; subtitles: boolean; music?: ReelMusic }, queue: ReelQueue = reelQueue): Promise<string> {
  if (!reelsReady(queue)) throw new ReelRequestError("Reel assembly is not set up on this server yet.");
  const found = await getEpisode(workspaceId, episodeId);
  if (!found) throw new ReelRequestError("That episode is not available in this workspace.");
  const { scenes } = found.episode;
  if (!scenes.length) throw new ReelRequestError("Create the storyboard first.");
  const empty = scenes.findIndex((scene) => !scene.visualId);
  if (empty >= 0) throw new ReelRequestError(`Add a picture or clip to scene ${empty + 1}.`);
  if (totalSeconds(scenes) > MAX_REEL_SECONDS) throw new ReelRequestError(`A Reel can last up to ${MAX_REEL_SECONDS} seconds. Shorten some scenes.`);
  if (!(await ownsSceneMedia(workspaceId, episodeId, scenes))) throw new ReelRequestError("A file of this episode is no longer available. Attach it again.");
  if (music && !(await ownsSceneMedia(workspaceId, episodeId, [{ audioId: music.mediaId }]))) throw new ReelRequestError("The background music is no longer available. Choose the file again.");
  if (await isVideoStorageFull(workspaceId)) throw new ReelRequestError("Your video storage is full. Delete videos you no longer need.");

  await getDb().update(reelRenders).set({ status: "failed", errorCategory: "timed_out", finishedAt: new Date() })
    .where(and(eq(reelRenders.workspaceId, workspaceId), inArray(reelRenders.status, ACTIVE), lt(reelRenders.createdAt, new Date(Date.now() - REEL_DEADLINE_MS))));
  // One that never reached the worker cost nothing and does not count.
  const [today] = await getDb().select({ total: count() }).from(reelRenders)
    .where(and(eq(reelRenders.workspaceId, workspaceId), gt(reelRenders.createdAt, new Date(Date.now() - 24 * 60 * 60_000)), sql`${reelRenders.errorCategory} is distinct from 'not_sent'`));
  if (today.total >= operationalLimit("REEL_DAILY_LIMIT")) throw new ReelRequestError("Your workspace reached its daily limit of Reels. Try again tomorrow.");

  const [render] = await getDb().insert(reelRenders).values({
    workspaceId,
    episodeId,
    input: { subtitles, ...(music ? { music } : {}), scenes: scenes.map(({ narration, onScreenText, durationSeconds, visualId, audioId }) => ({ narration, onScreenText, durationSeconds, visualId: visualId!, ...(audioId ? { audioId } : {}) })) },
  }).onConflictDoNothing().returning();
  // The unique index allows one unfinished Reel per workspace.
  if (!render) throw new ReelRequestError("Another Reel is already being made. Wait for it to finish or cancel it.");

  try {
    const triggerRunId = await queue.dispatch(render);
    await getDb().update(reelRenders).set({ triggerRunId }).where(owned(workspaceId, render.id));
    logger.info("reel_dispatched", { renderId: render.id, triggerRunId });
  } catch (error) {
    logger.error("reel_dispatch_failed", error, { renderId: render.id });
    await finish(workspaceId, render.id, "failed", "not_sent");
    throw new ReelRequestError("The Reel could not be started. Try again in a few minutes.");
  }
  return render.id;
}

export async function cancelReel(workspaceId: string, renderId: string, queue: ReelQueue = reelQueue): Promise<boolean> {
  const render = await finish(workspaceId, renderId, "canceled");
  if (render?.triggerRunId) await queue.cancel(render.triggerRunId).catch((error) => logger.error("reel_run_cancel_failed", error, { renderId }));
  return Boolean(render);
}

export type ReelView = { id: string; status: ReelRender["status"]; message: string | null; videoId: string | null; music: ReelMusic | null; createdAt: string };

function failureMessage(category: string | null): string {
  const scene = category?.match(/^scene_(\d+)_(visual|audio)$/);
  if (scene) return `The ${scene[2] === "audio" ? "voice-over" : "picture or clip"} of scene ${scene[1]} could not be read. Replace the file and try again.`;
  if (category === "music") return "The background music could not be read. Choose another file.";
  if (category === "too_long") return `With the voice-overs the Reel is longer than ${MAX_REEL_SECONDS} seconds. Shorten or remove some.`;
  if (category === "media_missing") return "A file of this episode is no longer available. Attach it again.";
  if (category === "not_sent") return "The Reel could not be started. Try again in a few minutes.";
  if (category === "timed_out") return "Making the Reel took too long. Try again.";
  if (category === "output_too_large") return "The finished Reel is too large. Shorten some scenes.";
  return "The Reel could not be made. Try again.";
}

export async function listReels(workspaceId: string, episodeId: string, limit = 5): Promise<ReelView[]> {
  const rows = await getDb().select({
    id: reelRenders.id, status: reelRenders.status, errorCategory: reelRenders.errorCategory, createdAt: reelRenders.createdAt,
    music: sql<ReelMusic | null>`${reelRenders.input}->'music'`,
    videoId: sql<string | null>`(select a.id::text from video_assets a where a.id = reel_renders.id and a.workspace_id = reel_renders.workspace_id and a.status in ('uploaded', 'ready'))`,
  }).from(reelRenders).where(and(eq(reelRenders.workspaceId, workspaceId), eq(reelRenders.episodeId, episodeId))).orderBy(desc(reelRenders.createdAt)).limit(limit);
  return rows.map((row) => {
    const expired = ACTIVE.includes(row.status) && row.createdAt.getTime() < Date.now() - REEL_DEADLINE_MS;
    const status = expired ? "failed" : row.status;
    return { id: row.id, status, message: status === "failed" ? failureMessage(expired ? "timed_out" : row.errorCategory) : null, videoId: status === "succeeded" ? row.videoId : null, music: row.music, createdAt: row.createdAt.toISOString() };
  });
}

export async function download(media: Pick<StoryMedia, "storageKey" | "sizeBytes">, target: string) {
  const url = createPresignedObjectUrl(getObjectStorageConfig(), { key: media.storageKey, method: "GET", expiresSeconds: 600 });
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(120_000) });
  if (response.status === 404) throw new ReelError("media_missing");
  if (!response.ok || !response.body) throw Object.assign(new Error("Storage refused the download."), { status: response.status });
  let received = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.byteLength;
      done(received > media.sizeBytes ? new ReelError("media_missing") : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), limit, createWriteStream(target));
}

/**
 * One run in the worker. Repeating it is harmless: nothing outside is charged
 * and the video has the render's ID. Throws only what another attempt may fix.
 */
export async function runReel(renderId: string, workspaceId: string): Promise<"finished" | "gone"> {
  const [render] = await getDb().update(reelRenders).set({ status: "running" }).where(and(owned(workspaceId, renderId), inArray(reelRenders.status, ACTIVE))).returning();
  if (!render) return "gone";
  const { scenes, subtitles, music } = render.input;
  const dir = await mkdtemp(path.join(tmpdir(), "reel-"));
  try {
    const media = new Map((await findUploadedMedia(workspaceId, [...scenes.flatMap((scene) => [scene.visualId, ...(scene.audioId ? [scene.audioId] : [])]), ...(music ? [music.mediaId] : [])])).map((row) => [row.id, row]));
    const files = new Map<string, { file: string; contentType: string }>();
    const fetched = async (id: string) => {
      const row = media.get(id);
      if (!row) throw new ReelError("media_missing");
      const known = files.get(id);
      if (known) return known;
      const file = { file: `media${files.size}.${MEDIA_TYPES[row.contentType as MediaType].extension}`, contentType: row.contentType };
      await download(row, path.join(dir, file.file));
      files.set(id, file);
      return file;
    };
    const prepared: ComposeScene[] = [];
    for (const { visualId, audioId, ...scene } of scenes) prepared.push({ ...scene, visual: await fetched(visualId), ...(audioId ? { audio: await fetched(audioId) } : {}) });

    const startedAt = Date.now();
    const { file, seconds } = await composeReel(prepared, { dir, subtitles, ...(music ? { music: { ...(await fetched(music.mediaId)), level: music.level } } : {}) });
    const bytes = await readFile(path.join(dir, file));
    logger.info("reel_composed", { renderId, seconds: Math.round(seconds), tookMs: Date.now() - startedAt, sizeBytes: bytes.byteLength });
    if (bytes.byteLength > MAX_GENERATED_VIDEO_BYTES) throw new ReelError("output_too_large");
    const [current] = await getDb().select({ status: reelRenders.status }).from(reelRenders).where(owned(workspaceId, renderId)).limit(1);
    if (current?.status !== "running") return "gone";
    await storeGeneratedVideo({ workspaceId, jobId: renderId, model: "storyboard", bytes, correlationId: renderId, fileName: `reel-${renderId.slice(0, 8)}.mp4`, source: "reel" });
    // Canceled during the last step: do not leave a video nobody asked for.
    if (!(await finish(workspaceId, renderId, "succeeded"))) await markVideoAssetForDeletion(workspaceId, renderId);
    return "finished";
  } catch (error) {
    if (error instanceof ReelError) await finish(workspaceId, renderId, "failed", error.category);
    else if (error instanceof AiProviderError && !error.retryable) await finish(workspaceId, renderId, "failed", error.stage);
    else {
      logger.error("reel_attempt_failed", error, { renderId });
      throw error;
    }
    return "finished";
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** For a run that will not come back. */
export async function abandonReel(renderId: string, workspaceId: string, status: "failed" | "canceled"): Promise<void> {
  await finish(workspaceId, renderId, status, status === "failed" ? "worker_failed" : null);
}
