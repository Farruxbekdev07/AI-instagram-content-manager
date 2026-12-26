import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { logger } from "@/server/logger";
import { cleanupExpiredVideoUploads } from "@/server/video-cleanup";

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

  try {
    const summary = await cleanupExpiredVideoUploads();
    logger.info("video_cleanup_finished", summary);
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.error("video_cleanup_failed", error);
    return NextResponse.json({ error: "Video cleanup failed; retry the job later." }, { status: 500 });
  }
}

// Some schedulers (Vercel Cron among them) can only send GET. Both methods require the bearer secret.
export const GET = handle;
export const POST = handle;
