import "server-only";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { MAX_TITLE_LENGTH, readVideoPost } from "@/features/videos/post-content";
import { trimSchema, type Trim } from "@/features/videos/trim";
import { AiProviderError } from "./ai/core/errors";
import { getDb } from "./db/client";
import { videoAssets } from "./db/schema";
import { MAX_GENERATED_VIDEO_BYTES, putGeneratedVideo } from "./generated-video";
import { videoEditQueue, type VideoEditQueue } from "./jobs/queue";
import { logger } from "./logger";
import { madeWithAi } from "./publishing/service";
import { consumeRateLimit } from "./rate-limit";
import { ReelError } from "./reels/format";
import { download } from "./reels/service";
import { trimVideo } from "./reels/trim";
import { findVideoAsset, isAwaitingRemoval, isCompletedVideo, videoStorageLimit } from "./video-repository";
import { getVideoUploadStatus } from "./video-upload-status";

/** After this an edit without a result is given up, so it cannot block the next one. */
const DEADLINE_MS = 60 * 60_000;
const owned = (workspaceId: string, id: string) => and(eq(videoAssets.id, id), eq(videoAssets.workspaceId, workspaceId));
const inProgress = (workspaceId: string) => and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.status, "processing"));
/** What a `processing` video is made from. Its own row is the job. */
const editSchema = z.object({ edit: z.object({ from: z.uuid(), trim: trimSchema }) });

export class VideoEditError extends Error {}

export const videoEditReady = (queue: Pick<VideoEditQueue, "isConfigured"> = videoEditQueue) => queue.isConfigured() && getVideoUploadStatus().ready;

/** The row stays, so the user sees why, but it holds no file and almost no space. */
async function fail(workspaceId: string, id: string, category: string) {
  const [row] = await getDb().update(videoAssets).set({ status: "failed", processingError: category, sizeBytes: 1 }).where(and(owned(workspaceId, id), eq(videoAssets.status, "processing"))).returning({ id: videoAssets.id });
  if (row) logger.info("video_edit_failed", { assetId: id, errorCategory: category });
}

async function giveUpExpired(workspaceId: string) {
  await getDb().update(videoAssets).set({ status: "failed", processingError: "timed_out", sizeBytes: 1 }).where(and(inProgress(workspaceId), lt(videoAssets.createdAt, new Date(Date.now() - DEADLINE_MS))));
}

/** Makes a trimmed copy; the original is never changed. */
export async function startVideoEdit({ workspaceId, assetId, trim }: { workspaceId: string; assetId: string; trim: Trim }, queue: VideoEditQueue = videoEditQueue): Promise<string> {
  if (!videoEditReady(queue)) throw new VideoEditError("Trimming is not set up on this server yet.");
  const [source] = await findVideoAsset(workspaceId, assetId);
  if (!source || !isCompletedVideo(source)) throw new VideoEditError("Video not found.");
  if (!(await consumeRateLimit("videoEdits", workspaceId))) throw new VideoEditError("Too many edits. Wait a few minutes and try again.");
  await giveUpExpired(workspaceId);

  const id = randomUUID();
  const limit = await videoStorageLimit(workspaceId);
  const { title, ...post } = readVideoPost(source.metadata);
  const reserved = await getDb().transaction(async (tx) => {
    // The same lock as uploads, so together they cannot exceed the quota.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${workspaceId}))`);
    const [stored] = await tx.select({ bytes: sql<string>`coalesce(sum(${videoAssets.sizeBytes}), 0)`, active: sql<string>`count(*) filter (where ${videoAssets.status} = 'processing')` }).from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId));
    if (Number(stored.active)) return "busy" as const;
    if (Number(stored.bytes) + source.sizeBytes > limit) return "full" as const;
    await tx.insert(videoAssets).values({
      id, workspaceId, storageKey: `workspaces/${workspaceId}/videos/${id}.mp4`, originalFileName: `${source.originalFileName.replace(/\.\w{1,5}$/, "").slice(0, 160)}-trimmed.mp4`,
      contentType: "video/mp4", sizeBytes: Math.min(source.sizeBytes, MAX_GENERATED_VIDEO_BYTES), status: "processing",
      metadata: { source: "edit", madeWithAi: madeWithAi(source), edit: { from: assetId, trim }, post: { ...post, title: title && `${title.slice(0, MAX_TITLE_LENGTH - 10)} (trimmed)` } },
    });
    return "reserved" as const;
  });
  if (reserved === "busy") throw new VideoEditError("Another video is being made. Wait for it to finish or cancel it.");
  if (reserved === "full") throw new VideoEditError("Your video storage is full. Delete videos you no longer need.");
  try {
    await queue.dispatch({ id, workspaceId });
    logger.info("video_edit_dispatched", { assetId: id });
  } catch (error) {
    logger.error("video_edit_dispatch_failed", error, { assetId: id });
    await fail(workspaceId, id, "not_sent");
    throw new VideoEditError("The video could not be started. Try again in a few minutes.");
  }
  return id;
}

