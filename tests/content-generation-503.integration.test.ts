import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import { generateContentAction } from "@/features/drafts/actions";
import { idleActionState } from "@/features/forms/action-state";
import { getDb } from "@/server/db/client";
import { creatorProfiles, generationRuns, workspaces } from "@/server/db/schema";

describe.skipIf(!process.env.TEST_DATABASE_URL)("content generation during a provider outage", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("tries both models, tells the user it was a 503 and records the failed run", async () => {
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const fetch = vi.fn(async (_url: string) => new Response(JSON.stringify({ error: { code: 503, status: "UNAVAILABLE", message: "private detail" } }), { status: 503, headers: { "retry-after": "60" } }));
    vi.stubGlobal("fetch", fetch);
    const id = randomUUID();
    await getDb().insert(workspaces).values({ id, name: "outage", slug: `outage-${id}` });
    await getDb().insert(creatorProfiles).values({ workspaceId: id, niche: "food", language: "English" });
    context.workspaceId = id;
    const data = new FormData();
    Object.entries({ topic: "breakfast", format: "caption", language: "uz", sourceIdeaId: "", requestKey: randomUUID() }).forEach(([name, value]) => data.set(name, value));

    const state = await generateContentAction(idleActionState, data);

    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(/overloaded.*HTTP 503, UNAVAILABLE.*Reference: /) });
    expect(state.message).not.toContain("private detail");
    expect(fetch).toHaveBeenCalledTimes(2);
    const [run] = await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, id));
    expect(run).toMatchObject({ status: "failed", errorCategory: "provider_http_503", model: "gemini-3.6-flash", metadata: { routing: { fallback: { httpStatus: 503 } } } });
  });
});
