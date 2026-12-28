import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import { deleteIdeaAction, saveIdeaAction } from "@/features/ideas/actions";
import { saveVideoPostAction } from "@/features/videos/actions";
import { idleActionState } from "@/features/forms/action-state";
import { getDb } from "@/server/db/client";
import { contentIdeas, videoAssets, workspaces } from "@/server/db/schema";

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "video post test", slug: `post-${id}` });
  context.workspaceId = id;
  return id;
}
const form = (values: Record<string, string>) => { const data = new FormData(); Object.entries(values).forEach(([name, value]) => data.set(name, value)); return data; };
const post = (assetId: string, title = "My reel") => form({ assetId, title, caption: "Salom", hashtags: "food toshkent" });

describe.skipIf(!process.env.TEST_DATABASE_URL)("saving product content", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });

  const addVideo = async (workspaceId: string, status: "uploaded" | "pending") => (await getDb().insert(videoAssets).values({ workspaceId, storageKey: `k/${randomUUID()}`, originalFileName: "a.mp4", contentType: "video/mp4", sizeBytes: 10, status, metadata: { objectIntegrityVerified: true } }).returning())[0];
  const stored = async (id: string) => (await getDb().select().from(videoAssets).where(eq(videoAssets.id, id)))[0].metadata;

  it("keeps post details beside what upload verification recorded", async () => {
    const asset = await addVideo(await createWorkspace(), "uploaded");
    expect((await saveVideoPostAction(idleActionState, post(asset.id))).status).toBe("success");
    expect(await stored(asset.id)).toEqual({ objectIntegrityVerified: true, post: { title: "My reel", caption: "Salom", hashtags: ["#food", "#toshkent"] } });
  });

  it("does not change another workspace's video or an unfinished upload", async () => {
    const owner = await createWorkspace();
    const [finished, pending] = [await addVideo(owner, "uploaded"), await addVideo(owner, "pending")];
    expect((await saveVideoPostAction(idleActionState, post(pending.id))).status).toBe("error");
    await createWorkspace();
    expect((await saveVideoPostAction(idleActionState, post(finished.id, "Stolen"))).status).toBe("error");
    expect(await stored(finished.id)).toEqual({ objectIntegrityVerified: true });
  });

  it("creates, edits and deletes a hand-written idea only in its own workspace", async () => {
    const owner = await createWorkspace();
    const fields = { id: "", title: "Manual", description: "", targetAudience: "", contentFormat: "reel", hook: "", status: "saved" };
    expect((await saveIdeaAction(idleActionState, form(fields))).status).toBe("success");
    const [idea] = await getDb().select().from(contentIdeas).where(eq(contentIdeas.workspaceId, owner));
    expect((await saveIdeaAction(idleActionState, form({ ...fields, id: idea.id, title: "Edited" }))).status).toBe("success");

    await createWorkspace();
    expect((await saveIdeaAction(idleActionState, form({ ...fields, id: idea.id, title: "Taken" }))).status).toBe("error");
    await deleteIdeaAction(idleActionState, form({ id: idea.id }));
    expect((await getDb().select().from(contentIdeas).where(eq(contentIdeas.id, idea.id)))[0].title).toBe("Edited");

    context.workspaceId = owner;
    expect((await deleteIdeaAction(idleActionState, form({ id: idea.id }))).status).toBe("success");
    expect(await getDb().select().from(contentIdeas).where(eq(contentIdeas.id, idea.id))).toHaveLength(0);
  });
});
