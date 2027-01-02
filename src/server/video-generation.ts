import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { modelKey } from "./ai/model-registry";
import { AiBudgetError, hasUnitPrice } from "./ai/spending";
import { readVideoConfig } from "./ai/video-config";
import { getDb } from "./db/client";
import { isMissingTable } from "./db/errors";
import { generationJobs } from "./db/schema";
import { enqueueGeneration, JobError, type JobDeps } from "./jobs/service";
import { triggerQueue } from "./jobs/queue";
import { PlanLimitError } from "./billing/config";
import { logger } from "./logger";
import { isStoryMediaFull } from "./story-media";
import { consumeRateLimit } from "./rate-limit";
import { imageType, MAX_INPUT_IMAGE_BYTES, removeInputImage, storeInputImage } from "./video-inputs";
import { isVideoStorageFull } from "./video-repository";
import { getVideoUploadStatus } from "./video-upload-status";
import { falAdapter } from "./ai/providers/fal";

export type VideoGenerationStatus =
  | { ready: true; durations: number[]; resolutions: string[]; aspectRatios: string[]; acceptsImage: boolean }
  | { ready: false; missing: string[] };

/** Whether videos can be generated here, naming (never showing) what is not set. */
export function videoGenerationStatus(): VideoGenerationStatus {
  const read = readVideoConfig();
  const missing: string[] = [];
  if (!process.env.FAL_KEY?.trim()) missing.push("FAL_KEY");
  if ("invalid" in read) missing.push(...read.invalid);
  else {
    const models = [read.config.model, ...(read.config.imageModel ? [read.config.imageModel] : [])];
    try {
      if (!models.every((model) => hasUnitPrice(model, "videoSeconds"))) missing.push("AI_MODEL_PRICES (videoSecond for each video model)");
    } catch {
      missing.push("AI_MODEL_PRICES");
    }
  }
  if (!triggerQueue.isConfigured()) missing.push("TRIGGER_SECRET_KEY");
  if (!getVideoUploadStatus().ready) missing.push("private video storage");
  if (missing.length || "invalid" in read) return { ready: false, missing };
  const { durations, resolutions, aspectRatios, imageModel } = read.config;
  return { ready: true, durations, resolutions, aspectRatios, acceptsImage: Boolean(imageModel) };
}

export class VideoRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoRequestError";
  }
}

export type VideoRequest = {
  workspaceId: string;
  requestKey: string;
  correlationId: string;
  prompt: string;
  durationSeconds: number;
  aspectRatio: string;
  resolution: string;
  image?: Uint8Array;
  /** A picture already in private storage, never taken from the client. It is kept afterwards. */
  storedImageKey?: string;
  /** Set when the clip belongs to a storyboard scene instead of the library. */
  scene?: { episodeId: string; sceneId: string; /** The scene's picture the clip starts from. */ sourceId?: string };
};

const jobByKey = (workspaceId: string, key: string) =>
  getDb().select({ id: generationJobs.id }).from(generationJobs).where(and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.idempotencyKey, key))).limit(1);

/**
 * `workspaceId` comes from the session. Repeating `requestKey` never starts a second video.
 * `dispatched: false` means the job is saved but the runner did not take it.
 */
