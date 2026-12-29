import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { allowCall, recordFailure, recordSuccess } from "@/server/ai/circuit-breaker";
import { AiProviderError } from "@/server/ai/core/errors";
import { generateJson } from "@/server/ai/orchestrator";
import { operationalLimit } from "@/server/ai/operational-limits";

const schema = z.object({ title: z.string() });
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"title\":\"ok\"}" }] } }] }));
// A long Retry-After ends each model after one call.
const down = (status: number) => new Response("{}", { status, headers: { "retry-after": "60" } });
const generate = () => generateJson({ system: "s", prompt: "p", schema, correlationId: "breaker" });
const calls = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.map((call) => String(call[0]).split("/models/")[1].split(":")[0]);
const failure = (httpStatus: number) => new AiProviderError({ message: "x", correlationId: "c", stage: "provider_http", httpStatus });

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("AI_MODEL", "primary");
  vi.stubEnv("AI_FALLBACK_MODEL", "fallback");
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("circuit breaker", () => {
  it("skips a model that keeps failing and uses the fallback directly", async () => {
    const fetch = vi.fn(async (url: string) => (url.includes("/primary:") ? down(503) : ok()));
    vi.stubGlobal("fetch", fetch);
    for (let index = 0; index < 3; index += 1) await generate();
    fetch.mockClear();

    await expect(generate()).resolves.toMatchObject({ model: "fallback", routing: { fallback: { errorStage: "circuit_open" } } });
    expect(calls(fetch)).toEqual(["fallback"]);
  });

  it("fails at once without calling anyone when every model is open, then recovers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetch = vi.fn(async () => down(503));
    vi.stubGlobal("fetch", fetch);
    for (let index = 0; index < 3; index += 1) await expect(generate()).rejects.toMatchObject({ httpStatus: 503 });
    fetch.mockClear();

    await expect(generate()).rejects.toMatchObject({ stage: "circuit_open" });
    expect(fetch).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 30_001);
    fetch.mockImplementation(async () => ok());
    await expect(generate()).resolves.toMatchObject({ model: "primary" });
  });

  it("opens at once when the credits are used up, and does not try the fallback", async () => {
    const fetch = vi.fn(async () => down(402));
    vi.stubGlobal("fetch", fetch);
    await expect(generate()).rejects.toMatchObject({ httpStatus: 402, message: expect.stringContaining("credits") });
    expect(calls(fetch)).toEqual(["primary"]);
    expect(allowCall("gemini:primary")).toBe(false);
    expect(allowCall("gemini:fallback")).toBe(true);
  });

  it("lets one trial call through after the cooldown, and keeps models and providers apart", () => {
    for (let index = 0; index < 3; index += 1) recordFailure("fal:video", failure(503), 1_000);
    expect(allowCall("fal:video", 2_000)).toBe(false);
    expect(allowCall("gemini:primary", 2_000)).toBe(true);
    expect(allowCall("fal:video", 31_001)).toBe(true);
    expect(allowCall("fal:video", 31_002)).toBe(false);
    recordSuccess("fal:video");
    expect(allowCall("fal:video", 31_003)).toBe(true);
  });

  it("closes again when the trial call gets an answer, even a rejection", () => {
    for (let index = 0; index < 3; index += 1) recordFailure("m", failure(503), 1_000);
    expect(allowCall("m", 31_001)).toBe(true);
    recordFailure("m", failure(400), 31_002);
    expect(allowCall("m", 31_003)).toBe(true);
  });

  it("ignores bad requests and can be turned off", () => {
    for (let index = 0; index < 5; index += 1) recordFailure("m", failure(400));
    expect(allowCall("m")).toBe(true);
    vi.stubEnv("AI_CIRCUIT_FAILURES", "0");
    for (let index = 0; index < 5; index += 1) recordFailure("m", failure(503));
    expect(allowCall("m")).toBe(true);
  });

  it("keeps the default when a limit is unreadable", () => {
    for (const value of ["many", "-1", "2.5", ""]) {
      vi.stubEnv("AI_MAX_CONCURRENT_GENERATIONS", value);
      expect(operationalLimit("AI_MAX_CONCURRENT_GENERATIONS")).toBe(10);
    }
    vi.stubEnv("AI_MAX_CONCURRENT_GENERATIONS", "0");
    expect(operationalLimit("AI_MAX_CONCURRENT_GENERATIONS")).toBe(0);
  });
});
