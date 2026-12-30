import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  resolveApiWorkspaceContext: vi.fn(),
  findVideoAsset: vi.fn(),
  deleteVideoAsset: vi.fn(),
  cleanupExpiredVideoUploads: vi.fn(),
  getObjectStorageConfig: vi.fn(),
}));
vi.mock("@/server/account-purge", () => ({ purgeDueAccounts: async () => ({ due: 0, purged: 0, pending: 0, failed: 0 }) }));
vi.mock("@/server/rate-limit", () => ({ pruneRateLimits: async () => undefined }));
vi.mock("@/server/story-media", () => ({ cleanupStoryMedia: async () => ({ deleted: 0, failed: 0 }) }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({ execute: mocks.execute }) }));
vi.mock("@/server/workspace-context", () => ({ resolveApiWorkspaceContext: mocks.resolveApiWorkspaceContext }));
vi.mock("@/server/video-repository", () => ({ findVideoAsset: mocks.findVideoAsset }));
vi.mock("@/server/video-cleanup", () => ({ deleteVideoAsset: mocks.deleteVideoAsset, cleanupExpiredVideoUploads: mocks.cleanupExpiredVideoUploads }));
vi.mock("@/server/video-storage", () => ({ getObjectStorageConfig: mocks.getObjectStorageConfig, createPresignedObjectUrl: vi.fn() }));

import { GET as cleanup } from "@/app/api/cron/cleanup-video-assets/route";
import { DELETE } from "@/app/api/videos/[assetId]/route";
import { GET as download } from "@/app/api/videos/[assetId]/download/route";
import { POST as upload } from "@/app/api/videos/upload/route";

const secretText = "postgres://admin:hunter2@internal-host/db";
const failure = () => Object.assign(new Error(secretText), { code: "ECONNREFUSED" });
const assetId = "00000000-0000-4000-8000-000000000001";
const params = { params: Promise.resolve({ assetId }) };
const capture = () => {
  const lines: string[] = [];
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
  return lines;
};
const uploadRequest = () => new Request("https://app.test/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "prepare", fileName: "a.mp4", contentType: "video/mp4", sizeBytes: 10 }) });
const cronRequest = (token: string) => new Request("https://app.test/api/cron/cleanup-video-assets", { headers: { authorization: `Bearer ${token}` } });

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function expectSafeLog(lines: string[], event: string) {
  expect(lines.map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ level: "error", event, errorName: "Error", errorCode: "ECONNREFUSED" }));
  expect(lines.join("")).not.toContain("hunter2");
}

describe("error paths are logged without leaking details", () => {
  it("logs upload, download, delete and cleanup failures", async () => {
    const lines = capture();
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "ws" } });
    mocks.getObjectStorageConfig.mockImplementation(() => { throw failure(); });
    mocks.findVideoAsset.mockResolvedValue([{ id: assetId, storageKey: "k", status: "uploaded" }]);
    mocks.deleteVideoAsset.mockRejectedValue(failure());
    mocks.cleanupExpiredVideoUploads.mockRejectedValue(failure());
    vi.stubEnv("CRON_SECRET", "cron-test-secret");
    for (const name of ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) vi.stubEnv(name, "set");

    const responses = [
      await upload(uploadRequest()),
      await download(new Request("https://app.test"), params),
      await DELETE(new Request("https://app.test", { method: "DELETE" }), params),
      await cleanup(cronRequest("cron-test-secret")),
    ];

    expect(responses.map((response) => response.status)).toEqual([503, 503, 503, 500]);
    for (const response of responses) expect(await response.text()).not.toContain("hunter2");
    for (const event of ["video_upload_failed", "video_download_failed", "video_delete_failed", "video_cleanup_failed"]) expectSafeLog(lines, event);
  });

  it("accepts GET only with the right secret and never logs it", async () => {
    const lines = capture();
    vi.stubEnv("CRON_SECRET", "cron-test-secret");
    mocks.cleanupExpiredVideoUploads.mockResolvedValue({ claimed: 0, checked: 0, deleted: 0, failed: 0, queuedForRetry: 0 });

    expect((await cleanup(cronRequest("wrong-test-secret"))).status).toBe(401);
    expect(mocks.cleanupExpiredVideoUploads).not.toHaveBeenCalled();
    expect((await cleanup(cronRequest("cron-test-secret"))).status).toBe(200);
    expect(lines.join("")).not.toMatch(/(cron|wrong)-test-secret/);
  });
});

describe("upload gate", () => {
  it("is closed in production until explicitly enabled", async () => {
    capture();
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "ws" } });
    vi.stubEnv("NODE_ENV", "production");
    const response = await upload(uploadRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.stringContaining("VIDEO_UPLOADS_ENABLED=true") });
    expect(mocks.getObjectStorageConfig).not.toHaveBeenCalled();
  });
});

describe("health endpoint", () => {
  it("reports only ok or unavailable, and caches the probe", async () => {
    const lines = capture();
    vi.useFakeTimers();
    const { GET } = await import("@/app/api/health/route");

    mocks.execute.mockResolvedValue([]);
    const healthy = await GET();
    expect([healthy.status, await healthy.json()]).toEqual([200, { status: "ok" }]);
    await GET();
    expect(mocks.execute).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(10_000);
    mocks.execute.mockRejectedValue(failure());
    const down = await GET();
    expect([down.status, await down.json()]).toEqual([503, { status: "unavailable" }]);
    expectSafeLog(lines, "health_check_failed");
  });
});
