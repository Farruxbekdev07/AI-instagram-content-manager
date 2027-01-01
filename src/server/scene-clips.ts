import "server-only";
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { isClip, type SceneMedia } from "@/features/stories/media-types";
import { clipSeconds, composeScenePrompt } from "@/features/stories/story-format";
import { isPromptTooLong } from "./ai/providers/fal";
import { getDb } from "./db/client";
import { generationJobs, storyEpisodes, storyMedia, storySeries, type StoryCharacter, type StoryScene } from "./db/schema";
import { cancelGeneration, JobError, type JobDeps, type JobKind } from "./jobs/service";
import { ACTIVE } from "./jobs/store";
import { findUploadedMedia } from "./story-media";
import { failureMessage, startVideoGeneration, VideoRequestError, videoGenerationStatus, visibleStatus } from "./video-generation";

const ASPECT_RATIO = "9:16";
const RESOLUTION = "720p";

const episodeIdOf = sql<string>`${generationJobs.input}->'scene'->>'episodeId'`;
const sceneIdOf = sql<string>`${generationJobs.input}->'scene'->>'sceneId'`;

/** What a scene clip can be here, or null when clips cannot be generated. */
export function sceneClipSettings(): { durations: number[]; resolution: string; acceptsImage: boolean } | null {
  const status = videoGenerationStatus();
  if (!status.ready || !status.aspectRatios.includes(ASPECT_RATIO)) return null;
  return { durations: status.durations, resolution: status.resolutions.includes(RESOLUTION) ? RESOLUTION : status.resolutions[0], acceptsImage: status.acceptsImage };
}

export type IdentifiedScene = { workspaceId: string; episodeId: string; sceneId: string; scene: StoryScene; series: { visualStyle: string; characters: StoryCharacter[] } };

/**
 * Finds the scene as last saved and makes sure it has an ID the finished file can
 * return to. `fileId` is what the user sees in the slot to be filled, so nobody
 * pays for something else than they asked for. `workspaceId` comes from the session.
 */
export async function identifyScene({ workspaceId, episodeId, index, sceneId: knownId, slot, fileId }: { workspaceId: string; episodeId: string; index: number; sceneId?: string; slot: "visualId" | "audioId"; fileId?: string }): Promise<IdentifiedScene> {
  return getDb().transaction(async (tx) => {
    const [found] = await tx.select({ scenes: storyEpisodes.scenes, visualStyle: storySeries.visualStyle, characters: storySeries.characters })
      .from(storyEpisodes)
      .innerJoin(storySeries, and(eq(storySeries.id, storyEpisodes.seriesId), eq(storySeries.workspaceId, storyEpisodes.workspaceId)))
      .where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.id, episodeId)))
      .for("update", { of: storyEpisodes });
    if (!found) throw new VideoRequestError("That episode is not available in this workspace.");
    const scene = found.scenes[index];
    if (!scene || (knownId && scene.id !== knownId) || scene[slot] !== fileId) throw new VideoRequestError("This episode changed in another window. Reload the page and try again.");
    const sceneId = scene.id ?? randomUUID();
    if (!scene.id) {
      await tx.update(storyEpisodes).set({ scenes: found.scenes.map((item, position) => (position === index ? { ...item, id: sceneId } : item)) })
        .where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.id, episodeId)));
    }
    return { workspaceId, episodeId, sceneId, scene, series: { visualStyle: found.visualStyle, characters: found.characters } };
  });
}

/** The number of a scene's next job of this kind. Counted rather than random: simultaneous clicks ask for the same one and pay once. */
export async function nextSceneJob(workspaceId: string, sceneId: string, kind: JobKind): Promise<{ number: number; active: boolean }> {
  const earlier = await getDb().select({ status: generationJobs.status, total: count() }).from(generationJobs)
    .where(and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.kind, kind), eq(sceneIdOf, sceneId))).groupBy(generationJobs.status);
  return { number: earlier.reduce((sum, { total }) => sum + total, 0) + 1, active: earlier.some(({ status }) => ACTIVE.includes(status)) };
}

