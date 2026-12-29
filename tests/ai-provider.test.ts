import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));
import { generateJson } from "@/server/ai/orchestrator";
import { retryAfterDelayMs } from "@/server/ai/providers/gemini";

const schema = z.object({ title: z.string().min(1) });
const response = (status: number, value: unknown, headers = new Headers()) => ({ ok: status >= 200 && status < 300, status, json: async () => value, headers }) as Response;
const success = (title = "Validated output") => response(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ title }) }] } }] });
const attemptLogs = (calls: readonly (readonly unknown[])[]): Record<string, unknown>[] => calls.map((call) => JSON.parse(String(call[1])) as Record<string, unknown>).filter((entry) => entry.event === "provider_attempt");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.GEMINI_API_KEY;
  delete process.env.AI_MODEL;
  delete process.env.AI_FALLBACK_MODEL;
  delete process.env.AI_PROVIDER;
});

describe("Gemini provider adapter", () => {
  it("returns successful structured output validated by Zod", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-flash";
    const fetch = vi.fn().mockResolvedValue(success());
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await generateJson({ system: "system", prompt: "prompt", schema, correlationId: "request-primary-success" });

    expect(result.data).toEqual({ title: "Validated output" });
    expect(result.model).toBe("test-flash");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(attemptLogs(log.mock.calls)).toContainEqual(expect.objectContaining({ correlationId: "request-primary-success", modelId: "test-flash", providerRole: "primary", attempt: 1, httpStatus: 200, outcome: "success" }));
  });

  it("retries HTTP 503 up to three times with Retry-After, then succeeds", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-flash";
    process.env.AI_FALLBACK_MODEL = "test-fallback";
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, { error: { code: 503, status: "UNAVAILABLE", message: "private prompt echoed" } }, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await generateJson({ system: "private system", prompt: "private prompt", schema, correlationId: "request-503" });

    expect(result.data.title).toBe("Validated output");
    expect(result.model).toBe("test-flash");
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(log.mock.calls.flat().join(" ")).not.toContain("private prompt echoed");
  });

  it.each([408, 429, 500, 502, 504])("retries HTTP %s and then succeeds", async (status) => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-flash";
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(status, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);

    const result = await generateJson({ system: "system", prompt: "prompt", schema, correlationId: `request-${status}` });

    expect(result.data.title).toBe("Validated output");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries network timeouts and succeeds without changing the request flow", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-flash";
    const timeout = Object.assign(new Error("request timed out"), { name: "TimeoutError" });
    const fetch = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await generateJson({ system: "system", prompt: "prompt", schema, correlationId: "request-timeout" });

    expect(result.data.title).toBe("Validated output");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(attemptLogs(log.mock.calls).map((entry) => entry.outcome)).toEqual(["transport_error", "success"]);
    expect(attemptLogs(log.mock.calls).every((entry) => entry.correlationId === "request-timeout")).toBe(true);
  });

  it("stops after the initial request plus three retries when a model stays unavailable", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "primary-flash";
    const fetch = vi.fn();
    for (let index = 0; index < 4; index += 1) {
      fetch.mockResolvedValueOnce(response(503, { error: { code: 503, status: "UNAVAILABLE" } }, new Headers({ "retry-after": "0" })));
    }
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "request-exhausted" })).rejects.toMatchObject({
      httpStatus: 503, providerStatus: "UNAVAILABLE", modelId: "primary-flash", providerRole: "primary", attempt: 4,
    });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("uses the configured fallback only after transient primary retries are exhausted", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(success("Fallback result"));
    vi.stubGlobal("fetch", fetch);

    const result = await generateJson({ system: "system", prompt: "prompt", schema, correlationId: "request-fallback" });

    expect(result).toMatchObject({ data: { title: "Fallback result" }, model: "fallback-flash" });
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      "https://generativelanguage.googleapis.com/v1beta/models/primary-flash:generateContent",
      "https://generativelanguage.googleapis.com/v1beta/models/primary-flash:generateContent",
      "https://generativelanguage.googleapis.com/v1beta/models/primary-flash:generateContent",
      "https://generativelanguage.googleapis.com/v1beta/models/primary-flash:generateContent",
      "https://generativelanguage.googleapis.com/v1beta/models/fallback-flash:generateContent",
    ]);
  });

  it("logs each primary and fallback attempt and identifies the final failed fallback model", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    const fetch = vi.fn();
    for (let index = 0; index < 8; index += 1) {
      fetch.mockResolvedValueOnce(response(503, { error: { code: 503, status: "UNAVAILABLE", message: "private prompt" } }, new Headers({ "retry-after": "0" })));
    }
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(generateJson({ system: "private system", prompt: "private prompt", schema, correlationId: "request-both-fail" })).rejects.toMatchObject({
      modelId: "fallback-flash", providerRole: "fallback", httpStatus: 503, providerStatus: "UNAVAILABLE", attempt: 4,
    });

    const attempts = attemptLogs(log.mock.calls);
    expect(attempts).toHaveLength(8);
    expect(attempts.slice(0, 4).map((entry) => entry.providerRole)).toEqual(Array(4).fill("primary"));
    expect(attempts.slice(4).map((entry) => entry.providerRole)).toEqual(Array(4).fill("fallback"));
    expect(attempts.map((entry) => entry.attempt)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    expect(attempts.every((entry) => entry.httpStatus === 503 && entry.geminiErrorStatus === "UNAVAILABLE")).toBe(true);
    expect(attempts.every((entry) => entry.correlationId === "request-both-fail")).toBe(true);
    expect(log.mock.calls.flat().join(" ")).not.toContain("private prompt");
    expect(log.mock.calls.flat().join(" ")).not.toContain("private system");
  });

  it("records fallback success as a distinct attempt after primary exhaustion", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(success("Fallback result"));
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await generateJson({ system: "system", prompt: "prompt", schema, correlationId: "request-fallback-success" });

    expect(result.model).toBe("fallback-flash");
    expect(attemptLogs(log.mock.calls)).toHaveLength(5);
    expect(attemptLogs(log.mock.calls).at(-1)).toMatchObject({ correlationId: "request-fallback-success", modelId: "fallback-flash", providerRole: "fallback", attempt: 1, httpStatus: 200, outcome: "success" });
  });

  it("does not retry permanent authentication errors or switch models", async () => {
    process.env.GEMINI_API_KEY = "test-key-that-must-not-log";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    const fetch = vi.fn().mockResolvedValue(response(401, { error: { code: 401, status: "UNAUTHENTICATED", message: "credential contents and private prompt" } }));
    vi.stubGlobal("fetch", fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(generateJson({ system: "system secret", prompt: "private prompt", schema, correlationId: "request-401" })).rejects.toMatchObject({
      stage: "provider_http", httpStatus: 401, providerCode: "401", providerStatus: "UNAUTHENTICATED", correlationId: "request-401", modelId: "primary-flash", providerRole: "primary", attempt: 1,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("401");
    expect(logged).toContain("UNAUTHENTICATED");
    expect(logged).not.toContain("test-key-that-must-not-log");
    expect(logged).not.toContain("private prompt");
    expect(logged).not.toContain("system secret");
    expect(logged).not.toContain("credential contents");
  });

  it.each([400, 403])("does not retry permanent HTTP %s errors", async (status) => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    const fetch = vi.fn().mockResolvedValue(response(status, { error: { code: status, status: "INVALID_ARGUMENT" } }));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: `request-${status}` })).rejects.toMatchObject({ httpStatus: status, attempt: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  const reply = (text: string) => response(200, { candidates: [{ content: { parts: [{ text }] } }] });
  const configure = () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.AI_MODEL = "primary-flash";
    process.env.AI_FALLBACK_MODEL = "fallback-flash";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  };
  const models = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.map((call) => String(call[0]).split("/models/")[1].split(":")[0]);

  it.each([
    ["invalid JSON", reply("not json")],
    ["a schema mismatch", reply(JSON.stringify({ wrong: true }))],
    ["a truncated envelope", response(200, { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] })],
  ])("falls back once, without retrying the same model, on %s", async (_name, bad) => {
    configure();
    const fetch = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(success("Fallback result"));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "malformed" })).resolves.toMatchObject({ model: "fallback-flash" });
    expect(models(fetch)).toEqual(["primary-flash", "fallback-flash"]);
  });

  it("fails when the fallback answer is malformed too", async () => {
    configure();
    const fetch = vi.fn().mockResolvedValue(reply("not json"));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "both-malformed" })).rejects.toMatchObject({ stage: "json_parse", providerRole: "fallback" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { promptFeedback: { blockReason: "SAFETY" } },
    { candidates: [{ finishReason: "SAFETY" }] },
  ])("does not send a refused prompt to another model", async (body) => {
    configure();
    const fetch = vi.fn().mockResolvedValue(response(200, body));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "blocked" })).rejects.toMatchObject({ stage: "response_envelope" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reserves before every attempt and settles it with what the provider reported", async () => {
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(response(200, { candidates: [{ content: { parts: [{ text: "nope" }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 2 } }))
      .mockRejectedValueOnce(Object.assign(new Error("slow"), { name: "TimeoutError" }))
      .mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);
    const settled: unknown[] = [];
    const reserve = vi.fn(async () => async (usage: unknown) => void settled.push(usage));

    await generateJson({ system: "ab", prompt: "щ", schema, correlationId: "metered", maxOutputTokens: 100, meter: { reserve } });

    expect(reserve.mock.calls).toHaveLength(4);
    expect(reserve).toHaveBeenNthCalledWith(1, { provider: "gemini", model: "primary-flash", operationKey: "primary-flash:1", bound: { inputTokens: 4, outputTokens: 100 } });
    expect(settled).toEqual([{ kind: "none" }, { kind: "actual", units: { inputTokens: 10, outputTokens: 7 } }, { kind: "unknown" }, { kind: "unknown" }]);
  });

  it("makes no provider call when the reservation is refused", async () => {
    configure();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const refusal = new Error("budget");

    await expect(generateJson({ system: "s", prompt: "p", schema, correlationId: "refused", meter: { reserve: async () => { throw refusal; } } })).rejects.toBe(refusal);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("parses Retry-After as seconds or HTTP date", () => {
    const now = Date.parse("2026-12-22T12:00:00.000Z");
    expect(retryAfterDelayMs("2", now)).toBe(2000);
    expect(retryAfterDelayMs("Tue, 22 Dec 2026 12:00:03 GMT", now)).toBe(3000);
    expect(retryAfterDelayMs("invalid", now)).toBeUndefined();
  });

  it("recovers on the same model when a 503 clears", async () => {
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "0" })))
      .mockResolvedValueOnce(success("Recovered"));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "recovered" })).resolves.toMatchObject({ model: "primary-flash", routing: { fallback: null } });
  });

  it("goes to the fallback instead of retrying earlier than Retry-After asks", async () => {
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "60" })))
      .mockResolvedValueOnce(success("Fallback result"));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "long-retry-after" })).resolves.toMatchObject({ model: "fallback-flash" });
    expect(models(fetch)).toEqual(["primary-flash", "fallback-flash"]);
  });

  it("reports the fallback's own error when it fails differently", async () => {
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(503, {}, new Headers({ "retry-after": "60" })))
      .mockResolvedValueOnce(response(404, {}));
    vi.stubGlobal("fetch", fetch);

    await expect(generateJson({ system: "system", prompt: "prompt", schema, correlationId: "fallback-404" })).rejects.toMatchObject({ httpStatus: 404, providerRole: "fallback" });
  });
});
