import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claimExpiredPendingVideoAsset: vi.fn(),
  deleteCleanedVideoAsset: vi.fn(),
  listExpiredPendingVideoAssets: vi.fn(),
  listVideoAssetsAwaitingCleanup: vi.fn(),
  createPresignedObjectUrl: vi.fn(),
  getObjectStorageConfig: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/server/account-purge", () => ({ purgeDueAccounts: async () => ({ due: 0, purged: 0, pending: 0, failed: 0 }) }));
vi.mock("@/server/rate-limit", () => ({ pruneRateLimits: async () => undefined }));
vi.mock("@/server/story-media", () => ({ cleanupStoryMedia: async () => ({ deleted: 0, failed: 0 }) }));
vi.mock("@/server/video-repository", () => ({
  claimExpiredPendingVideoAsset: mocks.claimExpiredPendingVideoAsset,
  deleteCleanedVideoAsset: mocks.deleteCleanedVideoAsset,
  listExpiredPendingVideoAssets: mocks.listExpiredPendingVideoAssets,
  listVideoAssetsAwaitingCleanup: mocks.listVideoAssetsAwaitingCleanup,
}));
vi.mock("@/server/video-storage", () => ({
  createPresignedObjectUrl: mocks.createPresignedObjectUrl,
  getObjectStorageConfig: mocks.getObjectStorageConfig,
}));

import { POST } from "@/app/api/cron/cleanup-video-assets/route";

const originalSecret = process.env.CRON_SECRET;

describe("video cleanup cron authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "a-long-test-secret";
    mocks.listExpiredPendingVideoAssets.mockResolvedValue([]);
    mocks.listVideoAssetsAwaitingCleanup.mockResolvedValue([]);
    mocks.getObjectStorageConfig.mockReturnValue({});
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  });

  it("returns 503 when the cron secret is not configured", async () => {
    delete process.env.CRON_SECRET;
    const response = await POST(new Request("https://example.test/api/cron/cleanup-video-assets", { method: "POST" }));

    expect(response.status).toBe(503);
    expect(mocks.listExpiredPendingVideoAssets).not.toHaveBeenCalled();
    expect(mocks.listVideoAssetsAwaitingCleanup).not.toHaveBeenCalled();
  });

  it("rejects a missing or incorrect bearer token before touching cleanup data", async () => {
    const response = await POST(new Request("https://example.test/api/cron/cleanup-video-assets", { method: "POST" }));

    expect(response.status).toBe(401);
    expect(mocks.listExpiredPendingVideoAssets).not.toHaveBeenCalled();
    expect(mocks.listVideoAssetsAwaitingCleanup).not.toHaveBeenCalled();
  });

  it("rejects a token with a different length safely", async () => {
    const response = await POST(new Request("https://example.test/api/cron/cleanup-video-assets", {
      method: "POST",
      headers: { authorization: "Bearer short" },
    }));

    expect(response.status).toBe(401);
    expect(mocks.listExpiredPendingVideoAssets).not.toHaveBeenCalled();
  });

  it("runs cleanup only after validating the configured bearer token", async () => {
    const response = await POST(new Request("https://example.test/api/cron/cleanup-video-assets", {
      method: "POST",
      headers: { authorization: "Bearer a-long-test-secret" },
    }));

    expect(response.status).toBe(200);
    expect(mocks.listExpiredPendingVideoAssets).toHaveBeenCalledOnce();
    expect(mocks.listVideoAssetsAwaitingCleanup).toHaveBeenCalledOnce();
  });
});
