import "server-only";
import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { MEDIA_TYPES, type MediaType, type SceneMedia } from "@/features/stories/media-types";
import { storageLimit } from "./billing/credits";
import { getDb } from "./db/client";
import { storyEpisodes, storyMedia, type StoryScene } from "./db/schema";
import { outputFailure, putGeneratedVideo } from "./generated-video";
import { logger } from "./logger";
import { getEpisode } from "./story-repository";
import { matchesVideoSignature } from "./video-format";
import { imageType } from "./video-inputs";
import { createPresignedObjectUrl, getObjectStorageConfig } from "./video-storage";

/** While billing is off; otherwise the plan decides. */
const STORY_MEDIA_LIMIT_BYTES = 1024 ** 3;
const mediaLimit = (workspaceId: string) => storageLimit(workspaceId, "sceneFiles", STORY_MEDIA_LIMIT_BYTES);
const SIGNATURE_BYTES = 12;

const inWorkspace = (workspaceId: string, mediaId: string) => and(eq(storyMedia.workspaceId, workspaceId), eq(storyMedia.id, mediaId));

/** Whether the file's first bytes are what its declared type promises. */
export function matchesMediaSignature(bytes: Uint8Array, type: MediaType): boolean {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  switch (type) {
    case "image/jpeg": case "image/png": case "image/webp": return imageType(bytes)?.contentType === type;
    case "video/mp4": case "video/quicktime": case "video/webm": return matchesVideoSignature(bytes, type);
    case "audio/mpeg": return text(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "audio/mp4": return text(4, 8) === "ftyp";
    case "audio/wav": return text(0, 4) === "RIFF" && text(8, 12) === "WAVE";
    case "audio/ogg": return text(0, 4) === "OggS";
  }
}

/** Reserves space and signs an upload the browser sends straight to storage. */
export async function prepareStoryMedia({ workspaceId, episodeId, type, sizeBytes }: { workspaceId: string; episodeId: string; type: MediaType; sizeBytes: number }): Promise<{ mediaId: string; uploadUrl: string } | "not_found" | "full"> {
  if (!(await getEpisode(workspaceId, episodeId))) return "not_found";
  const { kind, extension } = MEDIA_TYPES[type];
  const id = randomUUID();
  const storageKey = `workspaces/${workspaceId}/story-media/${id}.${extension}`;
  // Signed first, so a storage problem leaves no row behind.
  const uploadUrl = createPresignedObjectUrl(getObjectStorageConfig(), { key: storageKey, method: "PUT", contentType: type, contentLength: sizeBytes, ifNoneMatch: true, expiresSeconds: 300 });
  const limit = await mediaLimit(workspaceId);
  const reserve = () => getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`story-media:${workspaceId}`}, 0))`);
    const [stored] = await tx.select({ bytes: sql<string>`coalesce(sum(${storyMedia.sizeBytes}), 0)` }).from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId));
    if (Number(stored.bytes) + sizeBytes > limit) return false;
    await tx.insert(storyMedia).values({ id, workspaceId, episodeId, kind, storageKey, contentType: type, sizeBytes });
    return true;
  });
  if (await reserve()) return { mediaId: id, uploadUrl };
  // Replaced files may be holding space.
  const { deleted } = await cleanupStoryMedia({ workspaceId });
  return deleted && (await reserve()) ? { mediaId: id, uploadUrl } : "full";
}

/** Checks what really arrived in storage before a scene may use it. */
export async function completeStoryMedia(workspaceId: string, mediaId: string): Promise<SceneMedia | null> {
  const [media] = await getDb().select().from(storyMedia).where(and(inWorkspace(workspaceId, mediaId), eq(storyMedia.status, "pending"))).limit(1);
  if (!media) return null;
  const url = createPresignedObjectUrl(getObjectStorageConfig(), { key: media.storageKey, method: "GET", expiresSeconds: 60 });
  const response = await fetch(url, { headers: { Range: `bytes=0-${SIGNATURE_BYTES - 1}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const size = Number(response.headers.get("content-range")?.split("/")[1]);
  if (response.status !== 206 || size !== media.sizeBytes) {
    await response.body?.cancel().catch(() => undefined);
    logger.warn("story_media_rejected", { mediaId, httpStatus: response.status });
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!matchesMediaSignature(bytes, media.contentType as MediaType)) return null;
  const [stored] = await getDb().update(storyMedia).set({ status: "uploaded" }).where(and(inWorkspace(workspaceId, mediaId), eq(storyMedia.status, "pending"))).returning();
  return stored ? { id: stored.id, kind: stored.kind, contentType: stored.contentType } : null;
}

