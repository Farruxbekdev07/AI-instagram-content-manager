import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_GENERATION_DEADLINE_MS, generationDeadlineMs, MAX_GENERATION_DEADLINE_MS, MIN_GENERATION_DEADLINE_MS } from "@/server/ai/generation-limits";
import { generateJson } from "@/server/ai/orchestrator";

const schema = z.object({ title: z.string() });
const success = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"title":"ok"}' }] } }] }));
const run = () => generateJson({ system: "s", prompt: "p", schema, correlationId: "deadline" });
/** A provider that never answers: only the abort signal ends the request. */
const hang = (signal: AbortSignal) => new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

beforeEach(() => {
  vi.useFakeTimers();
  // AbortSignal.timeout ignores fake timers, so drive it from setTimeout.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
    return controller.signal;
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(process.env, { GEMINI_API_KEY: "test-key", AI_MODEL: "primary", AI_FALLBACK_MODEL: "fallback", AI_GENERATION_DEADLINE_MS: "10000" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of ["GEMINI_API_KEY", "AI_MODEL", "AI_FALLBACK_MODEL", "AI_GENERATION_DEADLINE_MS"]) delete process.env[name];
});

describe("generation deadline", () => {
  it("is configurable and clamped to the supported range", () => {
    delete process.env.AI_GENERATION_DEADLINE_MS;
    expect(generationDeadlineMs(undefined)).toBe(DEFAULT_GENERATION_DEADLINE_MS);
    expect(generationDeadlineMs("abc")).toBe(DEFAULT_GENERATION_DEADLINE_MS);
    expect(generationDeadlineMs("20000")).toBe(20_000);
    expect(generationDeadlineMs("1")).toBe(MIN_GENERATION_DEADLINE_MS);
    expect(generationDeadlineMs("999999")).toBe(MAX_GENERATION_DEADLINE_MS);
  });

  it("stops hanging primary and fallback requests at the overall deadline", async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => hang(init.signal!));
    vi.stubGlobal("fetch", fetch);
    let settledAt: number | undefined;
    const startedAt = Date.now();
    const result = run().catch((error: unknown) => { settledAt = Date.now(); return error; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ name: "AiProviderError" });
    expect(settledAt! - startedAt).toBeLessThanOrEqual(10_000);
    expect(fetch.mock.calls.map(([url]) => url.includes("/fallback:"))).toEqual([false, true]);
  });

  it("leaves the fallback enough time to succeed", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => url.includes("/primary:") ? hang(init.signal!) : Promise.resolve(success())));
    const result = run();
    await vi.advanceTimersByTimeAsync(6_500);
    expect(await result).toMatchObject({ model: "fallback" });
  });

  it("accepts a slow answer from the primary, and lets a late fallback think as little as it can", async () => {
    delete process.env.AI_GENERATION_DEADLINE_MS;
    Object.assign(process.env, { AI_MODEL: "gemini-3.8-flash", AI_FALLBACK_MODEL: "gemini-3.6-flash" });
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(success()), 50_000))));
    const slow = run();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(await slow).toMatchObject({ model: "gemini-3.8-flash" });

    const fetch = vi.fn((url: string, init: RequestInit) => url.includes("3.8") ? hang(init.signal!) : new Promise<Response>((resolve) => setTimeout(() => resolve(success()), 30_000)));
    vi.stubGlobal("fetch", fetch);
    const late = run();
    await vi.advanceTimersByTimeAsync(95_000);
    expect(await late).toMatchObject({ model: "gemini-3.6-flash" });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).generationConfig.thinkingConfig.thinkingLevel)).toEqual(["low", "minimal"]);
  });

  it("does not wait for a retry that would pass the deadline", async () => {
    process.env.AI_GENERATION_DEADLINE_MS = "8000";
    const fetch = vi.fn(async () => new Response("{}", { status: 503, headers: { "retry-after": "8" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toMatchObject({ httpStatus: 503 });
    expect(fetch).toHaveBeenCalledTimes(2); // one per model, no sleeping
  });
});
