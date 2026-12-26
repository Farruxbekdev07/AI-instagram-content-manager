import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("@/server/workspace-context", () => ({
  resolveApiWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }),
}));

import { POST } from "@/app/api/videos/upload/route";
import { getDb } from "@/server/db/client";
import { videoAssets, workspaces } from "@/server/db/schema";
import { WORKSPACE_STORAGE_LIMIT_BYTES } from "@/server/video-repository";

const MB = 1024 * 1024;

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "quota test", slug: `quota-${id}` });
  context.workspaceId = id;
  return id;
}

/** Fills the workspace up to `bytesFree` below the limit with old assets. */
async function fill(workspaceId: string, bytesFree: number, status: "uploaded" | "pending" = "uploaded") {
  let remaining = WORKSPACE_STORAGE_LIMIT_BYTES - bytesFree;
  while (remaining > 0) {
    const sizeBytes = Math.min(remaining, 1024 * MB);
    await getDb().insert(videoAssets).values({ workspaceId, storageKey: `seed/${randomUUID()}`, originalFileName: "seed.mp4", contentType: "video/mp4", sizeBytes, status, createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) });
    remaining -= sizeBytes;
  }
}

const post = (body: unknown) => POST(new Request("https://app.test/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const prepare = (sizeBytes: number) => post({ operation: "prepare", fileName: "clip.mp4", contentType: "video/mp4", sizeBytes });
const rows = (workspaceId: string) => getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId));
const mp4Header = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

/** Stands in for the bucket: HEAD reports `storedBytes`, DELETE succeeds. */
function stubStorage(storedBytes: number) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "HEAD") return new Response(null, { headers: { "content-length": String(storedBytes), "content-type": "video/mp4" } });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    return new Response(mp4Header, { status: 206 });
  }));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("video upload storage quota", () => {
  beforeAll(() => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, S3_ENDPOINT: "https://objects.example.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "test", S3_SECRET_ACCESS_KEY: "test" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("signs the declared length and accepts an upload that exactly fills the quota", async () => {
    const workspaceId = await createWorkspace();
    await fill(workspaceId, 10 * MB);
    const response = await prepare(10 * MB);
    expect(response.status).toBe(200);
    const { uploadUrl } = await response.json();
    expect(new URL(uploadUrl).searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host;if-none-match");
    expect((await prepare(1)).status).toBe(409);
  });

  it("does not let concurrent requests exceed the quota", async () => {
    const workspaceId = await createWorkspace();
    await fill(workspaceId, 250 * MB);
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => prepare(100 * MB)))).map((response) => response.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(2);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);
    const total = (await rows(workspaceId)).reduce((sum, row) => sum + row.sizeBytes, 0);
    expect(total).toBeLessThanOrEqual(WORKSPACE_STORAGE_LIMIT_BYTES);
  });

  it("counts each workspace separately", async () => {
    await fill(await createWorkspace(), 0);
    await createWorkspace();
    expect((await prepare(MB)).status).toBe(200);
  });

  it("releases quota held by abandoned uploads before rejecting", async () => {
    const workspaceId = await createWorkspace();
    await fill(workspaceId, 0, "pending");
    stubStorage(0);
    expect((await prepare(MB)).status).toBe(200);
    expect(await rows(workspaceId)).toHaveLength(1);
  });

  it("marks an upload only when the stored size matches the reservation", async () => {
    const workspaceId = await createWorkspace();
    const { assetId } = await (await prepare(MB)).json();
    stubStorage(MB);
    expect((await post({ operation: "complete", assetId })).status).toBe(200);
    expect((await rows(workspaceId))[0].status).toBe("uploaded");
  });

  it("rejects a smaller or larger object and charges the larger size", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const workspaceId = await createWorkspace();
    const { assetId } = await (await prepare(MB)).json();
    stubStorage(MB - 1);
    expect((await post({ operation: "complete", assetId })).status).toBe(400);
    expect((await rows(workspaceId))[0]).toMatchObject({ status: "pending", sizeBytes: MB });
    stubStorage(3 * MB);
    expect((await post({ operation: "complete", assetId })).status).toBe(400);
    expect((await rows(workspaceId))[0]).toMatchObject({ status: "pending", sizeBytes: 3 * MB });
  });

  it("does not complete another workspace's upload", async () => {
    await createWorkspace();
    const { assetId } = await (await prepare(MB)).json();
    await createWorkspace();
    stubStorage(MB);
    expect((await post({ operation: "complete", assetId })).status).toBe(404);
  });
});
