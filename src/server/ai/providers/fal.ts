import "server-only";
import { z } from "zod";
import { fetchGeneratedVideo, storeGeneratedVideo } from "../../generated-video";
import { logger } from "../../logger";
import { storeSceneClip } from "../../story-media";
import { createPresignedObjectUrl, getObjectStorageConfig } from "../../video-storage";
import { AiProviderError } from "../core/errors";
import type { AsyncOperations, OperationState, ProviderAdapter } from "../core/types";
import { readVideoConfig } from "../video-config";

/** The only host the key is ever sent to; URLs found in responses are not followed. */
const QUEUE_URL = "https://queue.fal.run";
const REQUEST_TIMEOUT_MS = 20_000;
/** fal drops a request that has not started by then, well before our job deadline. */
const START_TIMEOUT_SECONDS = 1800;
/** How long fal keeps the generated file; it is copied to our storage long before. */
const OUTPUT_LIFETIME_SECONDS = 24 * 60 * 60;
const IMAGE_URL_SECONDS = 2 * 60 * 60;

/** An uploaded starting image, or a picture of a storyboard scene. */
export const INPUT_IMAGE_KEY = /^workspaces\/[0-9a-f-]{36}\/(?:video-inputs|story-media)\/[0-9a-f-]{36}\.(png|jpg|webp)$/;

// Some endpoints cap characters, others UTF-8 bytes; Cyrillic is two bytes a letter.
export const isPromptTooLong = (prompt: string) => prompt.length > 1500 || Buffer.byteLength(prompt) > 2000;

const inputShape = z.object({
  prompt: z.string().trim().min(3).refine((value) => !isPromptTooLong(value), "The prompt is too long."),
  durationSeconds: z.number().int(),
  aspectRatio: z.string(),
  resolution: z.string(),
  imageKey: z.string().regex(INPUT_IMAGE_KEY).optional(),
  /** The storyboard scene the clip is for; without it the video goes to the library. Never sent to fal. */
  scene: z.object({ episodeId: z.uuid(), sceneId: z.uuid(), sourceId: z.uuid().optional() }).strict().optional(),
}).strict();
export type VideoInput = z.infer<typeof inputShape>;

const inputSchema = inputShape.superRefine((input, context) => {
  const read = readVideoConfig();
  if ("invalid" in read) return context.addIssue({ code: "custom", message: "Video generation is not configured." });
  const { config } = read;
  if (!config.durations.includes(input.durationSeconds)) context.addIssue({ code: "custom", path: ["durationSeconds"], message: "Unsupported duration." });
  if (!config.resolutions.includes(input.resolution)) context.addIssue({ code: "custom", path: ["resolution"], message: "Unsupported resolution." });
  if (!config.aspectRatios.includes(input.aspectRatio)) context.addIssue({ code: "custom", path: ["aspectRatio"], message: "Unsupported aspect ratio." });
  if (input.imageKey && !config.imageModel) context.addIssue({ code: "custom", path: ["imageKey"], message: "This model takes no image." });
});

type Failure = { stage: string; httpStatus?: number; retryable?: boolean };
const fail = (correlationId: string, { stage, httpStatus, retryable }: Failure) =>
  // Messages stay fixed: provider responses can quote the prompt.
  new AiProviderError({ message: "The video provider request failed.", correlationId, stage, httpStatus, retryable });

const httpFailure = (correlationId: string, status: number) =>
  fail(correlationId, { stage: "provider_http", httpStatus: status, retryable: status === 408 || status === 429 || status >= 500 });

