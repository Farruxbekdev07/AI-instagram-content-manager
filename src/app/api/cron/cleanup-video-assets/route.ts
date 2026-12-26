import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  claimExpiredPendingVideoAsset,
  deleteCleanedVideoAsset,
  listExpiredPendingVideoAssets,
  listVideoAssetsAwaitingCleanup,
} from "@/server/video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const staleAfterMs = 60 * 60 * 1000;
const batchSize = 100;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);

  return suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export async function POST(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Cleanup job is not configured." }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const cutoff = new Date(Date.now() - staleAfterMs);
    const expired = await listExpiredPendingVideoAssets(cutoff, batchSize);

    // Claim each row conditionally. This prevents a concurrent completion
    // request from turning an expired pending upload into an uploaded asset.
    let claimed = 0;
    for (const candidate of expired) {
      if (await claimExpiredPendingVideoAsset(candidate.id, cutoff)) claimed += 1;
    }

    const cleanupQueue = await listVideoAssetsAwaitingCleanup(batchSize);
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
        // Keep the marked row so the next scheduled run can retry it.
        failed += 1;
      }
    }

    return NextResponse.json({
      claimed,
      checked: cleanupQueue.length,
      deleted,
      failed,
      queuedForRetry: cleanupQueue.length - deleted,
    });
  } catch {
    return NextResponse.json({ error: "Video cleanup failed; retry the job later." }, { status: 500 });
  }
}
