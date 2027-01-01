import { schedules } from "@trigger.dev/sdk";
import { cleanupFiles } from "@/server/cleanup";
import { logger } from "@/server/logger";

/**
 * Hourly, because an upload counts as abandoned after an hour. Deleting accounts
 * whose recovery period has ended is not done here: it needs the Clerk key,
 * which the worker does not have. See the cleanup route.
 */
export const fileCleanup = schedules.task({
  id: "file-cleanup",
  cron: "17 * * * *",
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 2 },
  run: async () => {
    const { videos, media } = await cleanupFiles();
    // Shown as failed in the dashboard instead of passing silently; details are in the log.
    if (!videos || !media) throw new Error("File cleanup failed.");
    const summary = { videosDeleted: videos.deleted, videosFailed: videos.failed, storyMediaDeleted: media.deleted, storyMediaFailed: media.failed };
    logger.info("scheduled_cleanup_finished", summary);
    return summary;
  },
});
