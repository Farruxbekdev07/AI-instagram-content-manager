import "server-only";
import { and, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { storageLimit } from "./billing/credits";
import { getDb } from "./db/client";
import { videoAssets } from "./db/schema";

const cleanupMarker = "expired_pending_upload_cleanup";
const deletionMarker = "user_requested_deletion";
/** A `failed` row with one of these is waiting for its object to be removed. */
const removalMarkers = [cleanupMarker, deletionMarker];

export function isAwaitingRemoval(asset: { status: string; processingError: string | null }) {
  return asset.status === "failed" && removalMarkers.includes(asset.processingError ?? "");
}

/** While billing is off; otherwise the plan decides. */
export const WORKSPACE_STORAGE_LIMIT_BYTES = 5 * 1024 ** 3;
export const videoStorageLimit = (workspaceId: string) => storageLimit(workspaceId, "videos", WORKSPACE_STORAGE_LIMIT_BYTES);
const uploadWindowMs = 10 * 60 * 1000;
const maxUploadsPerWindow = 10;
export const UPLOAD_RETRY_AFTER_SECONDS = uploadWindowMs / 1000;
const maxStoredSize = 2_147_483_647; // size_bytes is a PostgreSQL integer

/**
 * Creates the pending row that reserves quota for an upload. Every row counts,
 * whatever its status, until its object is deleted and the row removed.
 */
export async function reserveVideoUpload(values: { id: string; workspaceId: string; storageKey: string; originalFileName: string; contentType: string; sizeBytes: number }) {
  const limit = await videoStorageLimit(values.workspaceId);
  return getDb().transaction(async (tx) => {
    // A transaction-scoped advisory lock makes both limits atomic across
    // concurrent serverless requests for the same workspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${values.workspaceId}))`);
    const [recent] = await tx
      .select({ total: count() })
      .from(videoAssets)
      .where(and(eq(videoAssets.workspaceId, values.workspaceId), gte(videoAssets.createdAt, new Date(Date.now() - uploadWindowMs))));
    if (recent.total >= maxUploadsPerWindow) return "rate_limited" as const;

    const [stored] = await tx
      .select({ bytes: sql<string>`coalesce(sum(${videoAssets.sizeBytes}), 0)` })
      .from(videoAssets)
      .where(eq(videoAssets.workspaceId, values.workspaceId));
    if (Number(stored.bytes) + values.sizeBytes > limit) return "storage_full" as const;

    await tx.insert(videoAssets).values({ ...values, status: "pending" });
    return "reserved" as const;
  });
}

/** Charges the real size of an object that turned out larger than declared. */
export async function chargeOversizedUpload(workspaceId: string, assetId: string, actualBytes: number) {
  await getDb()
    .update(videoAssets)
    .set({ sizeBytes: Math.min(actualBytes, maxStoredSize) })
    .where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId), eq(videoAssets.status, "pending"), lt(videoAssets.sizeBytes, Math.min(actualBytes, maxStoredSize))));
}

export function listVideoAssets(workspaceId: string, { limit = 100, offset = 0 }: { limit?: number; offset?: number } = {}) {
  return getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId)).orderBy(desc(videoAssets.createdAt), desc(videoAssets.id)).limit(limit).offset(offset);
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

export function listExpiredPendingVideoAssets(cutoff: Date, limit = 100, workspaceId?: string) {
  return getDb()
    .select({ id: videoAssets.id, storageKey: videoAssets.storageKey })
    .from(videoAssets)
    .where(and(eq(videoAssets.status, "pending"), lt(videoAssets.createdAt, cutoff), workspaceId ? eq(videoAssets.workspaceId, workspaceId) : undefined))
    .orderBy(videoAssets.createdAt)
    .limit(limit);
}

/**
 * Atomically claims an expired pending asset for cleanup. Once claimed, the
 * upload-completion endpoint can no longer promote it to uploaded.
 */
export async function claimExpiredPendingVideoAsset(assetId: string, cutoff: Date) {
  const [asset] = await getDb()
    .update(videoAssets)
    .set({ status: "failed", processingError: cleanupMarker })
    .where(and(
      eq(videoAssets.id, assetId),
      eq(videoAssets.status, "pending"),
      lt(videoAssets.createdAt, cutoff),
    ))
    .returning({ id: videoAssets.id, storageKey: videoAssets.storageKey });
  return asset ?? null;
}

/**
 * Marks an asset of this workspace as deleted by its owner, whatever its status.
 * A marked asset can no longer be completed or downloaded. Safe to repeat.
 */
export async function markVideoAssetForDeletion(workspaceId: string, assetId: string) {
  const [asset] = await getDb()
    .update(videoAssets)
    .set({ status: "failed", processingError: deletionMarker })
    .where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId)))
    .returning({ id: videoAssets.id, storageKey: videoAssets.storageKey, createdAt: videoAssets.createdAt });
  return asset ?? null;
}

/** Marks every asset of a workspace whose account is being purged. */
export async function markAllVideoAssetsForDeletion(workspaceId: string) {
  await getDb().update(videoAssets).set({ status: "failed", processingError: deletionMarker }).where(eq(videoAssets.workspaceId, workspaceId));
}

/** Returns claimed or deleted assets, created before the cutoff, whose object still has to be removed. */
export function listVideoAssetsAwaitingCleanup(createdBefore: Date, limit = 100, workspaceId?: string) {
  return getDb()
    .select({ id: videoAssets.id, storageKey: videoAssets.storageKey })
    .from(videoAssets)
    .where(and(eq(videoAssets.status, "failed"), inArray(videoAssets.processingError, removalMarkers), lt(videoAssets.createdAt, createdBefore), workspaceId ? eq(videoAssets.workspaceId, workspaceId) : undefined))
    .orderBy(videoAssets.createdAt)
    .limit(limit);
}

/** Delete the row only after its storage object has been deleted (or was absent). */
export async function deleteCleanedVideoAsset(assetId: string, workspaceId?: string) {
  const [deleted] = await getDb()
    .delete(videoAssets)
    .where(and(
      eq(videoAssets.id, assetId),
      eq(videoAssets.status, "failed"),
      inArray(videoAssets.processingError, removalMarkers),
      workspaceId ? eq(videoAssets.workspaceId, workspaceId) : undefined,
    ))
    .returning({ id: videoAssets.id });
  return Boolean(deleted);
}

/** Only a verified video can be previewed, edited or published. */
export const isCompletedVideo = (asset: { status: string }) => asset.status === "uploaded" || asset.status === "ready";

export async function saveVideoPost(workspaceId: string, assetId: string, post: { title: string; caption: string; hashtags: string[] }) {
  const [asset] = await getDb().update(videoAssets)
    // Merged, so what upload verification recorded stays. The text cast stops the driver encoding the JSON twice.
    .set({ metadata: sql`${videoAssets.metadata} || ${JSON.stringify({ post })}::text::jsonb`, updatedAt: new Date() })
    .where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId), inArray(videoAssets.status, ["uploaded", "ready"])))
    .returning({ id: videoAssets.id });
  return Boolean(asset);
}

export async function isVideoStorageFull(workspaceId: string): Promise<boolean> {
  const [stored] = await getDb().select({ bytes: sql<string>`coalesce(sum(${videoAssets.sizeBytes}), 0)` }).from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId));
  return Number(stored.bytes) >= (await videoStorageLimit(workspaceId));
}
