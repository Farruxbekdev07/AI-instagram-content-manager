import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveApiWorkspaceContext: vi.fn(),
  findVideoAsset: vi.fn(),
  getObjectStorageConfig: vi.fn(),
  createPresignedObjectUrl: vi.fn(),
}));

vi.mock("@/server/workspace-context", () => ({
  resolveApiWorkspaceContext: mocks.resolveApiWorkspaceContext,
}));
vi.mock("@/server/video-repository", () => ({
  findVideoAsset: mocks.findVideoAsset,
}));
vi.mock("@/server/video-storage", () => ({
  getObjectStorageConfig: mocks.getObjectStorageConfig,
  createPresignedObjectUrl: mocks.createPresignedObjectUrl,
}));

import { GET } from "@/app/api/videos/[assetId]/download/route";

const assetId = "00000000-0000-4000-8000-000000000001";

describe("video download authorization boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getObjectStorageConfig.mockReturnValue({ bucket: "private-videos" });
    mocks.createPresignedObjectUrl.mockReturnValue("https://objects.example.test/signed-download");
  });

  it("rejects unauthenticated requests before looking up an asset", async () => {
    mocks.resolveApiWorkspaceContext.mockResolvedValue(null);

    const response = await GET(new Request("https://app.example.test/api/videos/download"), {
      params: Promise.resolve({ assetId }),
    });

    expect(response.status).toBe(401);
    expect(mocks.findVideoAsset).not.toHaveBeenCalled();
    expect(mocks.createPresignedObjectUrl).not.toHaveBeenCalled();
  });

  it("looks up an asset only inside the authenticated workspace", async () => {
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "workspace-current" } });
    mocks.findVideoAsset.mockResolvedValue([]);

    const response = await GET(new Request("https://app.example.test/api/videos/download"), {
      params: Promise.resolve({ assetId }),
    });

    expect(response.status).toBe(404);
    expect(mocks.findVideoAsset).toHaveBeenCalledWith("workspace-current", assetId);
    expect(mocks.createPresignedObjectUrl).not.toHaveBeenCalled();
  });

  it("does not issue download URLs for pending or failed assets", async () => {
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "workspace-current" } });
    mocks.findVideoAsset.mockResolvedValue([{ id: assetId, workspaceId: "workspace-current", storageKey: "private/key.mp4", status: "pending" }]);

    const response = await GET(new Request("https://app.example.test/api/videos/download"), {
      params: Promise.resolve({ assetId }),
    });

    expect(response.status).toBe(404);
    expect(mocks.createPresignedObjectUrl).not.toHaveBeenCalled();
  });

  it("issues a short-lived download URL for an uploaded asset in the current workspace", async () => {
    const asset = { id: assetId, workspaceId: "workspace-current", storageKey: "workspaces/workspace-current/videos/video.mp4", status: "uploaded" };
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "workspace-current" } });
    mocks.findVideoAsset.mockResolvedValue([asset]);

    const response = await GET(new Request("https://app.example.test/api/videos/download"), {
      params: Promise.resolve({ assetId }),
    });

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://objects.example.test/signed-download");
    expect(mocks.createPresignedObjectUrl).toHaveBeenCalledWith(
      { bucket: "private-videos" },
      { key: asset.storageKey, method: "GET", expiresSeconds: 300 },
    );
  });

  it("asks storage to save the file only for an explicit download", async () => {
    mocks.resolveApiWorkspaceContext.mockResolvedValue({ workspace: { id: "workspace-current" } });
    mocks.findVideoAsset.mockResolvedValue([{ id: assetId, storageKey: "k.mp4", status: "uploaded", originalFileName: "My reel.mp4" }]);

    await GET(new Request("https://app.example.test/api/videos/download?download=1"), { params: Promise.resolve({ assetId }) });

    expect(mocks.createPresignedObjectUrl).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ downloadFileName: "My reel.mp4" }));
  });
});