async function call(correlationId: string, path: string, init: { method: "GET" | "POST" | "PUT"; body?: unknown; headers?: Record<string, string> }) {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw fail(correlationId, { stage: "configuration" });
  try {
    const response = await fetch(`${QUEUE_URL}/${path}`, {
      method: init.method,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { authorization: `Key ${key}`, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    return { status: response.status, ok: response.ok, headers: response.headers, body: (await response.json().catch(() => null)) as unknown };
  } catch {
    throw fail(correlationId, { stage: "transport", retryable: true });
  }
}

type Refusal = { phase: "submit" | "status" | "result" | "cancel"; model: string; correlationId: string; prompt?: string };
/** Account and key problems. Other answers (422 above all) quote the user's input, so their text is never logged. */
const EXPLAINED_STATUSES = new Set([401, 402, 403, 429]);
const LOGGED_HEADERS = { requestId: "x-fal-request-id", falErrorType: "x-fal-error-type", falRetryable: "x-fal-retryable" };
const MAX_DETAIL_LENGTH = 300;

/** fal's own explanation without keys, links or the prompt. */
function safeDetail(body: unknown, prompt?: string): string | undefined {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail !== "string" || (prompt && detail.includes(prompt))) return undefined;
  const key = process.env.FAL_KEY?.trim() ?? "";
  let text = detail;
  // The key is `id:secret`; either half may be quoted alone.
  for (const secret of [key, ...key.split(":")]) if (secret.length >= 6) text = text.replaceAll(secret, "[redacted]");
  return text
    .replace(/\b(key|bearer)\s+\S+:\S+/gi, "$1 [redacted]")
    .replace(/\b(?:https?:\/\/|data:)\S+/gi, "[link]")
    .replace(/\S+@\S+/g, "[email]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DETAIL_LENGTH) || undefined;
}

function logRefusal(response: { status: number; headers: Headers; body: unknown }, { phase, model, correlationId, prompt }: Refusal) {
  const headers = Object.entries(LOGGED_HEADERS).flatMap(([field, name]) => {
    const value = response.headers.get(name);
    return value && /^[\w.:-]{1,100}$/.test(value) ? [[field, value]] : [];
  });
  const detail = EXPLAINED_STATUSES.has(response.status) ? safeDetail(response.body, prompt) : undefined;
  logger.warn("fal_request_rejected", { phase, httpStatus: response.status, model, correlationId, ...Object.fromEntries(headers), ...(detail ? { detail } : {}) });
}

/**
 * Status, result and cancel live under `owner/app` only, without the rest of the
 * endpoint path.
 */
export function requestPath(model: string, requestId: string): string {
  return `${model.split("/").slice(0, 2).join("/")}/requests/${encodeURIComponent(requestId)}`;
}

const submitSchema = z.object({ request_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) });
const statusSchema = z.object({ status: z.enum(["IN_QUEUE", "IN_PROGRESS", "COMPLETED"]), error: z.unknown().optional(), error_type: z.string().nullish() });
const resultSchema = z.object({ video: z.object({ url: z.url() }) });
/** Error types fal reports with a 5xx status; it does not bill those. */
const UNBILLED_ERRORS = new Set(["request_timeout", "startup_timeout", "runner_scheduling_failure", "runner_connection_timeout", "runner_disconnected", "runner_connection_refused", "runner_connection_error", "runner_incomplete_response", "runner_server_error", "internal_error"]);

const operations: AsyncOperations<VideoInput, { videoUrl: string }> = {
  inputSchema,
  maxUnits: (_model, input) => ({ videoSeconds: input.durationSeconds }),
  // fal documents no idempotency key, so an unclear start is never repeated.
  idempotentStart: false,

  async start({ model, input, correlationId }) {
    const image = input.imageKey
      ? createPresignedObjectUrl(getObjectStorageConfig(), { key: input.imageKey, method: "GET", expiresSeconds: IMAGE_URL_SECONDS })
      : undefined;
    const response = await call(correlationId, model, {
      method: "POST",
      headers: {
        "x-fal-request-start-timeout": String(START_TIMEOUT_SECONDS),
        "x-fal-object-lifecycle-preference": JSON.stringify({ expiration_duration_seconds: OUTPUT_LIFETIME_SECONDS }),
      },
      body: {
        prompt: input.prompt,
        duration: String(input.durationSeconds),
        resolution: input.resolution,
        // With a starting image the frame follows the image.
        ...(image ? { image_url: image } : { aspect_ratio: input.aspectRatio }),
      },
    });
    if (!response.ok) {
      logRefusal(response, { phase: "submit", model, correlationId, prompt: input.prompt });
      throw httpFailure(correlationId, response.status);
    }
    const accepted = submitSchema.safeParse(response.body);
    // fal took the request but the answer is unusable: it may still run and bill.
    if (!accepted.success) throw fail(correlationId, { stage: "response_envelope" });
    return { operationId: accepted.data.request_id };
  },

  async check({ model, operationId, input, correlationId }): Promise<OperationState<{ videoUrl: string }>> {
    const status = await call(correlationId, `${requestPath(model, operationId)}/status`, { method: "GET" });
    if (!status.ok) logRefusal(status, { phase: "status", model, correlationId, prompt: (input as Partial<VideoInput>).prompt });
    if (status.status === 404) return { status: "failed", errorCategory: "fal_request_not_found", billed: true };
    if (!status.ok) throw httpFailure(correlationId, status.status);
    const state = statusSchema.safeParse(status.body);
    if (!state.success) throw fail(correlationId, { stage: "response_envelope", retryable: true });
    if (state.data.status !== "COMPLETED") return { status: "running" };
    // A failed request is also COMPLETED; only `error` tells them apart.
    if (state.data.error || state.data.error_type) {
      const type = /^[a-z_]{1,40}$/.test(state.data.error_type ?? "") ? state.data.error_type! : "error";
      return { status: "failed", errorCategory: `fal_${type}`, billed: !UNBILLED_ERRORS.has(type) };
    }
    const result = await call(correlationId, requestPath(model, operationId), { method: "GET" });
    if (!result.ok) {
      logRefusal(result, { phase: "result", model, correlationId, prompt: (input as Partial<VideoInput>).prompt });
      // Rejected input or content: final, and it is unclear whether it is billed.
      if (result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429) return { status: "failed", errorCategory: `fal_result_${result.status}`, billed: true };
      throw httpFailure(correlationId, result.status);
    }
    const output = resultSchema.safeParse(result.body);
    if (!output.success) return { status: "failed", errorCategory: "fal_invalid_result", billed: true };
    return { status: "succeeded", output: { videoUrl: output.data.video.url }, units: { videoSeconds: (input as VideoInput).durationSeconds } };
  },

  async cancel({ model, operationId, correlationId }) {
    const response = await call(correlationId, `${requestPath(model, operationId)}/cancel`, { method: "PUT" });
    // 200: removed from the queue before running. 202 may still complete; 400 already did.
    if (response.status === 200) return { billed: false };
    if ([202, 400, 404].includes(response.status)) return { billed: true };
    logRefusal(response, { phase: "cancel", model, correlationId });
    throw httpFailure(correlationId, response.status);
  },

  async persist({ workspaceId, jobId, model, input, output, correlationId }) {
    const bytes = await fetchGeneratedVideo(output.videoUrl, correlationId);
    if (input.scene) return storeSceneClip({ workspaceId, jobId, ...input.scene, bytes, correlationId });
    return storeGeneratedVideo({ workspaceId, jobId, model, bytes, correlationId });
  },
};

export const falAdapter: ProviderAdapter = {
  id: "fal",
  capabilities: ["video-generation"],
  operations: operations as unknown as AsyncOperations,
};
