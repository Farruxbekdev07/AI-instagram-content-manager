import "server-only";
import {
  claimExpiredPendingVideoAsset,
  deleteCleanedVideoAsset,
  listExpiredPendingVideoAssets,
  listVideoAssetsAwaitingCleanup,
  markVideoAssetForDeletion,
} from "./video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig, type ObjectStorageConfig } from "./video-storage";
import { logger } from "./logger";

/**
 * A signed upload URL lasts five minutes, but an upload started just before it
 * expires can finish much later. Until a row is this old, its object could still
 * (re)appear, so the row is kept and its bytes stay counted against the quota.
 */
const staleAfterMs = 60 * 60 * 1000;

/** Returns false, and logs, when the object may still exist. A missing object counts as removed. */
async function removeObject(storage: ObjectStorageConfig, asset: { id: string; storageKey: string }) {
  try {
    const url = createPresignedObjectUrl(storage, { key: asset.storageKey, method: "DELETE", expiresSeconds: 60 });
    const response = await fetch(url, { method: "DELETE", cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (response.ok || response.status === 404) return true;
    logger.warn("video_object_delete_rejected", { assetId: asset.id, status: response.status });
  } catch (error) {
    logger.error("video_object_delete_failed", error, { assetId: asset.id });
  }
  return false;
}

/**
 * Deletes a video of one workspace. The object is removed at once; "pending"
 * means the row remains (still counted) for cleanup to remove later.
 */
export async function deleteVideoAsset(workspaceId: string, assetId: string): Promise<"deleted" | "pending" | "not_found"> {
  // Read the configuration first, so a misconfigured server changes nothing.
  const storage = getObjectStorageConfig();
  const asset = await markVideoAssetForDeletion(workspaceId, assetId);
  if (!asset) return "not_found";
  const removed = await removeObject(storage, asset);
  if (!removed || asset.createdAt.getTime() >= Date.now() - staleAfterMs) return "pending";
  await deleteCleanedVideoAsset(asset.id, workspaceId);
  return "deleted";
}

/** Removes abandoned uploads, for every workspace or only the given one. */
export async function cleanupExpiredVideoUploads({ batchSize = 100, workspaceId }: { batchSize?: number; workspaceId?: string } = {}) {
  const cutoff = new Date(Date.now() - staleAfterMs);
  const expired = await listExpiredPendingVideoAssets(cutoff, batchSize, workspaceId);

  // Claim each row conditionally. This prevents a concurrent completion
  // request from turning an expired pending upload into an uploaded asset.
  let claimed = 0;
  for (const candidate of expired) {
    if (await claimExpiredPendingVideoAsset(candidate.id, cutoff)) claimed += 1;
  }

  const cleanupQueue = await listVideoAssetsAwaitingCleanup(cutoff, batchSize, workspaceId);
  const storage = getObjectStorageConfig();
  let deleted = 0;
  let failed = 0;

  for (const asset of cleanupQueue) {
    // A failed removal keeps the marked row, so the next run retries it.
    if (!(await removeObject(storage, asset))) {
      failed += 1;
      continue;
    }
    try {
      if (await deleteCleanedVideoAsset(asset.id)) deleted += 1;
    } catch (error) {
      logger.error("video_row_delete_failed", error, { assetId: asset.id });
      failed += 1;
    }
  }

  return {
    claimed,
    checked: cleanupQueue.length,
    deleted,
    failed,
    queuedForRetry: cleanupQueue.length - deleted,
  };
}
