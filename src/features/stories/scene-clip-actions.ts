"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { identifyScene, startSceneClip } from "@/server/scene-clips";
import { videoRequestFailure } from "@/server/video-generation";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const requestSchema = z.object({ episodeId: z.uuid(), index: z.number().int().min(0).max(100), sceneId: z.uuid().optional(), visualId: z.uuid().optional() });

/** Also returns the scene's ID, which it may have only just received, even if the clip could not start. */
export async function generateSceneClipAction(input: z.input<typeof requestSchema>): Promise<{ sceneId?: string; error?: string }> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { error: "That scene is not available in this workspace." };
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  let sceneId: string | undefined;
  try {
    const scene = await identifyScene({ ...parsed.data, workspaceId: workspace.id });
    sceneId = scene.sceneId;
    await startSceneClip(scene, correlationId);
    return { sceneId };
  } catch (error) {
    return { sceneId, error: videoRequestFailure(error, { correlationId, workspaceId: workspace.id }) };
  }
}
