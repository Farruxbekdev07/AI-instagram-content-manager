"use server";

import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { consumeRateLimit } from "@/server/rate-limit";
import { cancelReel, ReelRequestError, reelsReady, startReel } from "@/server/reels/service";
import { completeStoryMedia, prepareStoryMedia } from "@/server/story-media";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { MEDIA_TYPES, mediaTypeOf, MUSIC_LEVELS, type MusicLevel, type ReelMusic, type SceneMedia } from "./media-types";

const uuid = z.string().uuid();
const NOT_READY = "Reel assembly is not ready on this server yet.";
type Failure = { error: string };

const prepareSchema = z.object({ episodeId: uuid, contentType: z.string().max(100), sizeBytes: z.number().int().positive() });

/** Step one of an upload: the browser then sends the file straight to private storage. */
export async function prepareMediaAction(input: z.input<typeof prepareSchema>): Promise<{ mediaId: string; uploadUrl: string } | Failure> {
  const parsed = prepareSchema.safeParse(input);
  const type = parsed.success ? mediaTypeOf(parsed.data.contentType) : null;
  if (!parsed.success || !type) return { error: "This file type is not supported." };
  if (parsed.data.sizeBytes > MEDIA_TYPES[type].maxBytes) return { error: `This file is larger than ${MEDIA_TYPES[type].maxBytes / 1024 / 1024} MB.` };
  const { workspace } = await resolveWorkspaceContext();
  if (!reelsReady()) return { error: NOT_READY };
  try {
    if (!(await consumeRateLimit("storyUploads", workspace.id))) return { error: "Too many uploads. Wait a few minutes and try again." };
    const prepared = await prepareStoryMedia({ workspaceId: workspace.id, episodeId: parsed.data.episodeId, type, sizeBytes: parsed.data.sizeBytes });
    if (prepared === "not_found") return { error: "That episode is not available in this workspace." };
    if (prepared === "full") return { error: "Your workspace has no space left for scene files. Delete series you no longer need." };
    return prepared;
  } catch (error) {
    if (!isMissingTable(error)) logger.error("story_media_prepare_failed", error, { workspaceId: workspace.id });
    return { error: isMissingTable(error) ? NOT_READY : "The upload could not start. Try again." };
  }
}

export async function completeMediaAction(mediaId: string): Promise<SceneMedia | Failure> {
  const id = uuid.safeParse(mediaId);
  const { workspace } = await resolveWorkspaceContext();
  try {
    const media = id.success ? await completeStoryMedia(workspace.id, id.data) : null;
    return media ?? { error: "The file does not match its type or did not arrive completely. Try another file." };
  } catch (error) {
    logger.error("story_media_complete_failed", error, { workspaceId: workspace.id });
    return { error: "The uploaded file could not be checked. Try again." };
  }
}

const reelSchema = z.object({
  episodeId: uuid,
  subtitles: z.boolean(),
  music: z.object({ mediaId: uuid, level: z.enum(Object.keys(MUSIC_LEVELS) as [MusicLevel, ...MusicLevel[]]) }).optional(),
});

export async function startReelAction(input: { episodeId: string; subtitles: boolean; music?: ReelMusic }): Promise<FormActionState> {
  const parsed = reelSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "That episode is not available in this workspace." };
  const { workspace } = await resolveWorkspaceContext();
  try {
    await startReel({ ...parsed.data, workspaceId: workspace.id });
    return { status: "success", message: "Making your Reel. It usually takes a few minutes, and you can leave this page." };
  } catch (error) {
    if (error instanceof ReelRequestError) return { status: "error", message: error.message };
    if (isMissingTable(error)) return { status: "error", message: NOT_READY };
    logger.error("reel_request_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: "The Reel could not be started. Try again." };
  }
}

export async function cancelReelAction(renderId: string): Promise<{ ok: boolean }> {
  const id = uuid.safeParse(renderId);
  if (!id.success) return { ok: false };
  const { workspace } = await resolveWorkspaceContext();
  return { ok: await cancelReel(workspace.id, id.data) };
}
