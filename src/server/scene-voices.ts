import "server-only";
import type { Voice } from "@/features/stories/story-format";
import { AiBudgetError, hasUnitPrice } from "./ai/spending";
import { planRoute } from "./ai/routing";
import { triggerQueue } from "./jobs/queue";
import { enqueueGeneration, JobError, type JobDeps } from "./jobs/service";
import { PlanLimitError } from "./billing/config";
import { logger } from "./logger";
import { consumeRateLimit } from "./rate-limit";
import { listSceneJobs, nextSceneJob, type IdentifiedScene, type SceneClipView } from "./scene-clips";
import { isStoryMediaFull } from "./story-media";
import { VideoRequestError } from "./video-generation";
import { getVideoUploadStatus } from "./video-upload-status";

/** Whether narration can be read aloud here: key, prices, worker and storage are all set. */
export function sceneVoicesReady(): boolean {
  if (!process.env.GEMINI_API_KEY?.trim() || !triggerQueue.isConfigured() || !getVideoUploadStatus().ready) return false;
  try {
    const { modelId } = planRoute("audio_generation").models[0];
    return hasUnitPrice(modelId, "inputTokens") && hasUnitPrice(modelId, "outputTokens");
  } catch {
    return false;
  }
}

/** Reads the saved narration of one scene aloud. The result takes the place of the scene's current sound. */
export async function startSceneVoice({ workspaceId, episodeId, sceneId, scene }: IdentifiedScene, voice: Voice, correlationId: string, deps: JobDeps = {}): Promise<void> {
  if (!sceneVoicesReady()) throw new JobError("unavailable");
  const text = scene.narration.trim();
  if (!text) throw new VideoRequestError("Write the narration of this scene first.");
  const { number, active } = await nextSceneJob(workspaceId, sceneId, "audio_generation");
  if (active) throw new VideoRequestError("A voice-over for this scene is already being generated.");
  if (!(await consumeRateLimit("voiceGenerations", workspaceId))) throw new VideoRequestError("Too many voice-over requests. Wait a few minutes and try again.");
  if (await isStoryMediaFull(workspaceId)) throw new VideoRequestError("Your workspace has no space left for scene files. Delete series you no longer need.");
  await enqueueGeneration({
    workspaceId,
    kind: "audio_generation",
    input: { text, voice, scene: { episodeId, sceneId, ...(scene.audioId ? { sourceId: scene.audioId } : {}) } },
    idempotencyKey: `voice:scene:${sceneId}:${number}`,
    correlationId,
  }, deps);
}

export function voiceRequestFailure(error: unknown, context: { correlationId: string; workspaceId: string }): string {
  if (error instanceof VideoRequestError || error instanceof JobError || error instanceof PlanLimitError) return error.message;
  if (error instanceof AiBudgetError) return error.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "Voice-over generation is temporarily unavailable. You were not charged.";
  logger.error("voice_generation_request_failed", error, context);
  return `The voice-over could not start. Reference: ${context.correlationId}.`;
}

function voiceFailureMessage(status: string, category: string | null): string | null {
  if (status === "canceled") return "Canceled.";
  if (status !== "failed") return null;
  if (category?.startsWith("budget_")) return "The spending limit does not allow this voice-over right now. You were not charged.";
  if (category?.includes("output_")) return "The voice-over was generated but could not be saved. Try again.";
  if (category?.includes("no_speech") || category?.includes("http_400")) return "The provider could not read this narration. Change it and try again.";
  if (/http_(429|5\d\d)/.test(category ?? "")) return "The voice provider is overloaded. Try again in a few minutes. You were not charged.";
  if (category?.startsWith("start_outcome_unknown")) return "We did not get an answer from the voice provider. It was not repeated.";
  return "The voice-over failed. Try again.";
}

export type SceneVoiceView = SceneClipView & { voice: string | null };

/** The latest generated voice-over of every scene, newest first. */
export const listSceneVoices = (workspaceId: string, episodeId: string): Promise<SceneVoiceView[]> =>
  listSceneJobs(workspaceId, episodeId, { kind: "audio_generation", slot: "audioId", messageOf: voiceFailureMessage });