export async function isStoryMediaFull(workspaceId: string): Promise<boolean> {
  const [stored] = await getDb().select({ bytes: sql<string>`coalesce(sum(${storyMedia.sizeBytes}), 0)` }).from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId));
  return Number(stored.bytes) >= (await mediaLimit(workspaceId));
}

const episodeOf = (workspaceId: string, episodeId: string) => and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.id, episodeId));
export const sceneFileKey = (workspaceId: string, jobId: string, type: MediaType) => `workspaces/${workspaceId}/story-media/${jobId}.${MEDIA_TYPES[type].extension}`;

/**
 * The row of a generated file, made before the object so that cleanup finds both.
 * It has the job's ID, so repeating this makes one. Undefined: the episode is gone.
 */
export async function reserveSceneFile({ workspaceId, jobId, episodeId, type, sizeBytes }: { workspaceId: string; jobId: string; episodeId: string; type: MediaType; sizeBytes: number }) {
  return getDb().transaction(async (tx) => {
    // Locked, so the episode cannot be deleted before the row that refers to it exists.
    const [found] = await tx.select({ id: storyEpisodes.id }).from(storyEpisodes).where(episodeOf(workspaceId, episodeId)).for("share");
    if (found) await tx.insert(storyMedia).values({ id: jobId, workspaceId, episodeId, kind: MEDIA_TYPES[type].kind, storageKey: sceneFileKey(workspaceId, jobId, type), contentType: type, sizeBytes }).onConflictDoNothing({ target: storyMedia.id });
    return (await tx.select({ status: storyMedia.status }).from(storyMedia).where(inWorkspace(workspaceId, jobId)))[0]?.status;
  });
}

/**
 * Marks a generated file as stored and gives it to its scene, in place of the
 * file it was made from or replaces (`sourceId`), unless the scene got another
 * one meanwhile. False if the file was discarded.
 */
export async function finishSceneFile({ workspaceId, jobId, episodeId, sceneId, sourceId, slot, sizeBytes }: { workspaceId: string; jobId: string; episodeId: string; sceneId: string; sourceId?: string; slot: "visualId" | "audioId"; sizeBytes: number }): Promise<boolean> {
  const episode = episodeOf(workspaceId, episodeId);
  return getDb().transaction(async (tx) => {
    const [current] = await tx.select({ scenes: storyEpisodes.scenes }).from(storyEpisodes).where(episode).for("update");
    const [stored] = await tx.update(storyMedia).set({ status: "uploaded", sizeBytes }).where(and(inWorkspace(workspaceId, jobId), eq(storyMedia.status, "pending"))).returning({ id: storyMedia.id });
    // A repeat after the first one was committed has nothing left to do.
    if (!stored) return (await tx.select({ status: storyMedia.status }).from(storyMedia).where(inWorkspace(workspaceId, jobId)))[0]?.status === "uploaded";
    const waiting = (scene: StoryScene) => scene.id === sceneId && scene[slot] === sourceId;
    if (!current?.scenes.some(waiting)) return true;
    await tx.update(storyEpisodes).set({ scenes: current.scenes.map((scene) => (waiting(scene) ? { ...scene, [slot]: jobId } : scene)) }).where(episode);
    // Starts the two days in which the user can go back to the earlier file.
    if (sourceId) await tx.update(storyMedia).set({ updatedAt: new Date() }).where(inWorkspace(workspaceId, sourceId));
    return true;
  });
}

/** Keeps a generated clip as a file of its episode and gives it to its scene. Safe to repeat after a crash. */
export async function storeSceneClip({ workspaceId, jobId, episodeId, sceneId, sourceId, bytes, correlationId }: { workspaceId: string; jobId: string; episodeId: string; sceneId: string; sourceId?: string; bytes: Uint8Array; correlationId: string }): Promise<{ mediaId: string }> {
  const sizeBytes = bytes.byteLength;
  const status = await reserveSceneFile({ workspaceId, jobId, episodeId, type: "video/mp4", sizeBytes });
  if (status === "uploaded") return { mediaId: jobId };
  if (status !== "pending") throw outputFailure(correlationId, "output_discarded");
  await putGeneratedVideo(sceneFileKey(workspaceId, jobId, "video/mp4"), bytes, correlationId);
  if (!(await finishSceneFile({ workspaceId, jobId, episodeId, sceneId, sourceId, slot: "visualId", sizeBytes }))) throw outputFailure(correlationId, "output_discarded");
  return { mediaId: jobId };
}

