import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import GenerationHistoryPage from "@/app/(app)/history/page";
import { generateContentAction } from "@/features/drafts/actions";
import { idleActionState } from "@/features/forms/action-state";
import { register } from "@/instrumentation";
import { createUsageMeter, reportAiConfig } from "@/server/ai/spending";
import { getDb } from "@/server/db/client";
import { aiUsage, creatorProfiles, generationRuns, workspaces } from "@/server/db/schema";

const BUDGETS = ["AI_GLOBAL_DAILY_BUDGET_USD", "AI_GLOBAL_MONTHLY_BUDGET_USD", "AI_WORKSPACE_DAILY_BUDGET_USD", "AI_WORKSPACE_MONTHLY_BUDGET_USD"] as const;
const sheet = { input: 1.5, output: 7.5 };
const PRICES = { "gemini-3.8-flash": sheet, "gemini-3.6-flash": sheet };
const content = { hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] };
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 100 } }));
const prices = (value: unknown) => vi.stubEnv("AI_MODEL_PRICES", typeof value === "string" ? value : JSON.stringify(value));
const call = (workspaceId: string, model = "gemini-3.8-flash") => createUsageMeter({ workspaceId, runId: randomUUID() }).meter.reserve({ provider: "gemini", model, bound: { inputTokens: 100, outputTokens: 100 } });
const misconfigured = { name: "AiBudgetError", reason: "misconfigured" };

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "config", slug: `config-${id}` });
  await getDb().insert(creatorProfiles).values({ workspaceId: id, niche: "food", language: "English" });
  context.workspaceId = id;
  return id;
}

