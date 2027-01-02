import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateContent } from "@/server/ai/content-generator";
import { AiBudgetError, AiDuplicateUsageError, createUsageMeter, settleUsage } from "@/server/ai/spending";
import { getDb } from "@/server/db/client";
import { aiUsage, aiUsageUnits, generationRuns, workspaces } from "@/server/db/schema";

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
    expect(await run(workspaceId)).toMatchObject({ status: "failed", errorCategory: "budget_exhausted" });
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
    const results = await Promise.allSettled(ids.map((workspaceId) => createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "gemini", model: "test-primary", bound: { inputTokens: 1000, outputTokens: 1000 } })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    const rows = await getDb().select().from(aiUsage);
    expect(rows.reduce((total, row) => total + (row.costMicros ?? 0), 0)).toBe(9000);
  });

  it("refuses to reserve the same call twice", async () => {
    const workspaceId = await createWorkspace();
    const { meter } = createUsageMeter({ workspaceId, runId: randomUUID() });
    const call = { provider: "gemini", model: "test-primary", bound: { inputTokens: 10, outputTokens: 10 }, operationKey: "call:1" };
    await meter.reserve(call);
    await expect(meter.reserve(call)).rejects.toBeInstanceOf(AiDuplicateUsageError);
    expect(await usage(workspaceId)).toHaveLength(1);
  });

  it("meters non-token units, settles once and releases", async () => {
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "10");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-video": { videoSecond: 0.1, image: 0.04 } }));
    const workspaceId = await createWorkspace();
    const { meter, summary } = createUsageMeter({ workspaceId, runId: randomUUID() });
    const call = { provider: "other", model: "test-video" };
    const settle = await meter.reserve({ ...call, bound: { videoSeconds: 10, images: 1 } });
    const [held] = await usage(workspaceId);
    expect(held).toMatchObject({ costMicros: 1_040_000, outcome: "reserved" });

    // The price in force at reservation applies, even if the setting changes before settlement.
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-video": { videoSecond: 9 } }));
    await settle({ kind: "actual", units: { videoSeconds: 4 } });
    await settle({ kind: "actual", units: { videoSeconds: 4 } });
    expect(await settleUsage({ workspaceId, id: held.id, usage: { kind: "none" } })).toMatchObject({ applied: false });
    expect(await usage(workspaceId)).toMatchObject([{ costMicros: 400_000, outcome: "billed" }]);
    expect(summary().estimatedCost).toBe("0.400000");
    const units = await getDb().select().from(aiUsageUnits).where(eq(aiUsageUnits.usageId, held.id));
    expect(units.map((row) => [row.unit, row.quantity]).sort()).toEqual([["images", 0], ["videoSeconds", 4]]);

    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-video": { videoSecond: 0.1 } }));
    const release = await meter.reserve({ ...call, bound: { videoSeconds: 10 } });
    await release({ kind: "none" });
    expect((await usage(workspaceId)).map((row) => row.costMicros).sort()).toEqual([0, 400_000]);
  });

  it("does not let another workspace settle a reservation", async () => {
    const workspaceId = await createWorkspace();
    await createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "gemini", model: "test-primary", bound: { inputTokens: 10 } });
    const [held] = await usage(workspaceId);
    expect(await settleUsage({ workspaceId: await createWorkspace(), id: held.id, usage: { kind: "none" } })).toMatchObject({ applied: false });
    expect(await usage(workspaceId)).toMatchObject([{ outcome: "reserved" }]);
  });

  it("fails closed when a billed unit has no price", async () => {
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "10");
    const { meter } = createUsageMeter({ workspaceId: await createWorkspace(), runId: randomUUID() });
    await expect(meter.reserve({ provider: "gemini", model: "test-primary", bound: { inputTokens: 1, images: 1 } })).rejects.toBeInstanceOf(AiBudgetError);
  });

  it("records the route, fallback, prompt version and quality status on the run", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(answer("not json")).mockResolvedValueOnce(answer(JSON.stringify(content))));
    const workspaceId = await createWorkspace();
    await generate(workspaceId);
    expect(await run(workspaceId)).toMatchObject({
      status: "succeeded", provider: "gemini", model: "test-fallback", promptVersion: "content-v2", outputSchemaVersion: "m2-v1",
      metadata: { routing: { mode: "auto", reason: "operator_configured", selected: "gemini:test-fallback", fallback: { from: "gemini:test-primary", errorStage: "json_parse", downgrade: "unknown" } }, quality: { semantic: "evaluated", results: [{ id: "content-rules", version: "2", method: "heuristic" }] } },
    });
  });

  it("stores unit prices exactly and keeps fractional quantities", async () => {
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-audio": { audioSecond: 0.000123456789, character: 0.0000003, image: 0.1 } }));
    const workspaceId = await createWorkspace();
    const { meter } = createUsageMeter({ workspaceId, runId: randomUUID() });
    await meter.reserve({ provider: "other", model: "test-audio", bound: { audioSeconds: 12.345, characters: 1_000_001, images: 3 } });
    const [held] = await usage(workspaceId);
    // 12.345 x 123.456789 + 1000001 x 0.3 + 3 x 100000, rounded up once.
    expect(held.costMicros).toBe(601_525);
    const units = await getDb().select().from(aiUsageUnits).where(eq(aiUsageUnits.usageId, held.id));
    expect(units.map((row) => [row.unit, row.quantity, row.unitPriceMicros]).sort()).toEqual([
      ["audioSeconds", 12.345, "123.456789"], ["characters", 1_000_001, "0.300000"], ["images", 3, "100000.000000"],
    ]);
  });

  it("settles from the stored price once, even when callbacks arrive together", async () => {
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-audio": { audioSecond: 0.0000001 } }));
    const workspaceId = await createWorkspace();
    await createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "other", model: "test-audio", bound: { audioSeconds: 100 } });
    const [held] = await usage(workspaceId);
    vi.stubEnv("AI_MODEL_PRICES", "{}");
    const settle = () => settleUsage({ workspaceId, id: held.id, usage: { kind: "actual", units: { audioSeconds: 70.5 } } });
    const results = await Promise.all([settle(), settle(), settle()]);
    expect(results.filter((result) => result.applied)).toHaveLength(1);
    // 70.5 x 0.1 = 7.05 micro-dollars, rounded up.
    expect(await usage(workspaceId)).toMatchObject([{ costMicros: 8, outcome: "billed" }]);
    expect(await settle()).toMatchObject({ applied: false });
    expect(await usage(workspaceId)).toMatchObject([{ costMicros: 8 }]);
  });

  it("allows spending up to exactly the written limit", async () => {
    // 0.000007 USD is 7 micro-dollars; 70 units at 0.1 cost exactly 7.
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "0.000007");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-audio": { audioSecond: 0.0000001 } }));
    const { meter } = createUsageMeter({ workspaceId: await createWorkspace(), runId: randomUUID() });
    const call = { provider: "other", model: "test-audio" };
    await meter.reserve({ ...call, bound: { audioSeconds: 70 } });
    await expect(meter.reserve({ ...call, bound: { audioSeconds: 0.000001 } })).rejects.toBeInstanceOf(AiBudgetError);
  });
});
