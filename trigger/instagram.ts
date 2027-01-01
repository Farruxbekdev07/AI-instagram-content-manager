import { schedules, schemaTask, wait } from "@trigger.dev/sdk";
import { z } from "zod";
import { refreshInstagramTokens } from "@/server/publishing/connection";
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

/** Connections last about 60 days unless renewed. */
export const instagramTokenRefresh = schedules.task({
  id: "instagram-token-refresh",
  cron: "41 3 * * *",
  retry: { maxAttempts: 2 },
  run: () => refreshInstagramTokens(),
});
