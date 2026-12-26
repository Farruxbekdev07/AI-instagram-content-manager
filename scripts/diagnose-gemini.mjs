import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import dotenv from "dotenv";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

const envPath = resolve(process.cwd(), ".env.local");
if (!existsSync(envPath)) {
  console.error(JSON.stringify({ diagnostic: "gemini", ok: false, reason: ".env.local was not found in the current directory." }));
  process.exit(1);
}

const fileEnv = dotenv.parse(readFileSync(envPath));
loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development", console, true);

const apiKey = process.env.GEMINI_API_KEY?.trim();
const model = process.env.AI_MODEL?.trim() || "gemini-3.8-flash";
const provider = process.env.AI_PROVIDER || "gemini";
const correlationId = randomUUID();
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const prompt = 'Reply with exactly "diagnostic-ok".';
const timeoutMs = 90_000;

function sanitizedMessage(value) {
  if (typeof value !== "string") return null;
  return value
    .replaceAll(apiKey ?? "\0", "[REDACTED]")
    .replaceAll(prompt, "[REDACTED]")
    .replace(/\s+/g, " ")
    .slice(0, 500);
}

const config = {
  diagnostic: "gemini",
  correlationId,
  envFile: ".env.local",
  envFileExists: true,
  provider,
  modelId: model,
  apiKeyConfigured: Boolean(apiKey),
  resolvedKeyMatchesEnvFile: Boolean(apiKey && apiKey === fileEnv.GEMINI_API_KEY?.trim()),
  endpoint,
  requestMethod: "POST",
  timeoutMs,
};

if (!apiKey) {
  console.log(JSON.stringify({ ...config, ok: false, reason: "GEMINI_API_KEY is not configured in the resolved environment." }));
  process.exit(1);
}

const requestStartedAt = new Date().toISOString();
const startedAt = performance.now();
try {
  const response = await fetch(endpoint, {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 32 },
    }),
  });
  const responseHeadersDurationMs = Math.round(performance.now() - startedAt);
  const body = await response.json().catch(() => null);
  const totalRequestDurationMs = Math.round(performance.now() - startedAt);
  const providerError = body && typeof body === "object" && "error" in body ? body.error : null;
  const errorCode = providerError && typeof providerError === "object" && "code" in providerError ? providerError.code : null;
  const errorStatus = providerError && typeof providerError === "object" && "status" in providerError ? providerError.status : null;
  const errorMessage = providerError && typeof providerError === "object" && "message" in providerError ? providerError.message : null;
  const output = {
    ...config,
    requestStartedAt,
    ok: response.ok,
    httpStatus: response.status,
    geminiErrorCode: errorCode,
    geminiErrorStatus: errorStatus,
    sanitizedErrorMessage: sanitizedMessage(errorMessage),
    responseHeadersDurationMs,
    totalRequestDurationMs,
    timedOut: false,
    retryAfter: response.headers.get("retry-after"),
    providerRequestId: response.headers.get("x-goog-request-id") ?? response.headers.get("x-request-id"),
    responseId: body && typeof body === "object" && "responseId" in body ? body.responseId : null,
    responseModelId: body && typeof body === "object" && "modelVersion" in body ? body.modelVersion : null,
  };
  console.log(JSON.stringify(output));
  if (!response.ok) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({
    ...config,
    requestStartedAt,
    ok: false,
    httpStatus: null,
    responseHeadersDurationMs: null,
    geminiErrorCode: null,
    geminiErrorStatus: null,
    sanitizedErrorMessage: error instanceof Error && error.name === "TimeoutError" ? "The diagnostic request timed out." : "The diagnostic request could not reach Gemini.",
    totalRequestDurationMs: Math.round(performance.now() - startedAt),
    timedOut: error instanceof Error && error.name === "TimeoutError",
    requestErrorName: error instanceof Error ? error.name : "UnknownError",
  }));
  process.exitCode = 1;
}
