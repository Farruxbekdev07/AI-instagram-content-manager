"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { AiBudgetError } from "@/server/ai/spending";
import { cancelGeneration, JobError } from "@/server/jobs/service";
import { logger } from "@/server/logger";
import { startVideoGeneration, VideoRequestError } from "@/server/video-generation";
import { MAX_INPUT_IMAGE_BYTES } from "@/server/video-inputs";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const requestSchema = z.object({
  requestKey: z.string().uuid(),
  prompt: z.string().trim().min(3, "Describe the video.").max(1500),
  durationSeconds: z.coerce.number().int().min(1).max(99),
  aspectRatio: z.string().max(10),
  resolution: z.string().max(10),
});

export async function generateVideoAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = requestSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Describe the video and choose the settings." };
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  try {
    const file = formData.get("image");
    let image: Uint8Array | undefined;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_INPUT_IMAGE_BYTES) return { status: "error", message: "Use a PNG, JPEG or WebP image of up to 2 MB." };
      image = new Uint8Array(await file.arrayBuffer());
    }
    const result = await startVideoGeneration({ ...parsed.data, workspaceId: workspace.id, correlationId, image });
    revalidatePath("/videos/generate");
    if (result.repeated) return { status: "success", message: "This request was already submitted." };
    if (!result.dispatched) return { status: "success", message: "Your request is saved but has not been sent for generation yet. If it does not start within a few minutes, cancel it below and try again." };
    return { status: "success", message: "Video generation started. It usually takes a few minutes." };
  } catch (error) {
    if (error instanceof VideoRequestError || error instanceof JobError) return { status: "error", message: error.message };
    if (error instanceof AiBudgetError) return { status: "error", message: error.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "Video generation is temporarily unavailable. You were not charged." };
    logger.error("video_generation_request_failed", error, { correlationId, workspaceId: workspace.id });
    return { status: "error", message: `Video generation could not start. Reference: ${correlationId}.` };
  }
}

export async function cancelVideoAction(jobId: string): Promise<{ ok: boolean }> {
  const id = z.string().uuid().safeParse(jobId);
  if (!id.success) return { ok: false };
  const { workspace } = await resolveWorkspaceContext();
  // Scoped by workspace: another workspace's job is simply not found.
  const job = await cancelGeneration(workspace.id, id.data);
  revalidatePath("/videos/generate");
  return { ok: job !== null };
}
