import { schedules, schemaTask, wait } from "@trigger.dev/sdk";
import { z } from "zod";
import { refreshInstagramTokens } from "@/server/publishing/connection";
import { publishDueEntries } from "@/server/publishing/schedule";
import { abandonPublication, runPublication } from "@/server/publishing/service";

/** Publishes one video the user approved with Publish Now. The payload carries IDs only. */
export const instagramPublish = schemaTask({
  id: "instagram-publish",
  schema: z.object({ publicationId: z.uuid(), workspaceId: z.uuid() }),
  queue: { concurrencyLimit: 5 },
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 10_000, maxTimeoutInMs: 120_000, randomize: true },
  run: ({ publicationId, workspaceId }) => runPublication(publicationId, workspaceId, { sleep: async (seconds) => { await wait.for({ seconds }); } }),
  onFailure: async ({ payload }) => abandonPublication(payload.publicationId, payload.workspaceId),
  onCancel: async ({ payload }) => abandonPublication(payload.publicationId, payload.workspaceId),
});

/** Posts of the calendar whose time has come. Each one runs as its own `instagram-publish`. */
export const instagramScheduled = schedules.task({
  id: "instagram-scheduled",
  cron: "*/5 * * * *",
  queue: { concurrencyLimit: 1 },
  // The next round is the retry.
  retry: { maxAttempts: 1 },
  run: async () => {
    const summary = await publishDueEntries();
    // Shown as failed in the dashboard instead of passing silently; details are in the log.
    if (summary.failed) throw new Error("Some scheduled posts could not be started.");
    return summary;
  },
});

/** Connections last about 60 days unless renewed. */
export const instagramTokenRefresh = schedules.task({
  id: "instagram-token-refresh",
  cron: "41 3 * * *",
  retry: { maxAttempts: 2 },
  run: () => refreshInstagramTokens(),
});