async function submit() {
  const data = new FormData();
  Object.entries({ topic: "breakfast", format: "caption", language: "uz", sourceIdeaId: "", requestKey: randomUUID() }).forEach(([name, value]) => data.set(name, value));
  return generateContentAction(idleActionState, data);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("AI spending configuration", () => {
  const fetch = vi.fn(async (_url: string) => ok());
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    for (const name of BUDGETS) vi.stubEnv(name, "100");
    prices(PRICES);
    fetch.mockClear();
    fetch.mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetch);
    await getDb().delete(aiUsage);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await getDb().delete(aiUsage);
  });

  it("generates with four budgets and both model prices", async () => {
    const id = await createWorkspace();
    expect(reportAiConfig()).toEqual([]);
    await expect(submit()).resolves.toMatchObject({ status: "success" });
    expect(await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, id))).toMatchObject([{ outcome: "billed", costMicros: 900 }]);
  });

  describe.each(BUDGETS)("%s", (name) => {
    it.each([["missing", undefined], ["empty", ""], ["blank", "  "], ["negative", "-1"], ["malformed", "ten"], ["infinite", "Infinity"]])("blocks generation when %s", async (_label, value) => {
      vi.stubEnv(name, value);
      const id = await createWorkspace();
      expect(reportAiConfig()).toContain(name);
      await expect(call(id)).rejects.toMatchObject(misconfigured);
    });

    it("accepts 0 as a deliberate stop", async () => {
      vi.stubEnv(name, "0");
      const id = await createWorkspace();
      expect(reportAiConfig()).toEqual([]);
      await expect(call(id)).rejects.toMatchObject({ reason: name.includes("WORKSPACE") ? "workspace_exhausted" : "exhausted" });
    });
  });

  it("never reaches the provider without budgets, and says why in history", async () => {
    for (const name of BUDGETS) vi.stubEnv(name, "");
    await createWorkspace();
    await expect(submit()).resolves.toMatchObject({ status: "error", message: expect.stringContaining("temporarily unavailable") });
    expect(fetch).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(await GenerationHistoryPage())).toContain("AI spending limits are not configured on the server");
  });

  it.each([undefined, "", "staging"])("requires budgets when NODE_ENV is %s", async (value) => {
    vi.stubEnv("NODE_ENV", value);
    vi.stubEnv(BUDGETS[0], "");
    await expect(call(await createWorkspace())).rejects.toMatchObject(misconfigured);
  });

  it.each(["development", "test"])("stays usable without budgets in %s", async (value) => {
    vi.stubEnv("NODE_ENV", value);
    for (const name of BUDGETS) vi.stubEnv(name, "");
    prices("");
    await expect(call(await createWorkspace())).resolves.toBeTypeOf("function");
  });

  it.each([
    ["missing", ""],
    ["zero", { ...PRICES, "gemini-3.8-flash": { input: 0, output: 7.5 } }],
    ["zero on the fallback", { ...PRICES, "gemini-3.6-flash": { input: 1.5, output: 0 } }],
    ["negative", { ...PRICES, "gemini-3.8-flash": { input: -1, output: 7.5 } }],
    ["a string", { ...PRICES, "gemini-3.8-flash": { input: "1.5", output: 7.5 } }],
    ["not JSON", "{oops"],
    ["not an object", "[]"],
    ["an unknown field", { ...PRICES, "gemini-3.8-flash": { ...sheet, outptu: 1 } }],
    ["missing for the fallback", { "gemini-3.8-flash": sheet }],
    ["missing for the primary", { "gemini-3.6-flash": sheet }],
    ["without an output price", { ...PRICES, "gemini-3.6-flash": { input: 1.5 } }],
  ])("refuses every call when prices are %s", async (_label, value) => {
    prices(value);
    const id = await createWorkspace();
    expect(reportAiConfig().join()).toContain("AI_MODEL_PRICES");
    await expect(call(id)).rejects.toMatchObject(misconfigured);
    await expect(submit()).resolves.toMatchObject({ status: "error" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks for a fallback price only while a fallback is enabled", async () => {
    vi.stubEnv("AI_FALLBACK_MODEL", "none");
    prices({ "gemini-3.8-flash": sheet });
    await expect(call(await createWorkspace())).resolves.toBeTypeOf("function");
  });

  it("requires a price for a model named by the operator", async () => {
    vi.stubEnv("AI_MODEL", "gemini-next");
    expect(reportAiConfig()).toEqual(["AI_MODEL_PRICES:gemini-next"]);
    prices({ ...PRICES, "gemini-next": sheet });
    expect(reportAiConfig()).toEqual([]);
  });

  it("still settles a reservation after the settings break", async () => {
    const id = await createWorkspace();
    const settle = await call(id);
    for (const name of BUDGETS) vi.stubEnv(name, "");
    prices("{oops");
    await settle({ kind: "actual", units: { inputTokens: 100, outputTokens: 100 } });
    // Unpriceable usage keeps the reserved amount counted.
    expect(await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, id))).toMatchObject([{ outcome: "billed", costMicros: 900 }]);
  });

  it("reports bad settings at server start, only in the Node runtime", async () => {
    vi.stubEnv(BUDGETS[2], "");
    const error = vi.mocked(console.error);
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(error).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('"settings":"AI_WORKSPACE_DAILY_BUDGET_USD"'));
  });

  it("explains HTTP 402 in the generation form and in history", async () => {
    fetch.mockImplementation(async () => new Response(JSON.stringify({ error: { code: 402, message: "private detail" } }), { status: 402 }));
    const id = await createWorkspace();
    const state = await submit();
    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(/credits are used up.*HTTP 402/) });
    expect(state.message).not.toContain("private detail");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, id)))[0].errorCategory).toBe("provider_http_402");
    expect(renderToStaticMarkup(await GenerationHistoryPage())).toContain("AI provider credits are used up");
  });

  it.each([
    ["budget_exhausted", "AI spending limit reached"],
    ["AiBudgetError", "AI spending limit reached"],
    ["budget_workspace_exhausted", "Workspace AI spending limit reached"],
    ["provider_http_503", "AI provider was unavailable"],
  ])("shows %s in history", async (errorCategory, text) => {
    const id = await createWorkspace();
    await getDb().insert(generationRuns).values({ workspaceId: id, taskType: "content_caption", provider: "gemini", model: "m", promptVersion: "p", outputSchemaVersion: "o", status: "failed", errorCategory });
    expect(renderToStaticMarkup(await GenerationHistoryPage())).toContain(text);
  });

  it("gives a hung request one attempt per model, as documented", async () => {
    vi.stubEnv("AI_GENERATION_DEADLINE_MS", "5000");
    fetch.mockImplementation(((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason)); })) as never);
    await createWorkspace();
    await expect(submit()).resolves.toMatchObject({ status: "error" });
    expect(fetch.mock.calls.map(([url]) => url.split("/models/")[1])).toEqual(["gemini-3.8-flash:generateContent", "gemini-3.6-flash:generateContent"]);
  }, 20_000);

  it("ships no budget amounts or zero prices, and documents every required variable", () => {
    const example = readFileSync(".env.example", "utf8");
    for (const name of BUDGETS) expect(example).toMatch(new RegExp(`^${name}=$`, "m"));
    expect(example).not.toMatch(/"(input|output)":0[,}]/);
    for (const file of ["docs/OPERATIONS_LIMITS.md", "docs/ARCHITECTURE.md"]) {
      const text = readFileSync(file, "utf8");
      for (const name of [...BUDGETS, "AI_MODEL_PRICES"]) expect(text).toContain(name);
    }
  });
});
