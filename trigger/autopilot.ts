import { schedules, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { listAutopilotWorkspaces, runAutopilot } from "@/server/autopilot/engine";

/** One round of AutoPilot for one workspace. Everything it needs is read from the database. */
export const autopilotRun = schemaTask({
  id: "autopilot-run",
  schema: z.object({ workspaceId: z.uuid() }),
  // Triggered with the workspace as concurrency key: one round at a time each.
  queue: { concurrencyLimit: 1 },
  // The next round is the retry.
  retry: { maxAttempts: 1 },
  run: async ({ workspaceId }) => ({ result: await runAutopilot(workspaceId) }),
});

export const autopilotSchedule = schedules.task({
  id: "autopilot",
  cron: "*/10 * * * *",
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 1 },
  run: async () => {
    const ids = await listAutopilotWorkspaces();
    // A round that could not start before the next one is due is dropped.
    for (let start = 0; start < ids.length; start += 100) {
      await autopilotRun.batchTrigger(ids.slice(start, start + 100).map((workspaceId) => ({ payload: { workspaceId }, options: { concurrencyKey: workspaceId, ttl: "9m", tags: [`workspace_${workspaceId}`] } })));
    }
    return { workspaces: ids.length };
  },
});