export async function startVideoGeneration(request: VideoRequest, deps: JobDeps = {}): Promise<{ jobId: string; repeated: true } | { jobId: string; repeated: false; dispatched: boolean }> {
  const { workspaceId, requestKey, correlationId, image, storedImageKey, ...settings } = request;
  const status = videoGenerationStatus();
  if (!status.ready) throw new JobError("unavailable");
  const idempotencyKey = `video:${requestKey}`;
  const [existing] = await jobByKey(workspaceId, idempotencyKey);
  if (existing) return { jobId: existing.id, repeated: true };

  const type = image ? imageType(image) : null;
  if (image && (!type || image.byteLength > MAX_INPUT_IMAGE_BYTES)) throw new VideoRequestError("Use a PNG, JPEG or WebP image of up to 2 MB.");
  if ((image || storedImageKey) && !status.acceptsImage) throw new VideoRequestError("The configured video model does not take an image.");
  // Checked before anything is uploaded or reserved.
  const settingsCheck = falAdapter.operations!.inputSchema.safeParse(settings);
  if (!settingsCheck.success) throw new VideoRequestError(settingsCheck.error.issues[0]?.message ?? "Check the video settings.");
  if (!(await consumeRateLimit("videoGenerations", workspaceId))) throw new VideoRequestError("Too many video requests. Wait a few minutes and try again.");
  if (settings.scene && (await isStoryMediaFull(workspaceId))) throw new VideoRequestError("Your workspace has no space left for scene files. Delete series you no longer need.");
  if (!settings.scene && (await isVideoStorageFull(workspaceId))) throw new VideoRequestError("Your video storage is full. Delete videos you no longer need.");

  const imageKey = image && type ? await storeInputImage(workspaceId, requestKey, image, type) : storedImageKey;
  const read = readVideoConfig();
  try {
    const job = await enqueueGeneration({
      workspaceId,
      kind: "video_generation",
      input: { ...settings, ...(imageKey ? { imageKey } : {}) },
      idempotencyKey,
      correlationId,
      ...(imageKey && "config" in read ? { selection: { modelKey: modelKey({ provider: "fal", modelId: read.config.imageModel! }) } } : {}),
    }, deps);
    return { jobId: job.id, repeated: false, dispatched: job.dispatched };
  } catch (error) {
    // No job means nothing will ever read the image.
    if (imageKey && !(await jobByKey(workspaceId, idempotencyKey)).length) await removeInputImage(workspaceId, { imageKey });
    throw error;
  }
}

/** What to tell the user when a request could not start. Unexpected problems go to the log. */
export function videoRequestFailure(error: unknown, context: { correlationId: string; workspaceId: string }): string {
  if (error instanceof VideoRequestError || error instanceof JobError || error instanceof PlanLimitError) return error.message;
  if (error instanceof AiBudgetError) return error.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "Video generation is temporarily unavailable. You were not charged.";
  logger.error("video_generation_request_failed", error, context);
  return `Video generation could not start. Reference: ${context.correlationId}.`;
}

/** What the browser sees of a job: no provider, model, operation or cost details. */
export type VideoJobView = { id: string; status: string; prompt: string; message: string | null; videoId: string | null; createdAt: string };

export function failureMessage(status: string, category: string | null): string | null {
  if (status === "canceled") return "Canceled.";
  if (status !== "failed") return null;
  if (category?.startsWith("budget_")) return "The spending limit does not allow this video right now. You were not charged.";
  if (category?.startsWith("start_outcome_unknown")) return "We could not confirm that the provider accepted this request. It was not repeated.";
  if (category?.includes("output_")) return "The video was generated but could not be saved. Contact support with the reference below.";
  if (category?.includes("deadline")) return "The provider took too long.";
  if (category?.includes("http_422") || category?.includes("result_422") || category?.includes("bad_request")) return "The provider rejected this prompt or image. Change it and try again.";
  return "Video generation failed. Try again.";
}

export function visibleStatus({ status, cancelRequestedAt, triggerRunId }: Pick<typeof generationJobs.$inferSelect, "status" | "cancelRequestedAt" | "triggerRunId">): string {
  if (cancelRequestedAt && ["queued", "running"].includes(status)) return "canceling";
  return status === "queued" && !triggerRunId ? "not_sent" : status;
}

/** Videos made for the library; clips of storyboard scenes are shown in their episode. */
export async function listVideoJobs(workspaceId: string, limit = 10): Promise<VideoJobView[]> {
  try {
    const rows = await getDb()
      .select({
        id: generationJobs.id, status: generationJobs.status, errorCategory: generationJobs.errorCategory, createdAt: generationJobs.createdAt,
        cancelRequestedAt: generationJobs.cancelRequestedAt, triggerRunId: generationJobs.triggerRunId,
        prompt: sql<string>`coalesce(${generationJobs.input}->>'prompt', '')`,
        videoId: sql<string | null>`(select a.id::text from video_assets a where a.id = generation_jobs.id and a.workspace_id = generation_jobs.workspace_id and a.status in ('uploaded', 'ready'))`,
      })
      .from(generationJobs)
      .where(and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.kind, "video_generation"), sql`not ${generationJobs.input} ? 'scene'`))
      .orderBy(desc(generationJobs.createdAt))
      .limit(limit);
    return rows.map(({ id, status, errorCategory, createdAt, cancelRequestedAt, triggerRunId, prompt, videoId }) => ({
      id,
      status: visibleStatus({ status, cancelRequestedAt, triggerRunId }),
      prompt,
      message: failureMessage(status, errorCategory),
      videoId: status === "succeeded" ? videoId : null,
      createdAt: createdAt.toISOString(),
    }));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}
