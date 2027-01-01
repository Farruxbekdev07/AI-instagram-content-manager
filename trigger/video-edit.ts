import { schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { abandonVideoEdit, runVideoEdit } from "@/server/video-edit";

/** Makes one trimmed copy. What to cut is read from the database. */
export const videoEdit = schemaTask({
  id: "video-edit",
  schema: z.object({ assetId: z.uuid(), workspaceId: z.uuid() }),
  machine: "medium-1x",
  queue: { concurrencyLimit: 2 },
  maxDuration: 1500,
  retry: { maxAttempts: 2, factor: 2, minTimeoutInMs: 5_000, maxTimeoutInMs: 30_000, randomize: true },
  run: ({ assetId, workspaceId }) => runVideoEdit(assetId, workspaceId),
  onFailure: async ({ payload }) => abandonVideoEdit(payload.assetId, payload.workspaceId),
  onCancel: async ({ payload }) => abandonVideoEdit(payload.assetId, payload.workspaceId),
});
