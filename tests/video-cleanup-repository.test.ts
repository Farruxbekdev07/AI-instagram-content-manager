import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const database = vi.hoisted(() => ({ update: vi.fn(), delete: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", () => ({ getDb: () => database }));

import { claimExpiredPendingVideoAsset, deleteCleanedVideoAsset } from "@/server/video-repository";

describe("video cleanup repository state transitions", () => {
  it("claims only the specific asset while it is still pending and older than the cutoff", async () => {
    const cutoff = new Date("2026-12-23T10:00:00.000Z");
    const claimedAsset = { id: "asset-1", storageKey: "workspaces/ws/videos/asset-1.mp4" };
    let updateValues: Record<string, unknown> | undefined;
    let condition: unknown;

    database.update.mockReturnValue({
      set: (values: Record<string, unknown>) => {
        updateValues = values;
        return {
          where: (where: unknown) => {
            condition = where;
            return { returning: async () => [claimedAsset] };
          },
        };
      },
    });

    await expect(claimExpiredPendingVideoAsset("asset-1", cutoff)).resolves.toEqual(claimedAsset);
    expect(updateValues).toEqual({ status: "failed", processingError: "expired_pending_upload_cleanup" });
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual(["asset-1", "pending", cutoff.toISOString()]);
  });

  it("deletes only assets already marked for expired-upload cleanup", async () => {
    let condition: unknown;
    database.delete.mockReturnValue({
      where: (where: unknown) => {
        condition = where;
        return { returning: async () => [{ id: "asset-1" }] };
      },
    });

    await expect(deleteCleanedVideoAsset("asset-1")).resolves.toBe(true);
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual([
      "asset-1",
      "failed",
      "expired_pending_upload_cleanup",
      "user_requested_deletion",
    ]);
  });

  it("returns false when another worker has already removed the cleanup row", async () => {
    database.delete.mockReturnValue({
      where: () => ({ returning: async () => [] }),
    });

    await expect(deleteCleanedVideoAsset("asset-1")).resolves.toBe(false);
  });
});