export async function listEpisodeMedia(workspaceId: string, episodeId: string): Promise<SceneMedia[]> {
  return getDb().select({ id: storyMedia.id, kind: storyMedia.kind, contentType: storyMedia.contentType }).from(storyMedia)
    .where(and(eq(storyMedia.workspaceId, workspaceId), eq(storyMedia.episodeId, episodeId), eq(storyMedia.status, "uploaded")));
}

/** Every file the scenes point at is uploaded, of the right kind and part of this episode. */
export async function ownsSceneMedia(workspaceId: string, episodeId: string, scenes: Pick<StoryScene, "visualId" | "audioId">[]): Promise<boolean> {
  if (!scenes.some((scene) => scene.visualId || scene.audioId)) return true;
  const kinds = new Map((await listEpisodeMedia(workspaceId, episodeId)).map((media) => [media.id, media.kind]));
  return scenes.every((scene) => (!scene.visualId || kinds.get(scene.visualId) === "visual") && (!scene.audioId || kinds.get(scene.audioId) === "audio"));
}

export async function findUploadedMedia(workspaceId: string, mediaIds: string[]) {
  return mediaIds.length ? getDb().select().from(storyMedia).where(and(eq(storyMedia.workspaceId, workspaceId), inArray(storyMedia.id, mediaIds), eq(storyMedia.status, "uploaded"))) : [];
}

export async function countStoryMedia(workspaceId: string) {
  const [row] = await getDb().select({ total: count() }).from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId));
  return row.total;
}

/**
 * Removes files nobody can reach: abandoned uploads, files of deleted episodes
 * and, after two days, files no scene uses (an open editor may still attach
 * one), except the music of the episode's latest Reel. `everything` is for account deletion.
 */
export async function cleanupStoryMedia({ workspaceId, everything = false, limit = 100 }: { workspaceId?: string; everything?: boolean; limit?: number } = {}) {
  const storage = getObjectStorageConfig();
  const unused = sql`(
    ${storyMedia.createdAt} < now() - interval '1 hour' and (
      ${storyMedia.status} in ('pending', 'removing') or ${storyMedia.episodeId} is null or (
        ${storyMedia.updatedAt} < now() - interval '2 days'
        and not exists (select 1 from story_episodes e where e.id = ${storyMedia.episodeId} and (
          e.scenes @> jsonb_build_array(jsonb_build_object('visualId', ${storyMedia.id}::text)) or e.scenes @> jsonb_build_array(jsonb_build_object('audioId', ${storyMedia.id}::text))))
        and not exists (select 1 from reel_renders r where r.episode_id = ${storyMedia.episodeId} and (r.status in ('queued', 'running') or (
          r.input->'music'->>'mediaId' = ${storyMedia.id}::text
          and not exists (select 1 from reel_renders later where later.episode_id = r.episode_id and later.created_at > r.created_at))))
      )
    ))`;
  const condition = and(workspaceId ? eq(storyMedia.workspaceId, workspaceId) : undefined, everything && workspaceId ? undefined : unused);
  const candidates = getDb().select({ id: storyMedia.id }).from(storyMedia).where(condition).limit(limit);
  // Marked first: from here on no scene can attach it.
  const marked = await getDb().update(storyMedia).set({ status: "removing" }).where(and(condition, inArray(storyMedia.id, candidates))).returning({ id: storyMedia.id, storageKey: storyMedia.storageKey });
  const summary = { deleted: 0, failed: 0 };
  for (const media of marked) {
    try {
      const response = await fetch(createPresignedObjectUrl(storage, { key: media.storageKey, method: "DELETE", expiresSeconds: 60 }), { method: "DELETE", cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok && response.status !== 404) throw Object.assign(new Error("Storage refused the delete."), { status: response.status });
      await getDb().delete(storyMedia).where(eq(storyMedia.id, media.id));
      summary.deleted += 1;
    } catch (error) {
      summary.failed += 1;
      logger.error("story_media_delete_failed", error, { mediaId: media.id });
    }
  }
  return summary;
}
