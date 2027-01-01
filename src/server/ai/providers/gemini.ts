import "server-only";
import { z } from "zod";
import { logSafeDiagnostic } from "../core/diagnostics";
import { AiProviderError } from "../core/errors";
import type { AsyncOperations, CallUsage, ProviderAdapter, StructuredRequest, StructuredResult } from "../core/types";
import { speechOperations } from "./gemini-speech";

export { AiProviderError };

const responseSchema = z.object({
  candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string() })).min(1) }) })).min(1),
});
const usageSchema = z.object({
  usageMetadata: z.object({
    promptTokenCount: z.number().int().nonnegative(),
    candidatesTokenCount: z.number().int().nonnegative().default(0),
    thoughtsTokenCount: z.number().int().nonnegative().default(0),
  }),
});
/** Refusals on content grounds: asking another model would be working around them. */
const blockedSchema = z.union([
  z.object({ promptFeedback: z.object({ blockReason: z.string() }) }),
  z.object({ candidates: z.array(z.object({ finishReason: z.enum(["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]) })).min(1) }),
]);

/**
 * Gemini 3 thinks before answering and the thinking counts against
 * maxOutputTokens, so it is kept low. Its sampling parameters are deprecated.
 * As a fallback a model has less time left, so it thinks as little as it can;
 * not every model accepts "minimal" (gemini-3.8-flash does not).
 */
const MINIMAL_THINKING = new Set(["gemini-3.6-flash"]);
const modelSettings = (model: string, role: "primary" | "fallback") => (model.startsWith("gemini-3") ? { thinkingConfig: { thinkingLevel: role === "fallback" && MINIMAL_THINKING.has(model) ? "minimal" : "low" } } : { temperature: 0.75 });
const truncatedSchema = z.object({ candidates: z.array(z.object({ finishReason: z.literal("MAX_TOKENS") })).min(1) });
const TRUNCATED_MESSAGE = "Gemini cut the answer off before it finished. Try again with fewer items.";

const MAX_RETRIES = 3;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const BASE_DELAY_MS = 500;
const MAX_BACKOFF_MS = 8_000;
const ATTEMPT_TIMEOUT_MS = 75_000;
const MIN_ATTEMPT_MS = 1_000;

function safeCode(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599) return String(value);
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : undefined;
}

function publicHttpMessage(status: number): string {
  if (status === 400) return "Gemini rejected the request format or model configuration.";
  if (status === 401) return "Gemini authentication failed. Check the configured API key.";
  if (status === 402) return "The AI provider credits are used up. The administrator needs to add credits.";
  if (status === 403) return "Gemini access is not enabled for the configured key or project.";
  if (status === 404) return "The configured Gemini model or endpoint was not found.";
  if (status === 429) return "Gemini quota or rate limits were reached.";
  if (status === 502) return "Gemini temporarily returned a gateway error. Please try again shortly.";
  if (status === 503) return "Gemini is temporarily unavailable or overloaded. Try again in a minute.";
  if (status === 500) return "Gemini returned a temporary internal error.";
  if (status === 504) return "Gemini took too long to respond. Please try again shortly.";
  if (status === 408) return "Gemini did not complete the request in time.";
  return `Gemini returned HTTP ${status}.`;
}

function logProviderAttempt(input: { correlationId: string; modelId: string; providerRole: "primary" | "fallback"; attempt: number; httpStatus: number | null; geminiErrorStatus: string | null; sanitizedErrorMessage: string | null; requestDurationMs: number; outcome: string }) {
  logSafeDiagnostic({ event: "provider_attempt", ...input });
}

export function retryAfterDelayMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

function backoffDelayMs(retryNumber: number): number {
  const ceiling = Math.min(MAX_BACKOFF_MS, BASE_DELAY_MS * 2 ** (retryNumber - 1));
  return Math.round(ceiling * (0.5 + Math.random()));
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function generateWithModel<T>(input: StructuredRequest<T>): Promise<StructuredResult<T>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AiProviderError({ message: "AI generation is not configured. Add GEMINI_API_KEY on the server.", correlationId: input.correlationId, stage: "configuration" });
  if (!/^[a-zA-Z0-9._-]+$/.test(input.model)) throw new AiProviderError({ message: "The configured Gemini model name is invalid.", correlationId: input.correlationId, stage: "configuration", modelId: input.model });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${input.model}:generateContent`;
  const startedAt = Date.now();
  let attempt = 0;
  while (attempt <= MAX_RETRIES) {
    attempt += 1;
    const attemptStartedAt = Date.now();
    const remainingMs = input.deadlineAt - attemptStartedAt;
    if (remainingMs < MIN_ATTEMPT_MS) {
      throw new AiProviderError({ message: "AI generation took too long. Please try again.", correlationId: input.correlationId, stage: "deadline", retryable: true, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: attemptStartedAt - startedAt });
    }
    // Outside the try below: a budget refusal must not be mistaken for a transport error.
    // A token is at least one byte, so the byte length bounds the input tokens.
    const settleReservation = await input.meter?.reserve({ provider: "gemini", model: input.model, operationKey: `${input.model}:${attempt}`, bound: { inputTokens: Buffer.byteLength(input.system) + Buffer.byteLength(input.prompt), outputTokens: input.maxOutputTokens } });
    let settled = false;
    const settle = async (usage: CallUsage) => {
      if (settled) return;
      settled = true;
      await settleReservation?.(usage);
    };
    const signal = AbortSignal.timeout(Math.max(1, Math.min(ATTEMPT_TIMEOUT_MS, input.deadlineAt - Date.now())));
    const fitsDeadline = (delayMs: number) => Date.now() + delayMs + MIN_ATTEMPT_MS <= input.deadlineAt;
    try {
      const response = await fetch(url, {
        method: "POST",
        cache: "no-store",
        signal,
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.system }] },
          contents: [{ role: "user", parts: [{ text: input.prompt }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: input.maxOutputTokens, ...modelSettings(input.model, input.providerRole) },
        }),
      });

      if (!response.ok) {
        await settle({ kind: "none" });
        const retryable = RETRYABLE_STATUS.has(response.status);
        const body = await response.json().catch(() => null) as { error?: { code?: unknown; status?: unknown } } | null;
        const providerCode = safeCode(body?.error?.code);
        const providerStatus = safeCode(body?.error?.status);
        const providerRequestId = safeCode(response.headers.get("x-goog-request-id") ?? response.headers.get("x-request-id"));
        const diagnosticMessage = publicHttpMessage(response.status);
        const durationMs = Date.now() - attemptStartedAt;
        const delayMs = retryAfterDelayMs(response.headers.get("retry-after")) ?? backoffDelayMs(attempt);
        // A longer wait than we can hold a request for is not shortened: retrying early
        // only adds load, so the fallback model gets the time instead.
        const shouldRetry = retryable && attempt <= MAX_RETRIES && delayMs <= MAX_BACKOFF_MS && fitsDeadline(delayMs);
        const event = shouldRetry ? "provider_retry" : "provider_http_error";
        logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: providerStatus ?? null, sanitizedErrorMessage: diagnosticMessage, requestDurationMs: durationMs, outcome: "http_error" });
        logSafeDiagnostic({ event, correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, durationMs, httpStatus: response.status, providerCode, providerStatus, providerRequestId, providerErrorMessage: diagnosticMessage, ...(shouldRetry ? { retryAfterMs: delayMs } : {}) });
        if (shouldRetry) {
          await sleep(delayMs);
          continue;
        }
        throw new AiProviderError({ message: diagnosticMessage, correlationId: input.correlationId, stage: "provider_http", retryable, httpStatus: response.status, providerCode, providerStatus, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
      }

      let responseBody: unknown;
      try { responseBody = await response.json(); } catch {
        if (signal.aborted) throw signal.reason; // timed out mid-body: handle as a transport timeout
        const message = "Gemini returned an unreadable response body.";
        logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: null, sanitizedErrorMessage: message, requestDurationMs: Date.now() - attemptStartedAt, outcome: "invalid_response" });
        logSafeDiagnostic({ event: "provider_response_error", correlationId: input.correlationId, modelId: input.model, attempt, durationMs: Date.now() - attemptStartedAt, stage: "response_json", httpStatus: response.status, providerErrorMessage: message });
        throw new AiProviderError({ message, correlationId: input.correlationId, stage: "response_json", fallbackEligible: true, httpStatus: response.status, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
      }
      const usage = usageSchema.safeParse(responseBody);
      await settle(usage.success
        ? { kind: "actual", units: { inputTokens: usage.data.usageMetadata.promptTokenCount, outputTokens: usage.data.usageMetadata.candidatesTokenCount + usage.data.usageMetadata.thoughtsTokenCount } }
        : { kind: "unknown" });
      const payload = responseSchema.safeParse(responseBody);
      if (!payload.success) {
        const message = truncatedSchema.safeParse(responseBody).success ? TRUNCATED_MESSAGE : "Gemini returned a response with an unexpected structure.";
        logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: null, sanitizedErrorMessage: message, requestDurationMs: Date.now() - attemptStartedAt, outcome: "invalid_response" });
        logSafeDiagnostic({ event: "provider_response_error", correlationId: input.correlationId, modelId: input.model, attempt, durationMs: Date.now() - attemptStartedAt, stage: "response_envelope", httpStatus: response.status, issuePaths: payload.error.issues.map((issue) => issue.path.join(".")).slice(0, 12), providerErrorMessage: message });
        throw new AiProviderError({ message, correlationId: input.correlationId, stage: "response_envelope", fallbackEligible: !blockedSchema.safeParse(responseBody).success, httpStatus: response.status, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
      }
      const text = payload.data.candidates[0]?.content.parts.map((part) => part.text).join("\n");
      let json: unknown;
      try { json = JSON.parse(text ?? ""); } catch {
        const message = truncatedSchema.safeParse(responseBody).success ? TRUNCATED_MESSAGE : "Gemini returned content that was not valid JSON.";
        logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: null, sanitizedErrorMessage: message, requestDurationMs: Date.now() - attemptStartedAt, outcome: "invalid_response" });
        logSafeDiagnostic({ event: "provider_response_error", correlationId: input.correlationId, modelId: input.model, attempt, durationMs: Date.now() - attemptStartedAt, stage: "json_parse", httpStatus: response.status, providerErrorMessage: message });
        throw new AiProviderError({ message, correlationId: input.correlationId, stage: "json_parse", fallbackEligible: true, httpStatus: response.status, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
      }
      const parsed = input.schema.safeParse(json);
      if (!parsed.success) {
        const message = "Gemini JSON did not match the requested output schema.";
        logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: null, sanitizedErrorMessage: message, requestDurationMs: Date.now() - attemptStartedAt, outcome: "invalid_response" });
        logSafeDiagnostic({ event: "provider_response_error", correlationId: input.correlationId, modelId: input.model, attempt, durationMs: Date.now() - attemptStartedAt, stage: "output_schema", httpStatus: response.status, issuePaths: parsed.error.issues.map((issue) => issue.path.join(".")).slice(0, 20), providerErrorMessage: message });
        throw new AiProviderError({ message, correlationId: input.correlationId, stage: "output_schema", fallbackEligible: true, httpStatus: response.status, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
      }
      logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: response.status, geminiErrorStatus: null, sanitizedErrorMessage: null, requestDurationMs: Date.now() - attemptStartedAt, outcome: "success" });
      const modelVersion = safeCode((responseBody as { modelVersion?: unknown }).modelVersion);
      return { data: parsed.data, model: input.model, latencyMs: Date.now() - startedAt, ...(modelVersion ? { modelVersion } : {}) };
    } catch (error) {
      await settle({ kind: "unknown" }); // no-op once a response settled it
      if (error instanceof AiProviderError) throw error;
      const retryable = error instanceof Error && (error.name === "TimeoutError" || error.name === "TypeError");
      const diagnosticMessage = error instanceof Error && error.name === "TimeoutError" ? "The Gemini request timed out." : "Gemini could not be reached from the server.";
      const durationMs = Date.now() - attemptStartedAt;
      const delayMs = backoffDelayMs(attempt);
      const shouldRetry = retryable && attempt <= MAX_RETRIES && fitsDeadline(delayMs);
      logProviderAttempt({ correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, httpStatus: null, geminiErrorStatus: null, sanitizedErrorMessage: diagnosticMessage, requestDurationMs: durationMs, outcome: "transport_error" });
      logSafeDiagnostic({ event: shouldRetry ? "provider_retry" : "provider_transport_error", correlationId: input.correlationId, modelId: input.model, providerRole: input.providerRole, attempt, durationMs, stage: "transport", providerErrorMessage: diagnosticMessage, errorName: error instanceof Error ? error.name : "UnknownError", ...(shouldRetry ? { retryAfterMs: delayMs } : {}) });
      if (shouldRetry) {
        await sleep(delayMs);
        continue;
      }
      throw new AiProviderError({ message: diagnosticMessage, correlationId: input.correlationId, stage: "transport", retryable, modelId: input.model, providerRole: input.providerRole, attempt, durationMs: Date.now() - startedAt });
    }
  }
  throw new AiProviderError({ message: "Gemini request failed after retries.", correlationId: input.correlationId, stage: "transport", retryable: true, modelId: input.model, providerRole: input.providerRole, attempt: MAX_RETRIES + 1, durationMs: Date.now() - startedAt });
}

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",
  capabilities: ["structured-text", "audio-generation"],
  generateStructured: generateWithModel,
  operations: speechOperations as unknown as AsyncOperations,
};