export type VideoEditView = { id: string; status: "processing" | "done" | "failed"; message: string | null };

function failureMessage(category: string | null): string {
  if (category === "empty_range") return "The video ends before the chosen start. Choose an earlier moment.";
  if (category === "unreadable" || category === "tool_rejected") return "This video file could not be read.";
  if (category === "media_missing") return "The original video was deleted.";
  if (category === "timed_out") return "Making the video took too long. Try again.";
  return "The video could not be made. Try again.";
}

export async function listVideoEdits(workspaceId: string, assetId: string, limit = 5): Promise<VideoEditView[]> {
  await giveUpExpired(workspaceId);
  const rows = await getDb().select().from(videoAssets)
    .where(and(eq(videoAssets.workspaceId, workspaceId), sql`${videoAssets.metadata}->'edit'->>'from' = ${assetId}`)).orderBy(desc(videoAssets.createdAt)).limit(limit);
  return rows.filter((row) => !isAwaitingRemoval(row)).map((row) => ({
    id: row.id, status: isCompletedVideo(row) ? "done" : row.status === "processing" ? "processing" : "failed", message: row.status === "failed" ? failureMessage(row.processingError) : null,
  }));
}

/** One run in the worker; repeating it is harmless. Throws only what another attempt may fix. */
export async function runVideoEdit(id: string, workspaceId: string): Promise<"finished" | "gone"> {
  const [row] = await findVideoAsset(workspaceId, id);
  const job = editSchema.safeParse(row?.metadata);
  if (row?.status !== "processing" || !job.success) return "gone";
  const { from, trim } = job.data.edit;
  const dir = await mkdtemp(path.join(tmpdir(), "edit-"));
  try {
    const [source] = await findVideoAsset(workspaceId, from);
    if (!source || !isCompletedVideo(source)) throw new ReelError("media_missing");
    await download(source, path.join(dir, "source"));
    const { file, seconds, width, height } = await trimVideo({ file: "source", contentType: source.contentType }, trim, dir);
    const bytes = await readFile(path.join(dir, file));
    if (bytes.byteLength > MAX_GENERATED_VIDEO_BYTES) throw new ReelError("output_too_large");
    // Deleted meanwhile, which is how an edit is canceled.
    if ((await findVideoAsset(workspaceId, id))[0]?.status !== "processing") return "gone";
    await putGeneratedVideo(row.storageKey, bytes, id);
    // If it was deleted during the upload, the marked row makes cleanup remove the file.
    const [done] = await getDb().update(videoAssets).set({ status: "uploaded", sizeBytes: bytes.byteLength, durationSeconds: Math.round(seconds), width, height })
      .where(and(owned(workspaceId, id), eq(videoAssets.status, "processing"))).returning({ id: videoAssets.id });
    if (!done) return "gone";
    logger.info("video_edit_finished", { assetId: id, seconds: Math.round(seconds), sizeBytes: bytes.byteLength });
    return "finished";
  } catch (error) {
    if (error instanceof ReelError) await fail(workspaceId, id, error.category);
    else if (error instanceof AiProviderError && !error.retryable) await fail(workspaceId, id, error.stage ?? "storage");
    else {
      logger.error("video_edit_attempt_failed", error, { assetId: id });
      throw error;
    }
    return "finished";
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** For a run that will not come back. */
export const abandonVideoEdit = (id: string, workspaceId: string) => fail(workspaceId, id, "worker_failed");
