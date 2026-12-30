import { schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { abandonReel, runReel } from "@/server/reels/service";

/** Assembles one Reel. The payload carries IDs only; the storyboard is read from the database. */
export const reelRender = schemaTask({
  id: "reel-render",
  schema: z.object({ renderId: z.uuid(), workspaceId: z.uuid() }),
  // Encoding needs a whole core and more memory than the default machine has.
  machine: "medium-1x",
  // Bounds what all workspaces together can spend at once.
  queue: { concurrencyLimit: 2 },
  maxDuration: 1500,
  retry: { maxAttempts: 2, factor: 2, minTimeoutInMs: 5_000, maxTimeoutInMs: 30_000, randomize: true },
  run: ({ renderId, workspaceId }) => runReel(renderId, workspaceId),
  onFailure: async ({ payload }) => abandonReel(payload.renderId, payload.workspaceId, "failed"),
  onCancel: async ({ payload }) => abandonReel(payload.renderId, payload.workspaceId, "canceled"),
});
