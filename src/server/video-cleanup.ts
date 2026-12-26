import "server-only";
import {
  claimExpiredPendingVideoAsset,
  deleteCleanedVideoAsset,
  listExpiredPendingVideoAssets,
  listVideoAssetsAwaitingCleanup,
} from "./video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "./video-storage";

/** Uploads still pending after this long are abandoned; their signed URL expired long ago. */
const staleAfterMs = 60 * 60 * 1000;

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

  const cleanupQueue = await listVideoAssetsAwaitingCleanup(batchSize, workspaceId);
  const storage = getObjectStorageConfig();
  let deleted = 0;
  let failed = 0;

  for (const asset of cleanupQueue) {
    try {
      const deleteUrl = createPresignedObjectUrl(storage, {
        key: asset.storageKey,
        method: "DELETE",
        expiresSeconds: 60,
      });
      const response = await fetch(deleteUrl, {
        method: "DELETE",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

      // A missing object is already in the desired state.
      if (!response.ok && response.status !== 404) {
        failed += 1;
        continue;
      }

      if (await deleteCleanedVideoAsset(asset.id)) deleted += 1;
    } catch {
      // Keep the marked row so the next run can retry it.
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
