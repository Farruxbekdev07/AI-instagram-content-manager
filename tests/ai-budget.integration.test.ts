import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateContent } from "@/server/ai/content-generator";
import { AiBudgetError, createUsageMeter } from "@/server/ai/spending";
import { getDb } from "@/server/db/client";
import { aiUsage, generationRuns, workspaces } from "@/server/db/schema";

const profile = { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [] };
const content = { hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] };
const usageMetadata = { promptTokenCount: 1000, candidatesTokenCount: 2000 };
const answer = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata }));
const prices = JSON.stringify({ "test-primary": { input: 1, output: 2 }, "test-fallback": { input: 1, output: 2 } });

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "budget", slug: `budget-${id}` });
  return id;
}
const generate = (workspaceId: string) => generateContent({ workspaceId, profile, format: "caption", topic: "meal prep", language: "en", correlationId: randomUUID(), requestKey: randomUUID() });
const usage = (workspaceId: string) => getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId));
const run = async (workspaceId: string) => (await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId)))[0];

// The global limit is shared, so these run in one file and clear the ledger between tests.
describe.skipIf(!process.env.TEST_DATABASE_URL)("global AI budget", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL", "test-primary");
    vi.stubEnv("AI_FALLBACK_MODEL", "test-fallback");
    vi.stubEnv("AI_MODEL_PRICES", prices);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => answer(JSON.stringify(content))));
    await getDb().delete(aiUsage);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await getDb().delete(aiUsage);
  });

  it("records actual tokens and cost", async () => {
    const workspaceId = await createWorkspace();
    await generate(workspaceId);
    expect(await usage(workspaceId)).toMatchObject([{ model: "test-primary", inputTokens: 1000, outputTokens: 2000, costMicros: 5000, outcome: "billed" }]);
    expect(await run(workspaceId)).toMatchObject({ inputTokens: 1000, outputTokens: 2000, estimatedCost: "0.005000" });
  });

  it("keeps the provider cost of a failed generation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer("not json")));
    const workspaceId = await createWorkspace();
    await expect(generate(workspaceId)).rejects.toThrow();
    expect((await usage(workspaceId)).map((row) => row.costMicros)).toEqual([5000, 5000]);
    expect(await run(workspaceId)).toMatchObject({ status: "failed", estimatedCost: "0.010000" });
  });

  it("blocks without calling the provider once the limit is reached", async () => {
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "0");
    const workspaceId = await createWorkspace();
    await expect(generate(workspaceId)).rejects.toBeInstanceOf(AiBudgetError);
    expect(fetch).not.toHaveBeenCalled();
    expect(await run(workspaceId)).toMatchObject({ status: "failed", errorCategory: "AiBudgetError" });
  });

  it.each([["AI_GLOBAL_DAILY_BUDGET_USD", "ten"], ["AI_GLOBAL_MONTHLY_BUDGET_USD", "-1"]])("fails closed on an invalid %s", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(generate(await createWorkspace())).rejects.toBeInstanceOf(AiBudgetError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails closed when a limit is set but a model has no price", async () => {
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "10");
    vi.stubEnv("AI_MODEL_PRICES", "{}");
    await expect(generate(await createWorkspace())).rejects.toBeInstanceOf(AiBudgetError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("counts reservations so concurrent calls from different workspaces cannot overshoot", async () => {
    // Each reservation is 1000 x 1 + 1000 x 2 = 3000 micro-dollars; the limit fits three.
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "0.01");
    const ids = await Promise.all(Array.from({ length: 8 }, () => createWorkspace()));
    const results = await Promise.allSettled(ids.map((workspaceId) => createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ model: "test-primary", inputTokenBound: 1000, maxOutputTokens: 1000 })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    const rows = await getDb().select().from(aiUsage);
    expect(rows.reduce((total, row) => total + (row.costMicros ?? 0), 0)).toBe(9000);
  });
});