/** Generates a clip for one scene from the saved storyboard. */
export async function startSceneClip({ workspaceId, episodeId, sceneId, scene, series }: IdentifiedScene, correlationId: string, deps: JobDeps = {}): Promise<void> {
  const settings = sceneClipSettings();
  if (!settings) throw new JobError("unavailable");
  const [source] = scene.visualId ? await findUploadedMedia(workspaceId, [scene.visualId]) : [];
  if (scene.visualId && !source) throw new VideoRequestError("The picture of this scene is no longer available. Attach it again.");
  if (source && isClip(source.contentType)) throw new VideoRequestError("This scene already has a clip. Remove it and save first.");
  if (source && !settings.acceptsImage) throw new VideoRequestError("Pictures cannot be animated on this server yet.");
  const prompt = composeScenePrompt(series, scene);
  if (isPromptTooLong(prompt)) throw new VideoRequestError("The video prompt of this scene is too long. Shorten the visual description or choose fewer characters.");

  const { number, active } = await nextSceneJob(workspaceId, sceneId, "video_generation");
  if (active) throw new VideoRequestError("A clip for this scene is already being generated.");
  await startVideoGeneration({
    workspaceId,
    correlationId,
    requestKey: `scene:${sceneId}:${number}`,
    prompt,
    durationSeconds: clipSeconds(settings.durations, scene.durationSeconds),
    aspectRatio: ASPECT_RATIO,
    resolution: settings.resolution,
    ...(source ? { storedImageKey: source.storageKey } : {}),
    scene: { episodeId, sceneId, ...(source ? { sourceId: source.id } : {}) },
  }, deps);
}

/** `media` is the finished file while it exists, `sourceId` the picture it was made from; `attached` says whether the saved scene uses it. */
export type SceneClipView = { id: string; sceneId: string; sourceId: string | null; status: string; message: string | null; media: SceneMedia | null; attached: boolean };

/** The latest clip of every scene. */
export async function listSceneClips(workspaceId: string, episodeId: string): Promise<SceneClipView[]> {
  const jobs = await listSceneJobs(workspaceId, episodeId, { kind: "video_generation", slot: "visualId", messageOf: failureMessage });
  return jobs.map(({ voice: _voice, ...clip }) => clip);
}

type SceneJobs = { kind: JobKind; slot: "visualId" | "audioId"; messageOf: (status: string, category: string | null) => string | null };
/** The latest job of this kind of every scene, newest first. */
export async function listSceneJobs(workspaceId: string, episodeId: string, { kind, slot, messageOf }: SceneJobs): Promise<(SceneClipView & { voice: string | null })[]> {
  const rows = await getDb()
    .selectDistinctOn([sceneIdOf], {
      id: generationJobs.id, sceneId: sceneIdOf, sourceId: sql<string | null>`${generationJobs.input}->'scene'->>'sourceId'`, voice: sql<string | null>`${generationJobs.input}->>'voice'`, createdAt: generationJobs.createdAt, status: generationJobs.status, errorCategory: generationJobs.errorCategory,
      cancelRequestedAt: generationJobs.cancelRequestedAt, triggerRunId: generationJobs.triggerRunId,
      mediaId: storyMedia.id, mediaKind: storyMedia.kind, contentType: storyMedia.contentType, scenes: storyEpisodes.scenes,
    })
    .from(generationJobs)
    .innerJoin(storyEpisodes, and(eq(storyEpisodes.workspaceId, generationJobs.workspaceId), eq(storyEpisodes.id, episodeId)))
    .leftJoin(storyMedia, and(eq(storyMedia.id, generationJobs.id), eq(storyMedia.workspaceId, generationJobs.workspaceId), eq(storyMedia.status, "uploaded")))
    .where(and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.kind, kind), eq(episodeIdOf, episodeId)))
    .orderBy(sceneIdOf, desc(generationJobs.createdAt));
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((row) => ({
    id: row.id,
    sceneId: row.sceneId,
    sourceId: row.sourceId,
    voice: row.voice,
    status: visibleStatus(row),
    message: messageOf(row.status, row.errorCategory),
    media: row.status === "succeeded" && row.mediaId ? { id: row.mediaId, kind: row.mediaKind!, contentType: row.contentType! } : null,
    attached: row.scenes.some((scene) => scene.id === row.sceneId && scene[slot] === row.id),
  }));
}

/** Before a series is deleted: stops clips and voice-overs that are still being generated for it. */
export async function cancelSeriesClips(workspaceId: string, seriesId: string, deps: Pick<JobDeps, "queue"> = {}): Promise<void> {
  const jobs = await getDb().select({ id: generationJobs.id }).from(generationJobs)
    .innerJoin(storyEpisodes, and(eq(storyEpisodes.workspaceId, generationJobs.workspaceId), eq(storyEpisodes.seriesId, seriesId), sql`${storyEpisodes.id}::text = ${episodeIdOf}`))
    .where(and(eq(generationJobs.workspaceId, workspaceId), inArray(generationJobs.status, ACTIVE)));
  for (const { id } of jobs) await cancelGeneration(workspaceId, id, deps);
}
