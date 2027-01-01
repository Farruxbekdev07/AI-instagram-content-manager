import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const trim = vi.hoisted(() => vi.fn());
vi.mock("@/server/reels/trim", () => ({ trimVideo: trim }));

import { getDb } from "@/server/db/client";
import { videoAssets, workspaces } from "@/server/db/schema";
import { madeWithAi } from "@/server/publishing/service";
import { ReelError } from "@/server/reels/format";
import { deleteVideoAsset } from "@/server/video-cleanup";
import { abandonVideoEdit, listVideoEdits, runVideoEdit, startVideoEdit } from "@/server/video-edit";
import { WORKSPACE_STORAGE_LIMIT_BYTES } from "@/server/video-repository";

const range = { start: 1, end: 4 };
const fakeQueue = () => ({ isConfigured: () => true, dispatch: vi.fn(async () => "run_1") });

describe.skipIf(!process.env.TEST_DATABASE_URL)("trimmed copies", () => {
  let queue: ReturnType<typeof fakeQueue>;
  let objects: Map<string, number>;
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(() => {
    for (const [name, value] of Object.entries({ S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" })) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    queue = fakeQueue();
    objects = new Map();
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
      const { hostname, pathname } = new URL(input);
      if (hostname !== "storage.test") throw new Error(`Unexpected host ${hostname}`);
      if (init.method === "PUT") return objects.set(pathname, (init.body as Uint8Array).byteLength) && new Response(null, { status: 200 });
      if (init.method === "DELETE") return new Response(null, { status: objects.delete(pathname) ? 204 : 404 });
      return new Response("source", { status: 200 });
    }));
    trim.mockReset().mockImplementation(async (_source: unknown, _trim: unknown, dir: string) => {
      await writeFile(path.join(dir, "trimmed.mp4"), "trimmed video");
      return { file: "trimmed.mp4", seconds: 3, width: 1080, height: 1920 };
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function newVideo(change: Partial<typeof videoAssets.$inferInsert> = {}) {
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "edit", slug: `edit-${workspaceId}` });
    const [asset] = await getDb().insert(videoAssets).values({ workspaceId, storageKey: `k/${randomUUID()}`, originalFileName: "my clip.webm", contentType: "video/webm", sizeBytes: 1000, status: "uploaded", metadata: { source: "reel", post: { title: "Zumrad", caption: "Salom", hashtags: ["#ertak"] } }, ...change }).returning();
    return { workspaceId, assetId: asset.id, original: asset };
  }
  const row = async (id: string) => (await getDb().select().from(videoAssets).where(eq(videoAssets.id, id)))[0];

  it("adds a trimmed copy to the library and leaves the original alone", async () => {
    const { workspaceId, assetId, original } = await newVideo();
    const id = await startVideoEdit({ workspaceId, assetId, trim: range }, queue);
    expect(queue.dispatch).toHaveBeenCalledWith({ id, workspaceId });
    expect(await listVideoEdits(workspaceId, assetId)).toEqual([{ id, status: "processing", message: null }]);
    expect(await runVideoEdit(id, workspaceId)).toBe("finished");
    expect(trim.mock.calls[0].slice(0, 2)).toEqual([{ file: "source", contentType: "video/webm" }, range]);
    const copy = await row(id);
    expect(copy).toMatchObject({ status: "uploaded", contentType: "video/mp4", originalFileName: "my clip-trimmed.mp4", sizeBytes: 13, durationSeconds: 3, width: 1080, height: 1920 });
    expect(copy.metadata).toMatchObject({ post: { title: "Zumrad (trimmed)", caption: "Salom", hashtags: ["#ertak"] } });
    // A copy of an AI video is still declared as one, also when copied again.
    expect(madeWithAi(copy)).toBe(true);
    expect([...objects.keys()]).toEqual([`/private/${copy.storageKey}`]);
    expect(await row(assetId)).toEqual(original);
    expect(await listVideoEdits(workspaceId, assetId)).toEqual([{ id, status: "done", message: null }]);
    expect(await runVideoEdit(id, workspaceId)).toBe("gone");
  });

  it("makes one video at a time within the storage limit, for the owner's own finished videos", async () => {
    const { workspaceId, assetId } = await newVideo({ metadata: {} });
    const other = await newVideo();
    await expect(startVideoEdit({ workspaceId: other.workspaceId, assetId, trim: range }, queue)).rejects.toThrow("Video not found");
    const results = await Promise.allSettled([1, 2, 3].map(() => startVideoEdit({ workspaceId, assetId, trim: range }, queue)));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const [edit] = await listVideoEdits(workspaceId, assetId);
    expect(madeWithAi(await row(edit.id))).toBe(false);
    await expect(startVideoEdit({ workspaceId, assetId: edit.id, trim: range }, queue)).rejects.toThrow("Video not found");
    expect(await listVideoEdits(other.workspaceId, assetId)).toEqual([]);

    for (let used = 0; used + 2_000_000_000 < WORKSPACE_STORAGE_LIMIT_BYTES; used += 2_000_000_000) await getDb().insert(videoAssets).values({ workspaceId: other.workspaceId, storageKey: `k/${randomUUID()}`, originalFileName: "big.mp4", contentType: "video/mp4", sizeBytes: 2_000_000_000, status: "uploaded" });
    await getDb().update(videoAssets).set({ sizeBytes: 1_400_000_000 }).where(eq(videoAssets.id, other.assetId));
    await expect(startVideoEdit({ workspaceId: other.workspaceId, assetId: other.assetId, trim: range }, queue)).rejects.toThrow("storage is full");
  });

  it("can be canceled by deleting it, even while the file is being stored", async () => {
    const { workspaceId, assetId } = await newVideo();
    const id = await startVideoEdit({ workspaceId, assetId, trim: range }, queue);
    trim.mockImplementationOnce(async (_source: unknown, _trim: unknown, dir: string) => {
      await deleteVideoAsset(workspaceId, id);
      await writeFile(path.join(dir, "trimmed.mp4"), "x");
      return { file: "trimmed.mp4", seconds: 3, width: 2, height: 2 };
    });
    expect(await runVideoEdit(id, workspaceId)).toBe("gone");
    expect(objects.size).toBe(0);
    expect(await listVideoEdits(workspaceId, assetId)).toEqual([]);
    // The workspace is free for the next one.
    await startVideoEdit({ workspaceId, assetId, trim: range }, queue);
  });

  it("explains failures, retries outages and frees the space", async () => {
    const { workspaceId, assetId } = await newVideo();
    const attempt = async () => { const id = await startVideoEdit({ workspaceId, assetId, trim: range }, queue); return { id, run: () => runVideoEdit(id, workspaceId) }; };
    const latest = async () => (await listVideoEdits(workspaceId, assetId))[0];

    const first = await attempt();
    trim.mockRejectedValueOnce(new ReelError("empty_range"));
    await first.run();
    expect(await latest()).toMatchObject({ status: "failed", message: expect.stringContaining("ends before") });
    expect((await row(first.id)).sizeBytes).toBe(1);

    const second = await attempt();
    trim.mockRejectedValueOnce(new Error("disk"));
    await expect(second.run()).rejects.toThrow("disk");
    expect((await latest()).status).toBe("processing");
    await second.run();
    expect((await latest()).status).toBe("done");

    const third = await attempt();
    await abandonVideoEdit(third.id, workspaceId);
    expect((await latest()).status).toBe("failed");

    queue.dispatch.mockRejectedValueOnce(new Error("down"));
    await expect(attempt()).rejects.toThrow("could not be started");

    const stuck = await attempt();
    await getDb().update(videoAssets).set({ createdAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(videoAssets.id, stuck.id));
    await listVideoEdits(workspaceId, assetId);
    expect(await row(stuck.id)).toMatchObject({ status: "failed", processingError: "timed_out" });
  });
});
