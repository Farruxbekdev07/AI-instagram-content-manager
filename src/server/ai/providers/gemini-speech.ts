import "server-only";
import { z } from "zod";
import { MEDIA_TYPES } from "@/features/stories/media-types";
import { VOICES, type Voice } from "@/features/stories/story-format";
import { outputFailure, putGeneratedVideo } from "../../generated-video";
import { logger } from "../../logger";
import { finishSceneFile, matchesMediaSignature, reserveSceneFile, sceneFileKey } from "../../story-media";
import { AiProviderError } from "../core/errors";
import type { AsyncOperations } from "../core/types";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const REQUEST_TIMEOUT_MS = 120_000;
const SAVE_ATTEMPTS = 3;
/** Kept short: long directions make the voice drift between scenes. */
const STYLE = "warm, clear storytelling at a calm pace";

/** Google bills 25 output tokens per second of sound. */
const TOKENS_PER_SECOND = 25;
/** 24 kHz, mono, 16 bit. */
const BYTES_PER_SECOND = 48_000;
/** About a third of normal speaking speed, so the reservation covers slow reading and spelled-out numbers. */
const SLOWEST_LETTERS_PER_SECOND = 5;
const longestSeconds = (text: string) => Math.max(10, Math.ceil(text.length / SLOWEST_LETTERS_PER_SECOND));

const inputSchema = z.object({
  text: z.string().trim().min(1).max(600),
  voice: z.enum(Object.keys(VOICES) as [Voice, ...Voice[]]),
  scene: z.object({ episodeId: z.uuid(), sceneId: z.uuid(), sourceId: z.uuid().optional() }).strict(),
}).strict();
type SpeechInput = z.infer<typeof inputSchema>;

const responseSchema = z.object({
  steps: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), data: z.string().optional() })).optional() })),
});
const usageSchema = z.object({
  usage: z.object({ total_input_tokens: z.number().int().nonnegative(), total_output_tokens: z.number().int().nonnegative(), total_thought_tokens: z.number().int().nonnegative().default(0) }),
});

/** What a finished call leaves behind: tokens in, tokens out and the size of the stored file. */
const RECEIPT = /^speech:(\d+):(\d+):(\d+)$/;

const fail = (correlationId: string, stage: string, extra: { httpStatus?: number; retryable?: boolean } = {}) =>
  // Fixed text: the provider's answer can quote the narration.
  new AiProviderError({ message: "The voice provider request failed.", correlationId, stage, ...extra });

async function synthesize(model: string, { text, voice }: SpeechInput, correlationId: string, key: string) {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        model,
        // Google keeps interactions for weeks unless told not to.
        store: false,
        input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style: STYLE }] }] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice }] },
      }),
    });
    body = await response.json().catch((error: unknown) => {
      if (response.ok) throw error;
      return null;
    });
  } catch {
    throw fail(correlationId, "transport");
  }
  if (!response.ok) {
    const code = (body as { error?: { status?: unknown; code?: unknown } } | null)?.error;
    const providerStatus = [code?.status, code?.code].find((value): value is string => typeof value === "string" && /^[A-Za-z_]{1,64}$/.test(value));
    logger.warn("speech_request_rejected", { httpStatus: response.status, model, correlationId, ...(providerStatus ? { providerStatus } : {}) });
    throw fail(correlationId, "provider_http", { httpStatus: response.status, retryable: response.status === 408 || response.status === 429 || response.status >= 500 });
  }
  const parsed = responseSchema.safeParse(body);
  const data = parsed.success ? parsed.data.steps.filter((step) => step.type === "model_output").flatMap((step) => step.content ?? []).findLast((item) => item.type === "audio")?.data : undefined;
  const bytes = Buffer.from(data ?? "", "base64");
  if (!matchesMediaSignature(bytes, "audio/wav") || bytes.byteLength > MEDIA_TYPES["audio/wav"].maxBytes) throw fail(correlationId, "no_speech");
  const usage = usageSchema.safeParse(body);
  const tokens = usage.success ? usage.data.usage : undefined;
  return { bytes, inputTokens: tokens?.total_input_tokens ?? 0, outputTokens: tokens ? tokens.total_output_tokens + tokens.total_thought_tokens : 0 };
}

/**
 * Gemini answers with the finished sound instead of an operation to ask about.
 * So `start` stores it before returning, and the operation ID is a receipt:
 * whatever fails afterwards can be repeated without paying again.
 */
export const speechOperations: AsyncOperations<SpeechInput, { sizeBytes: number }> = {
  inputSchema,
  maxUnits: (_model, { text }) => ({ inputTokens: Buffer.byteLength(text) + STYLE.length, outputTokens: longestSeconds(text) * TOKENS_PER_SECOND }),
  idempotentStart: false,
  httpErrorsAreUnbilled: true,

  async start({ model, input, workspaceId, idempotencyKey: jobId, correlationId }) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw fail(correlationId, "configuration");
    // The row first: an object without one would never be cleaned up.
    const status = await reserveSceneFile({ workspaceId, jobId, episodeId: input.scene.episodeId, type: "audio/wav", sizeBytes: longestSeconds(input.text) * BYTES_PER_SECOND })
      .catch(() => { throw fail(correlationId, "not_sent", { retryable: true }); });
    if (status !== "pending") throw fail(correlationId, "not_sent");

    const { bytes, inputTokens, outputTokens } = await synthesize(model, input, correlationId, key);
    for (let attempt = 1; ; attempt += 1) {
      try {
        await putGeneratedVideo(sceneFileKey(workspaceId, jobId, "audio/wav"), bytes, correlationId, "audio/wav");
        break;
      } catch (error) {
        if (attempt === SAVE_ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
    return { operationId: `speech:${inputTokens}:${outputTokens}:${bytes.byteLength}` };
  },

  async check({ operationId, correlationId }) {
    const receipt = RECEIPT.exec(operationId)?.slice(1).map(Number);
    if (!receipt) throw fail(correlationId, "response_envelope");
    const [inputTokens, outputTokens, sizeBytes] = receipt;
    return { status: "succeeded", output: { sizeBytes }, units: { inputTokens, outputTokens } };
  },

  async persist({ workspaceId, jobId, input, output, correlationId }) {
    if (!(await finishSceneFile({ workspaceId, jobId, ...input.scene, slot: "audioId", sizeBytes: output.sizeBytes }))) throw outputFailure(correlationId, "output_discarded");
    return { mediaId: jobId };
  },
};
