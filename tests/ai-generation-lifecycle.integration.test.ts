import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDuplicateRequestError, AiQuotaError, AiRateLimitError, generateContent } from "@/server/ai/content-generator";
import { ABANDONED_RUN_CATEGORY, STALE_RUN_AFTER_MS } from "@/server/ai/generation-limits";
import { getDb } from "@/server/db/client";
import { generationRuns, workspaces } from "@/server/db/schema";
import { listGenerationRuns } from "@/server/generation-repository";

const content = { hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] };
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }] }));
const profile = { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [] };
const generate = (workspaceId: string, requestKey: string = randomUUID()) =>
  generateContent({ workspaceId, profile, format: "caption", topic: "meal prep", language: "en", correlationId: randomUUID(), requestKey });
const runs = (workspaceId: string) => getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId)).orderBy(asc(generationRuns.createdAt));

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "ai test", slug: `ai-${id}` });
  return id;
}

async function seed(workspaceId: string, total: number, status: "running" | "succeeded" | "failed", ageMs: number) {
  await getDb().insert(generationRuns).values(Array.from({ length: total }, () => ({ workspaceId, taskType: "content_caption", provider: "gemini", model: "m", promptVersion: "v", outputSchemaVersion: "v", status, createdAt: new Date(Date.now() - ageMs) })));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("AI generation lifecycle", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("records success and rejects the same request key again", async () => {
    const workspaceId = await createWorkspace();
    const requestKey = randomUUID();
    await generate(workspaceId, requestKey);
    await expect(generate(workspaceId, requestKey)).rejects.toBeInstanceOf(AiDuplicateRequestError);
    expect(await runs(workspaceId)).toMatchObject([{ status: "succeeded" }]);
  });

  it("records a provider failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
    const workspaceId = await createWorkspace();
    await expect(generate(workspaceId)).rejects.toThrow();
    expect(await runs(workspaceId)).toMatchObject([{ status: "failed", errorCategory: "provider_http_400" }]);
  });

  it("fails stale running records without charging them", async () => {
    const workspaceId = await createWorkspace();
    await seed(workspaceId, 20, "running", STALE_RUN_AFTER_MS + 1_000);
    await generate(workspaceId);
    const all = await runs(workspaceId);
    expect(all.filter((run) => run.status === "failed" && run.errorCategory === ABANDONED_RUN_CATEGORY)).toHaveLength(20);
    expect(all.at(-1)?.status).toBe("succeeded");
  });

  it("charges finished and in-flight runs, but not failed ones", async () => {
    const workspaceId = await createWorkspace();
    const hour = 60 * 60_000;
    await seed(workspaceId, 19, "succeeded", hour);
    await seed(workspaceId, 30, "failed", hour);
    await generate(workspaceId);
    await expect(generate(workspaceId)).rejects.toBeInstanceOf(AiQuotaError);
  });

  it("limits bursts of attempts even when they all fail", async () => {
    const workspaceId = await createWorkspace();
    await seed(workspaceId, 10, "failed", 60_000);
    await expect(generate(workspaceId)).rejects.toBeInstanceOf(AiRateLimitError);
  });

  it("limits attempts per day", async () => {
    const workspaceId = await createWorkspace();
    await seed(workspaceId, 60, "failed", 60 * 60_000);
    await expect(generate(workspaceId)).rejects.toBeInstanceOf(AiRateLimitError);
  });

  it("closes stale runs when the history is read, only for that workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    await seed(workspaceId, 1, "running", STALE_RUN_AFTER_MS + 1_000);
    await seed(other, 1, "running", STALE_RUN_AFTER_MS + 1_000);
    expect(await listGenerationRuns(workspaceId)).toMatchObject([{ status: "failed" }]);
    expect(await runs(other)).toMatchObject([{ status: "running" }]);
  });

  it("does not let concurrent requests pass the daily limit", async () => {
    const workspaceId = await createWorkspace();
    await seed(workspaceId, 18, "succeeded", 60 * 60_000); // outside the burst window
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => generate(workspaceId)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(await runs(workspaceId)).toHaveLength(20);
  });
});
