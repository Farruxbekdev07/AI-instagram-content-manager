"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { VOICES, type Voice } from "./story-format";
import { identifyScene, startSceneClip } from "@/server/scene-clips";
import { startSceneVoice, voiceRequestFailure } from "@/server/scene-voices";
import { videoRequestFailure } from "@/server/video-generation";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const sceneSchema = z.object({ episodeId: z.uuid(), index: z.number().int().min(0).max(100), sceneId: z.uuid().optional() });
const clipSchema = sceneSchema.extend({ visualId: z.uuid().optional() });
const voiceSchema = sceneSchema.extend({ audioId: z.uuid().optional(), voice: z.enum(Object.keys(VOICES) as [Voice, ...Voice[]]) });
const UNAVAILABLE = "That scene is not available in this workspace.";

/** Also returns the scene's ID, which it may have only just received, even if the clip could not start. */
export async function generateSceneClipAction(input: z.input<typeof clipSchema>): Promise<{ sceneId?: string; error?: string }> {
  const parsed = clipSchema.safeParse(input);
  if (!parsed.success) return { error: UNAVAILABLE };
  const { workspace } = await resolveWorkspaceContext();
  const { visualId: fileId, ...request } = parsed.data;
  const correlationId = randomUUID();
  let sceneId: string | undefined;
  try {
    const scene = await identifyScene({ ...request, slot: "visualId", fileId, workspaceId: workspace.id });
    sceneId = scene.sceneId;
    await startSceneClip(scene, correlationId);
    return { sceneId };
  } catch (error) {
    return { sceneId, error: videoRequestFailure(error, { correlationId, workspaceId: workspace.id }) };
  }
}

/** Reads the scene's narration aloud; answers like `generateSceneClipAction`. */
export async function generateSceneVoiceAction(input: z.input<typeof voiceSchema>): Promise<{ sceneId?: string; error?: string }> {
  const parsed = voiceSchema.safeParse(input);
  if (!parsed.success) return { error: UNAVAILABLE };
  const { workspace } = await resolveWorkspaceContext();
  const { audioId: fileId, voice, ...request } = parsed.data;
  const correlationId = randomUUID();
  let sceneId: string | undefined;
  try {
    const scene = await identifyScene({ ...request, slot: "audioId", fileId, workspaceId: workspace.id });
    sceneId = scene.sceneId;
    await startSceneVoice(scene, voice, correlationId);
    return { sceneId };
  } catch (error) {
    return { sceneId, error: voiceRequestFailure(error, { correlationId, workspaceId: workspace.id }) };
  }
}
