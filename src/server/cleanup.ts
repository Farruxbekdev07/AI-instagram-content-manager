import "server-only";
import { isMissingTable } from "./db/errors";
import { logger } from "./logger";
import { pruneRateLimits } from "./rate-limit";
import { cleanupStoryMedia } from "./story-media";
import { cleanupExpiredVideoUploads } from "./video-cleanup";

/** Each task runs even if another fails, for example when storage is not configured. Null: it failed and is logged. */
export async function attempt<T>(event: string, task: () => Promise<T>): Promise<T | null> {
  try {
    return await task();
  } catch (error) {
    logger.error(event, error);
    return null;
  }
}

/**
 * Removes files nobody can reach any more, and old rate-limit counters. Safe to
 * repeat and to run twice at once: rows are claimed before their object is deleted.
 */
export async function cleanupFiles() {
  await attempt("rate_limit_prune_failed", () => pruneRateLimits());
  const videos = await attempt("video_cleanup_failed", () => cleanupExpiredVideoUploads());
  const media = await attempt("story_media_cleanup_failed", () => cleanupStoryMedia().catch((error: unknown) => {
    // Deployed before its migration: nothing to clean yet.
    if (isMissingTable(error)) return { deleted: 0, failed: 0 };
    throw error;
  }));
  return { videos, media };
}
