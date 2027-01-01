import { schedules } from "@trigger.dev/sdk";
import { purgeDueAccounts } from "@/server/account-purge";
import { cleanupFiles } from "@/server/cleanup";
import { logger } from "@/server/logger";

/** Hourly, because an upload counts as abandoned after an hour. */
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

/**
 * Permanently deletes accounts whose 30 days to change their mind have passed.
 * Needs the same CLERK_SECRET_KEY as the website. An account whose files could
 * not all be removed yet continues in the next run.
 */
export const accountPurge = schedules.task({
  id: "account-purge",
  cron: "37 * * * *",
  queue: { concurrencyLimit: 1 },
  // The next hour is the retry.
  retry: { maxAttempts: 1 },
  run: async () => {
    const summary = await purgeDueAccounts();
    if (summary.due) logger.info("scheduled_account_purge_finished", summary);
    // Shown as failed in the dashboard: a promised deletion did not happen.
    if (summary.failed) throw new Error("Some accounts could not be deleted.");
    return summary;
  },
});
