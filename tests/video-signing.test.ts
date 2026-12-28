import { describe, expect, it, vi } from "vitest";
import { createPresignedObjectUrl } from "@/server/video-signing";
import { PgDialect } from "drizzle-orm/pg-core";
import { findVideoAsset, markVideoUploaded } from "@/server/video-repository";

const database = vi.hoisted(() => ({ select: vi.fn(), update: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", () => ({ getDb: () => database }));

const config = {
  endpoint: "https://objects.example.test",
  region: "auto",
  bucket: "creator-private",
  accessKeyId: "TESTACCESS",
  secretAccessKey: "test-secret-never-in-url",
};

describe("S3-compatible object signatures", () => {
  it("creates short-lived, content-type-bound upload URLs without including the secret key", () => {
    const value = createPresignedObjectUrl(config, {
      key: "workspaces/workspace-1/videos/video-1.mp4",
      method: "PUT",
      contentType: "video/mp4",
      ifNoneMatch: true,
      expiresSeconds: 300,
      now: new Date("2026-12-22T10:00:00.000Z"),
    });
    const url = new URL(value);
    expect(url.hostname).toBe("objects.example.test");
    expect(url.pathname).toBe("/creator-private/workspaces/workspace-1/videos/video-1.mp4");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host;if-none-match");
    const withoutConditionalHeader = new URL(createPresignedObjectUrl(config, {
      key: "workspaces/workspace-1/videos/video-1.mp4",
      method: "PUT",
      contentType: "video/mp4",
      expiresSeconds: 300,
      now: new Date("2026-12-22T10:00:00.000Z"),
    }));
    expect(withoutConditionalHeader.searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host");
    expect(withoutConditionalHeader.searchParams.get("X-Amz-Signature")).not.toBe(url.searchParams.get("X-Amz-Signature"));
    expect(url.searchParams.get("X-Amz-Credential")).toContain("TESTACCESS/");
    expect(url.searchParams.has("X-Amz-Signature")).toBe(true);
    expect(value).not.toContain(config.secretAccessKey);
  });

  it("creates signed object reads with a different signature from upload URLs", () => {
    const common = { key: "workspaces/workspace-1/videos/video-1.mp4", expiresSeconds: 300, now: new Date("2026-12-22T10:00:00.000Z") };
    const get = new URL(createPresignedObjectUrl(config, { ...common, method: "GET" }));
    const head = new URL(createPresignedObjectUrl(config, { ...common, method: "HEAD" }));
    expect(get.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(get.searchParams.get("X-Amz-Signature")).not.toBe(head.searchParams.get("X-Amz-Signature"));
  });

  it("scopes video asset lookup to both workspace and asset ID", async () => {
    let condition: unknown;
    database.select.mockReturnValue({
      from: () => ({
        where: (value: unknown) => {
          condition = value;
          return { limit: async () => [] };
        },
      }),
    });
    await findVideoAsset("workspace-owned", "video-from-another-workspace");
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual(["workspace-owned", "video-from-another-workspace"]);
  });

  it("does not persist browser-supplied media metadata as verified metadata", async () => {
    let values: Record<string, unknown> | undefined;
    let condition: unknown;
    const updatedAsset = { id: "video-1", status: "uploaded" };
    database.update.mockReturnValue({
      set: (nextValues: Record<string, unknown>) => {
        values = nextValues;
        return {
          where: (nextCondition: unknown) => {
            condition = nextCondition;
            return { returning: async () => [updatedAsset] };
          },
        };
      },
    });

    const result = await markVideoUploaded({
      workspaceId: "workspace-owned",
      assetId: "video-1",
      sizeBytes: 1024,
      contentType: "video/mp4",
    });

    expect(result).toEqual(updatedAsset);
    expect(values).toMatchObject({
      status: "uploaded",
      durationSeconds: null,
      width: null,
      height: null,
      sizeBytes: 1024,
      contentType: "video/mp4",
      metadata: {
        metadataSource: "object-storage-head",
        objectIntegrityVerified: true,
        mediaMetadataStatus: "unverified",
      },
    });
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual(["workspace-owned", "video-1", "pending"]);
  });
});

describe("signed upload length", () => {
  const upload = (contentLength?: number) => new URL(createPresignedObjectUrl(config, { key: "workspaces/w/videos/v.mp4", method: "PUT", contentType: "video/mp4", contentLength, ifNoneMatch: true, expiresSeconds: 300, now: new Date("2026-12-22T10:00:00.000Z") }));

  it("binds the signature to the exact content length", () => {
    expect(upload(1024).searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host;if-none-match");
    expect(upload(1024).searchParams.get("X-Amz-Signature")).not.toBe(upload(1025).searchParams.get("X-Amz-Signature"));
  });

  it("rejects an invalid content length", () => {
    for (const value of [0, -1, 1.5]) expect(() => upload(value)).toThrow("positive integer");
  });
});

describe("download file name", () => {
  it("is signed into the URL and cannot break the header", () => {
    const url = new URL(createPresignedObjectUrl({ endpoint: "https://objects.example.test", region: "auto", bucket: "b", accessKeyId: "id", secretAccessKey: "secret" }, { key: "k.mp4", method: "GET", downloadFileName: "O'zbek \"reel\"\r\n.mp4" }));
    const disposition = url.searchParams.get("response-content-disposition")!;
    expect(disposition.startsWith('attachment; filename="O\'zbek _reel___.mp4"; filename*=UTF-8\'\'O%27zbek')).toBe(true);
    expect(disposition).not.toMatch(/[\r\n]/);
  });
});
