"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrorsFromZod, type FormActionState } from "@/features/forms/action-state";
import { logger } from "@/server/logger";
import { startVideoEdit, VideoEditError } from "@/server/video-edit";
import { saveVideoPost } from "@/server/video-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { videoPostSchema } from "./post-content";
import { trimSchema } from "./trim";

export async function saveVideoPostAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const assetId = z.string().uuid().safeParse(formData.get("assetId"));
  if (!assetId.success) return { status: "error", message: "Video not found." };
  const parsed = videoPostSchema.safeParse({ title: formData.get("title"), caption: formData.get("caption"), hashtags: formData.get("hashtags") });
  if (!parsed.success) {
    const fieldErrors = fieldErrorsFromZod(parsed.error);
    return { status: "error", message: Object.values(fieldErrors).flat()[0] ?? "Review the fields.", fieldErrors };
  }
  const { workspace } = await resolveWorkspaceContext();
  try {
    if (!(await saveVideoPost(workspace.id, assetId.data, parsed.data))) return { status: "error", message: "Video not found." };
  } catch (error) {
    logger.error("video_post_save_failed", error, { workspaceId: workspace.id, assetId: assetId.data });
    return { status: "error", message: "We couldn't save these details. Try again." };
  }
  revalidatePath("/videos", "layout");
  return { status: "success", message: "Saved." };
}

export async function trimVideoAction(input: { assetId: string; start: number; end: number }): Promise<FormActionState> {
  const assetId = z.string().uuid().safeParse(input?.assetId);
  if (!assetId.success) return { status: "error", message: "Video not found." };
  const trim = trimSchema.safeParse(input);
  if (!trim.success) return { status: "error", message: trim.error.issues.find((issue) => issue.code === "custom")?.message ?? "Enter the start and end in seconds." };
  const { workspace } = await resolveWorkspaceContext();
  try {
    await startVideoEdit({ workspaceId: workspace.id, assetId: assetId.data, trim: trim.data });
  } catch (error) {
    if (error instanceof VideoEditError) return { status: "error", message: error.message };
    logger.error("video_edit_request_failed", error, { workspaceId: workspace.id, assetId: assetId.data });
    return { status: "error", message: "The video could not be started. Try again." };
  }
  revalidatePath("/videos");
  return { status: "success" };
}
