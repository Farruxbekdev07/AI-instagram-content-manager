import { describe, expect, it } from "vitest";
import { createPresignedObjectUrl } from "./video-signing";

const config = {
  endpoint: "https://storage.example.com",
  region: "auto",
  bucket: "creator-media",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
};

describe("createPresignedObjectUrl expiry", () => {
  it("uses the requested short expiry", () => {
    const url = new URL(createPresignedObjectUrl(config, {
      key: "workspaces/workspace-id/videos/video-id.mp4",
      method: "PUT",
      contentType: "video/mp4",
      expiresSeconds: 300,
      now: new Date("2026-01-01T00:00:00.000Z"),
    }));

    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
  });

  it("rejects zero, fractional, and over-seven-day expiries", () => {
    for (const expiresSeconds of [0, 1.5, 604801]) {
      expect(() => createPresignedObjectUrl(config, {
        key: "workspaces/workspace-id/videos/video-id.mp4",
        method: "PUT",
        expiresSeconds,
      })).toThrow("Presigned URL expiry must be an integer");
    }
  });
});
