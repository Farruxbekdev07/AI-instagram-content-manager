import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { generationRuns } from "@/server/db/schema";

const mocks = vi.hoisted(() => ({
  resolveWorkspaceContext: vi.fn(),
  getDb: vi.fn(),
  restoreDraftRevision: vi.fn(),
  revalidatePath: vi.fn(),
  inserted: vi.fn(),
  runRows: [] as Array<{ id: string }>,
}));

vi.mock("@/server/rate-limit", () => ({ consumeRateLimit: async () => true, RATE_LIMITED_MESSAGE: "slow down" }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: mocks.resolveWorkspaceContext }));
vi.mock("@/server/db/client", () => ({ getDb: mocks.getDb }));
// The brand of a generation has its own tests, with a real database.
vi.mock("@/server/brands", async (original) => ({ ...(await original<typeof import("@/server/brands")>()), brandOf: async () => null }));
vi.mock("@/server/content-repository", () => ({
  DrizzleContentRepository: class {
    restoreDraftRevision(...args: unknown[]) { return mocks.restoreDraftRevision(...args); }
  },
}));

import { saveGeneratedIdeaAction } from "@/features/ideas/actions";
import { restoreDraftRevisionAction } from "@/features/drafts/actions";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";
const draftId = "00000000-0000-4000-8000-000000000003";
const revisionId = "00000000-0000-4000-8000-000000000004";

function generatedIdea() {
  return {
    generationRunId: runId,
    title: "A useful creator idea",
    description: "A practical explanation for creators.",
    targetAudience: "New Instagram creators",
    contentFormat: "reel",
    hook: "Stop making this common mistake",
    angle: "A simple step-by-step approach",
    outline: ["Explain the problem", "Show the solution"],
    callToAction: "Save this for later",
    rationale: "Useful and actionable for beginners",
  };
}

function formData(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("workspace-protected server actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveWorkspaceContext.mockResolvedValue({ workspace: { id: workspaceId } });
    mocks.runRows = [{ id: runId }];
    const db = {
      select: () => ({
        from: () => ({
          where: (condition: unknown) => ({
            limit: async () => {
              const query = new PgDialect().sqlToQuery(condition as never);
              return query.params.includes(workspaceId) ? mocks.runRows : [];
            },
          }),
        }),
      }),
      // Inside the save transaction: no earlier copy of the idea and no profile.
      transaction: async (operation: (tx: unknown) => unknown) => operation({
        execute: async () => undefined,
        select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
        insert: () => ({ values: (values: unknown) => { mocks.inserted(values); return { returning: async () => [{ id: draftId }] }; } }),
      }),
    };
    mocks.getDb.mockReturnValue(db);
  });

  it("does not save a generated idea when its generation run belongs to another workspace", async () => {
    mocks.runRows = [];
    await saveGeneratedIdeaAction(formData({ idea: JSON.stringify(generatedIdea()) }));

    expect(mocks.inserted).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("requires the generation run to be workspace-scoped and saves only after it is verified", async () => {
    await saveGeneratedIdeaAction(formData({ idea: JSON.stringify(generatedIdea()) }));

    expect(mocks.inserted).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId,
      generationRunId: runId,
      title: "A useful creator idea",
    }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ideas");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("ignores malformed generated-idea payloads before database access", async () => {
    await saveGeneratedIdeaAction(formData({ idea: "{not-json" }));
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it("rejects invalid revision identifiers before resolving a workspace", async () => {
    await restoreDraftRevisionAction(formData({ draftId: "bad-id", revisionId }));
    expect(mocks.resolveWorkspaceContext).not.toHaveBeenCalled();
    expect(mocks.restoreDraftRevision).not.toHaveBeenCalled();
  });

  it("restores a revision only through the current workspace-scoped repository call", async () => {
    await restoreDraftRevisionAction(formData({ draftId, revisionId }));

    expect(mocks.restoreDraftRevision).toHaveBeenCalledWith(workspaceId, draftId, revisionId);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/drafts");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/drafts/${draftId}`);
  });
});
