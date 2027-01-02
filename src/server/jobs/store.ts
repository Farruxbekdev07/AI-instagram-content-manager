import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { logger } from "../logger";
import type { CallUsage } from "../ai/core/types";
import { reservationId, settleUsage } from "../ai/spending";
import { settleCredits } from "../billing/credits";
import { getDb } from "../db/client";
import { generationJobs } from "../db/schema";
import { removeInputImage } from "../video-inputs";

export type Job = typeof generationJobs.$inferSelect;
export const ACTIVE: Job["status"][] = ["queued", "running"];
export const isActive = (job: Job) => ACTIVE.includes(job.status);

/** The ledger row of a job; fixed by its IDs, so it can only be reserved once. */
export const jobReservationId = (job: Pick<Job, "id" | "workspaceId">) => reservationId(job.workspaceId, job.id, "job");

/** Every read and write of one job is scoped to its workspace. */
export const owned = (workspaceId: string, jobId: string) => and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.id, jobId));

export async function findJob(workspaceId: string, jobId: string): Promise<Job | undefined> {
  const [job] = await getDb().select().from(generationJobs).where(owned(workspaceId, jobId)).limit(1);
  return job;
}

/**
 * Customers pay for a result, or for one they stopped after the provider began
 * to bill it. A failure is never their cost, whatever it cost us.
 */
const isChargeable = (job: Job) => job.status === "succeeded"
  || (job.status === "canceled" && job.cancelRequestedAt !== null && (job.finalUsage as CallUsage).kind !== "none");

/**
 * Applies a finished job's billing decision, to our costs and to the customer's credits.
 * Both ignore a second settlement, so this is safe to call any number of times.
 */
export async function settleJob(job: Job): Promise<void> {
  if (isActive(job) || !job.finalUsage) return;
  await settleUsage({ workspaceId: job.workspaceId, id: jobReservationId(job), usage: job.finalUsage as CallUsage });
  await settleCredits({ workspaceId: job.workspaceId, reference: job.id, charge: isChargeable(job) });
  await getDb().update(generationJobs).set({ settledAt: new Date() }).where(owned(job.workspaceId, job.id));
}

export type Outcome = {
  status: "succeeded" | "failed" | "canceled";
  errorCategory?: string;
  output?: unknown;
  /** Omit when nobody knows: released if the provider was never called, otherwise kept. */
  usage?: CallUsage;
};

/**
 * Moves an active job to its final state and settles it. Only the first caller
 * wins. With `neverStarted` it applies only if the provider was not called.
 */
export async function finishJob(job: Pick<Job, "id" | "workspaceId">, outcome: Outcome, { neverStarted = false } = {}): Promise<boolean> {
  const fallback = sql`case when ${generationJobs.startRequestedAt} is null then '{"kind":"none"}'::jsonb else '{"kind":"unknown"}'::jsonb end`;
  const [finished] = await getDb().update(generationJobs)
    .set({ status: outcome.status, errorCategory: outcome.errorCategory ?? null, output: outcome.output ?? null, finalUsage: outcome.usage ?? fallback, finishedAt: new Date(), leaseOwner: null, leaseUntil: null })
    .where(and(owned(job.workspaceId, job.id), inArray(generationJobs.status, ACTIVE), neverStarted ? sql`${generationJobs.startRequestedAt} is null` : undefined))
    .returning();
  if (!finished) return false;
  logger.info("ai_job_finished", { jobId: finished.id, correlationId: finished.correlationId, status: finished.status, ...(finished.errorCategory ? { errorCategory: finished.errorCategory } : {}) });
  await settleJob(finished);
  // The provider no longer needs the starting image.
  await removeInputImage(finished.workspaceId, finished.input);
  return true;
}
