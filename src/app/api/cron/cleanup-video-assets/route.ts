import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { logger } from "@/server/logger";
import { cleanupExpiredVideoUploads } from "@/server/video-cleanup";
import { isMissingTable } from "@/server/db/errors";
import { cleanupStoryMedia } from "@/server/story-media";
import { purgeDueAccounts } from "@/server/account-purge";
import { pruneRateLimits } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) {
    logger.error("video_cleanup_not_configured");
    return NextResponse.json({ error: "Cleanup job is not configured." }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    logger.warn("video_cleanup_unauthorized", { method: request.method });
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  // Each task runs even if another fails, for example when storage is not configured.
  const run = async <T,>(event: string, task: () => Promise<T>) => {
    try {
      return await task();
    } catch (error) {
      logger.error(event, error);
      return null;
    }
  };
  const accounts = await run("account_purge_job_failed", () => purgeDueAccounts());
  await run("rate_limit_prune_failed", () => pruneRateLimits());
  const videos = await run("video_cleanup_failed", () => cleanupExpiredVideoUploads());
  const media = await run("story_media_cleanup_failed", () => cleanupStoryMedia().catch((error: unknown) => {
    // Deployed before its migration: nothing to clean yet.
    if (isMissingTable(error)) return { deleted: 0, failed: 0 };
    throw error;
  }));
  if (!videos || !accounts || !media) return NextResponse.json({ error: "Cleanup job failed; retry it later." }, { status: 500 });
  logger.info("cleanup_finished", { ...videos, accountsDue: accounts.due, accountsPurged: accounts.purged, accountsPending: accounts.pending, accountsFailed: accounts.failed, storyMediaDeleted: media.deleted, storyMediaFailed: media.failed });
  return NextResponse.json({ ...videos, accounts }, { headers: { "Cache-Control": "no-store" } });
}

// Some schedulers (Vercel Cron among them) can only send GET. Both methods require the bearer secret.
export const GET = handle;
export const POST = handle;
