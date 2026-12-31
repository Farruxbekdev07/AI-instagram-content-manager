import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiBusyError, generateContent } from "@/server/ai/content-generator";
import { AiProviderError } from "@/server/ai/core/errors";
import type { AsyncOperations, ProviderAdapter } from "@/server/ai/core/types";
import type { ModelDefinition } from "@/server/ai/model-registry";
import { createUsageMeter } from "@/server/ai/spending";
import { getDb } from "@/server/db/client";
import { aiUsage, generationJobs, generationRuns, workspaces } from "@/server/db/schema";
import { runJob } from "@/server/jobs/runner";
import { enqueueGeneration, getJob } from "@/server/jobs/service";

const content = { hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] };
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }] }));
const profile = { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [] };
const generate = (workspaceId: string) => generateContent({ workspaceId, profile, format: "caption", topic: "meal prep", language: "en", correlationId: randomUUID(), requestKey: randomUUID() });

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "limits", slug: `limits-${id}` });
  return id;
}

/** Other files may leave unfinished runs, which count towards the global cap. */
const idle = () => getDb().update(generationRuns).set({ status: "failed" }).where(eq(generationRuns.status, "running"));

// A stand-in video provider that exists only in tests: fal.ai is not integrated.
const catalog: ModelDefinition[] = [{ provider: "test-video-provider", modelId: "test-video", capabilities: ["video-generation"], inputs: ["text"], outputs: ["video"], limits: {}, qualityRank: 1, status: "available" }];
function video(start: AsyncOperations["start"] = async () => ({ operationId: "op" })) {
  const operations: AsyncOperations = { inputSchema: z.object({}), maxUnits: () => ({ videoSeconds: 10 }), idempotentStart: false, start, check: async () => ({ status: "succeeded", output: {}, units: { videoSeconds: 1 } }) };
  const adapters: Record<string, ProviderAdapter> = { "test-video-provider": { id: "test-video-provider", capabilities: ["video-generation"], operations } };
  const queue = { isConfigured: () => true, dispatch: async () => `run_${randomUUID()}`, cancel: async () => undefined };
  const enqueue = (workspaceId: string) => enqueueGeneration({ workspaceId, kind: "video_generation", input: {}, idempotencyKey: randomUUID(), correlationId: randomUUID() }, { adapters, catalog, queue });
  return { adapters, enqueue };
}
const refused = (status: number) => async () => { throw new AiProviderError({ message: "no", correlationId: "c", stage: "provider_http", httpStatus: status }); };

describe.skipIf(!process.env.TEST_DATABASE_URL)("operational limits", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "gemini-3.8-flash": { input: 1, output: 2 }, "gemini-3.6-flash": { input: 1, output: 2 }, "test-video": { videoSecond: 0.1 } }));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await idle();
    await getDb().delete(generationJobs);
    await getDb().delete(aiUsage);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await idle();
    await getDb().delete(generationJobs);
    await getDb().delete(aiUsage);
  });

  /** Holds provider calls open so that runs stay in flight. */
  function holdProvider() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => { await gate; return ok(); }));
    return release;
  }

  it.each([
    ["one workspace", "AI_MAX_CONCURRENT_PER_WORKSPACE", "workspace", false],
    ["all workspaces", "AI_MAX_CONCURRENT_GENERATIONS", "global", true],
  ])("caps generations in flight for %s", async (_label, name, scope, separate) => {
    vi.stubEnv(name, "2");
    const release = holdProvider();
    const shared = await createWorkspace();
    const ids = await Promise.all(Array.from({ length: 5 }, async () => (separate ? createWorkspace() : shared)));
    let refusals = 0;
    const results = ids.map((id) => generate(id).then(() => "done" as const, (error: unknown) => { refusals += 1; return error; }));
    // Released only after the others were turned away: a late one would find a free place.
    await vi.waitFor(() => { expect(fetch).toHaveBeenCalledTimes(2); expect(refusals).toBe(3); }, { timeout: 4_000 }).finally(release);
    const settled = await Promise.all(results);

    expect(settled.filter((result) => result === "done")).toHaveLength(2);
    for (const error of settled.filter((result) => result !== "done")) {
      expect(error).toBeInstanceOf(AiBusyError);
      expect(error).toMatchObject({ scope });
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["AI_WORKSPACE_DAILY_BUDGET_USD", "AI_WORKSPACE_MONTHLY_BUDGET_USD"])("stops only the workspace that used up %s", async (name) => {
    // One reservation is 1000 x 1 + 1000 x 2 = 3000 micro-dollars; the cap fits two.
    vi.stubEnv(name, "0.007");
    const [spender, other] = [await createWorkspace(), await createWorkspace()];
    const reserve = (workspaceId: string) => createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "gemini", model: "gemini-3.8-flash", bound: { inputTokens: 1000, outputTokens: 1000 } });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => reserve(spender)));

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { reason: "workspace_exhausted" } });
    await expect(reserve(other)).resolves.toBeTypeOf("function");
  });

  it("gives the budget back when a reservation is released", async () => {
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.003");
    const workspaceId = await createWorkspace();
    const reserve = () => createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "gemini", model: "gemini-3.8-flash", bound: { inputTokens: 1000, outputTokens: 1000 } });
    const settle = await reserve();
    await expect(reserve()).rejects.toMatchObject({ reason: "workspace_exhausted" });
    await settle({ kind: "none" });
    await expect(reserve()).resolves.toBeTypeOf("function");
  });

  it("applies the configured daily generation limit", async () => {
    vi.stubEnv("AI_DAILY_GENERATION_LIMIT", "1");
    const workspaceId = await createWorkspace();
    await generate(workspaceId);
    await expect(generate(workspaceId)).rejects.toThrow("daily AI generation limit");
  });

  it("rejects new jobs when the provider's queue is full, and releases nothing it did not hold", async () => {
    vi.stubEnv("AI_MAX_ACTIVE_JOBS", "2");
    const { enqueue } = video();
    const ids = await Promise.all(Array.from({ length: 5 }, createWorkspace));
    const results = await Promise.allSettled(ids.map(enqueue));

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { reason: "busy" } });
    expect(await getDb().select().from(aiUsage)).toHaveLength(2);
  });

  it("stops taking video jobs after repeated outages while text generation keeps working", async () => {
    const { adapters, enqueue } = video(refused(402));
    for (let index = 0; index < 3; index += 1) {
      const workspaceId = await createWorkspace();
      const job = await enqueue(workspaceId);
      await runJob(job.id, workspaceId, { token: "t", sleep: async () => undefined, adapters });
      expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "failed", errorCategory: "provider_http_402" });
    }
    const workspaceId = await createWorkspace();

    await expect(enqueue(workspaceId)).rejects.toMatchObject({ reason: "provider_unavailable" });
    // Refused starts were released, so nothing is held against anyone.
    expect((await getDb().select().from(aiUsage)).map((row) => [row.outcome, row.costMicros])).toEqual(Array(3).fill(["not_billed", 0]));
    await expect(generate(workspaceId)).resolves.toHaveProperty("runId");

    // Old failures stop counting.
    await getDb().update(generationJobs).set({ finishedAt: new Date(Date.now() - 6 * 60_000) }).where(eq(generationJobs.status, "failed"));
    await expect(enqueue(workspaceId)).resolves.toMatchObject({ status: "queued" });
  });
});
