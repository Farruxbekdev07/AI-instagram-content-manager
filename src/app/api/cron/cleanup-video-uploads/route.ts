import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { deleteExpiredPendingVideoAsset, listExpiredPendingVideoAssets } from "@/server/video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 60;

const retentionMs = 24 * 60 * 60 * 1000;
const batchSize = 50;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const storage = getObjectStorageConfig();
    const cutoff = new Date(Date.now() - retentionMs);
    const expired = await listExpiredPendingVideoAssets(cutoff, batchSize);
    let deleted = 0;
    let failed = 0;

    for (const asset of expired) {
      try {
        const url = createPresignedObjectUrl(storage, {
          key: asset.storageKey,
          method: "DELETE",
          expiresSeconds: 60,
        });
        const response = await fetch(url, {
          method: "DELETE",
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        // S3-compatible DELETE is idempotent; an already-missing object is safe.
        if (!response.ok && response.status !== 404) {
          failed += 1;
          continue;
        }
        if (await deleteExpiredPendingVideoAsset(asset.id, cutoff)) deleted += 1;
      } catch {
        failed += 1;
      }
    }

    return NextResponse.json({ scanned: expired.length, deleted, failed });
  } catch {
    return NextResponse.json({ error: "Video cleanup is unavailable." }, { status: 503 });
  }
}
