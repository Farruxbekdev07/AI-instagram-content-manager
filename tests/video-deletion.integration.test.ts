import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" as string | null }));
vi.mock("@/server/workspace-context", () => ({
  resolveApiWorkspaceContext: async () => (context.workspaceId ? { workspace: { id: context.workspaceId } } : null),
}));

import { DELETE } from "@/app/api/videos/[assetId]/route";
import { GET as download } from "@/app/api/videos/[assetId]/download/route";
import { POST as upload } from "@/app/api/videos/upload/route";
import { getDb } from "@/server/db/client";
import { videoAssets, workspaces } from "@/server/db/schema";
import { cleanupExpiredVideoUploads } from "@/server/video-cleanup";
import { WORKSPACE_STORAGE_LIMIT_BYTES } from "@/server/video-repository";

const MB = 1024 * 1024;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
let storageStatus = 204;
const storage = vi.fn(async () => new Response(null, { status: storageStatus }));

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "delete test", slug: `delete-${id}` });
  context.workspaceId = id;
  return id;
}

async function createAsset(workspaceId: string, options: { status?: "pending" | "uploaded"; createdAt?: Date; sizeBytes?: number } = {}) {
  const [row] = await getDb().insert(videoAssets).values({
    workspaceId, storageKey: `test/${randomUUID()}`, originalFileName: "clip.mp4", contentType: "video/mp4",
    sizeBytes: options.sizeBytes ?? MB, status: options.status ?? "uploaded", createdAt: options.createdAt ?? hoursAgo(2),
  }).returning();
  return row;
}

const params = (assetId: string) => ({ params: Promise.resolve({ assetId }) });
const remove = (assetId: string) => DELETE(new Request("https://app.test/api/videos/x", { method: "DELETE" }), params(assetId));
const post = (body: unknown) => upload(new Request("https://app.test/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const prepare = () => post({ operation: "prepare", fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: MB });
const find = async (assetId: string) => (await getDb().select().from(videoAssets).where(eq(videoAssets.id, assetId)))[0];
const age = (assetId: string) => getDb().update(videoAssets).set({ createdAt: hoursAgo(2) }).where(eq(videoAssets.id, assetId));

describe.skipIf(!process.env.TEST_DATABASE_URL)("video deletion", () => {
  beforeAll(() => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, S3_ENDPOINT: "https://objects.example.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "test", S3_SECRET_ACCESS_KEY: "test" });
  });
  beforeEach(() => {
    storageStatus = 204;
    storage.mockClear();
    vi.stubGlobal("fetch", storage);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("removes the object and the row, and is safe to repeat", async () => {
    const asset = await createAsset(await createWorkspace());
    expect((await remove(asset.id)).status).toBe(200);
    expect(await find(asset.id)).toBeUndefined();
    expect((await remove(asset.id)).status).toBe(404);
    expect(storage).toHaveBeenCalledTimes(1);
  });

  it("rejects anonymous requests and never touches another workspace's video", async () => {
    const asset = await createAsset(await createWorkspace());
    context.workspaceId = null;
    expect((await remove(asset.id)).status).toBe(401);
    await createWorkspace();
    expect((await remove(asset.id)).status).toBe(404);
    expect(await find(asset.id)).toMatchObject({ status: "uploaded", processingError: null });
    expect(storage).not.toHaveBeenCalled();
  });

  it("releases quota once the row is removed", async () => {
    const workspaceId = await createWorkspace();
    let last = "";
    for (let used = 0; used < WORKSPACE_STORAGE_LIMIT_BYTES; used += 1024 * MB) last = (await createAsset(workspaceId, { sizeBytes: 1024 * MB })).id;
    expect((await prepare()).status).toBe(409);
    expect((await remove(last)).status).toBe(200);
    expect((await prepare()).status).toBe(200);
  });

  it("keeps a pending upload counted until its signed URL can no longer be used", async () => {
    const workspaceId = await createWorkspace();
    const { assetId } = await (await prepare()).json();
    expect((await remove(assetId)).status).toBe(202);
    expect((await remove(assetId)).status).toBe(202);
    expect(await find(assetId)).toMatchObject({ status: "failed", sizeBytes: MB });
    expect((await post({ operation: "complete", assetId })).status).toBe(404);
    expect((await download(new Request("https://app.test"), params(assetId))).status).toBe(404);

    expect(await cleanupExpiredVideoUploads({ workspaceId })).toMatchObject({ checked: 0 });
    expect(await find(assetId)).toBeDefined();
    await age(assetId);
    expect(await cleanupExpiredVideoUploads({ workspaceId })).toMatchObject({ deleted: 1, failed: 0 });
    expect(await find(assetId)).toBeUndefined();
  });

  it("does not free the quota of a recently uploaded video early", async () => {
    const asset = await createAsset(await createWorkspace(), { createdAt: new Date() });
    expect((await remove(asset.id)).status).toBe(202);
    expect(await find(asset.id)).toBeDefined();
    expect(storage).toHaveBeenCalledTimes(1);
  });

  it("keeps the row when storage deletion fails and retries it in cleanup", async () => {
    const workspaceId = await createWorkspace();
    const asset = await createAsset(workspaceId);
    storageStatus = 500;
    expect((await remove(asset.id)).status).toBe(202);
    expect(await cleanupExpiredVideoUploads({ workspaceId })).toMatchObject({ deleted: 0, failed: 1 });
    expect(await find(asset.id)).toBeDefined();
    storageStatus = 404;
    expect(await cleanupExpiredVideoUploads({ workspaceId })).toMatchObject({ deleted: 1 });
    expect(await find(asset.id)).toBeUndefined();
  });
});
