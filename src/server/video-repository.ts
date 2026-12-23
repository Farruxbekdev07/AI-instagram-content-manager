import "server-only";
import { and, desc, eq, lt } from "drizzle-orm";
import { getDb } from "./db/client";
import { videoAssets } from "./db/schema";

export function listVideoAssets(workspaceId: string) {
  return getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId)).orderBy(desc(videoAssets.createdAt));
}

export function findPendingVideoAsset(workspaceId: string, assetId: string) {
  return getDb().select().from(videoAssets).where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId), eq(videoAssets.status, "pending"))).limit(1);
}

export function findVideoAsset(workspaceId: string, assetId: string) {
  return getDb().select().from(videoAssets).where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId))).limit(1);
}

export async function markVideoUploaded(input: { workspaceId: string; assetId: string; sizeBytes: number; contentType: string }) {
  const [asset] = await getDb().update(videoAssets).set({
    status: "uploaded",
    durationSeconds: null,
    width: null,
    height: null,
    sizeBytes: input.sizeBytes,
    contentType: input.contentType,
    metadata: { metadataSource: "object-storage-head", objectIntegrityVerified: true, mediaMetadataStatus: "unverified" },
  }).where(and(eq(videoAssets.workspaceId, input.workspaceId), eq(videoAssets.id, input.assetId), eq(videoAssets.status, "pending"))).returning();
  return asset ?? null;
}

export function listExpiredPendingVideoAssets(cutoff: Date, limit = 100) {
  return getDb()
    .select({ id: videoAssets.id, storageKey: videoAssets.storageKey })
    .from(videoAssets)
    .where(and(eq(videoAssets.status, "pending"), lt(videoAssets.createdAt, cutoff)))
    .orderBy(videoAssets.createdAt)
    .limit(limit);
}

export async function deleteExpiredPendingVideoAsset(assetId: string, cutoff: Date) {
  const [deleted] = await getDb()
    .delete(videoAssets)
    .where(and(
      eq(videoAssets.id, assetId),
      eq(videoAssets.status, "pending"),
      lt(videoAssets.createdAt, cutoff),
    ))
    .returning({ id: videoAssets.id });
  return Boolean(deleted);
}
