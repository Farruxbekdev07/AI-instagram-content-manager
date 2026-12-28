import { schedules, schemaTask, wait } from "@trigger.dev/sdk";
import { z } from "zod";
import { abandonJob, reconcileJobs, runJob } from "@/server/jobs/runner";

/** Runs one stored job. The payload carries IDs only; everything else is read from the database. */
export const aiGenerationJob = schemaTask({
  id: "ai-generation-job",
  schema: z.object({ jobId: z.uuid(), workspaceId: z.uuid() }),
  // Applied per concurrency key, which is the workspace.
  queue: { concurrencyLimit: 3 },
  retry: { maxAttempts: 5, factor: 2, minTimeoutInMs: 2_000, maxTimeoutInMs: 60_000, randomize: true },
  run: ({ jobId, workspaceId }, { ctx }) => runJob(jobId, workspaceId, { token: ctx.run.id, sleep: async (seconds) => { await wait.for({ seconds }); } }),
  onFailure: async ({ payload, ctx }) => abandonJob(payload.jobId, payload.workspaceId, ctx.run.id, "failed", "retries_exhausted"),
  onCancel: async ({ payload, ctx }) => abandonJob(payload.jobId, payload.workspaceId, ctx.run.id, "canceled", "run_canceled"),
});

export const aiJobReconciliation = schedules.task({
  id: "ai-job-reconciliation",
  cron: "*/5 * * * *",
  run: () => reconcileJobs(),
});
