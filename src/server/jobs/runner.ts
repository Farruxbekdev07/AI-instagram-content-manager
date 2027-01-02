import "server-only";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { findPendingDeletion } from "../account-deletion";
import { AiProviderError } from "../ai/core/errors";
import type { AsyncOperations, ProviderAdapter } from "../ai/core/types";
import { ADAPTERS } from "../ai/providers";
import { AiBudgetError } from "../ai/spending";
import { getDb } from "../db/client";
import { generationJobs, workspaceMembers } from "../db/schema";
import { logger } from "../logger";
import { triggerQueue, type JobQueue } from "./queue";
import { dispatchJob, ensureReserved } from "./service";
import { ACTIVE, findJob, finishJob, isActive, owned, settleJob, type Job } from "./store";

const LEASE_MS = 5 * 60_000;
const MAX_DISPATCHES = 5;

export type RunnerContext = {
  /** Stable across retries of one run, so a retry takes its own lease back. */
  token: string;
  /** Durable wait; the runner may suspend the process during it. */
  sleep: (seconds: number) => Promise<void>;
  adapters?: Record<string, ProviderAdapter>;
};
/** `busy`: another run owns the job. Retryable problems are thrown instead. */
export type RunResult = "finished" | "busy" | "missing";

/** Nothing was started: the provider refused the request, or it was never sent. */
const rejected = (error: unknown, operations: AsyncOperations): error is AiProviderError => error instanceof AiProviderError
  && (["configuration", "not_sent"].includes(error.stage) || (error.httpStatus !== undefined && error.httpStatus >= 400 && (error.httpStatus < 500 || Boolean(operations.httpErrorsAreUnbilled))));
const retryable = (error: unknown) => !(error instanceof AiProviderError) || error.retryable;
const category = (error: unknown) => (error instanceof AiProviderError ? `${error.stage}${error.httpStatus ? `_${error.httpStatus}` : ""}` : "unexpected");

/** Nothing new should be produced for a workspace whose owner is leaving. */
export async function workspaceClosing(workspaceId: string): Promise<boolean> {
  const owners = await getDb().select({ userId: workspaceMembers.userId }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, "owner")));
  for (const { userId } of owners) if (await findPendingDeletion(userId)) return true;
  return false;
}

async function claim(workspaceId: string, jobId: string, token: string) {
  const [job] = await getDb().update(generationJobs)
    .set({ status: "running", leaseOwner: token, leaseUntil: new Date(Date.now() + LEASE_MS), attempts: sql`${generationJobs.attempts} + 1` })
    .where(and(owned(workspaceId, jobId), inArray(generationJobs.status, ACTIVE), or(isNull(generationJobs.leaseUntil), lt(generationJobs.leaseUntil, new Date()), eq(generationJobs.leaseOwner, token))))
    .returning();
  return job;
}

/** Writes only while this run still holds the job. */
async function updateHeld(job: Job, token: string, values: Partial<typeof generationJobs.$inferInsert>) {
  const [updated] = await getDb().update(generationJobs)
    .set({ ...values, leaseUntil: new Date(Date.now() + LEASE_MS) })
    .where(and(owned(job.workspaceId, job.id), eq(generationJobs.status, "running"), eq(generationJobs.leaseOwner, token)))
    .returning();
  return updated;
}

/** Another writer got there first: make sure a finished job is settled. */
async function lost(job: Job): Promise<RunResult> {
  const current = await findJob(job.workspaceId, job.id);
  if (!current) return "missing";
  if (isActive(current)) return "busy";
  await settleJob(current);
  return "finished";
}

async function finished(job: Job, outcome: Parameters<typeof finishJob>[1]): Promise<RunResult> {
  return (await finishJob(job, outcome)) ? "finished" : lost(job);
}

/** Asks the provider to stop. Unless it confirms there is no charge, assume one. */
async function stopOperation(operations: AsyncOperations, job: Job) {
  if (!operations.cancel || !job.operationId) return { kind: "unknown" as const };
  try {
    const { billed } = await operations.cancel({ model: job.model, operationId: job.operationId, correlationId: job.correlationId });
    return { kind: billed ? ("unknown" as const) : ("none" as const) };
  } catch (error) {
    logger.error("ai_job_provider_cancel_failed", error, { jobId: job.id });
    return { kind: "unknown" as const };
  }
}

/** Starts the provider operation once; returns the job with its operation ID. */
async function start(job: Job, operations: AsyncOperations, context: RunnerContext, adapters: Record<string, ProviderAdapter>): Promise<Job | RunResult> {
  if (job.startRequestedAt && !operations.idempotentStart) return finished(job, { status: "failed", errorCategory: "start_outcome_unknown" });
  if (job.cancelRequestedAt) return finished(job, { status: "canceled" });
  if (job.deadlineAt <= new Date()) return finished(job, { status: "failed", errorCategory: "timed_out" });
  if (await workspaceClosing(job.workspaceId)) return finished(job, { status: "canceled", errorCategory: "account_deletion" });
  try {
    await ensureReserved(job, adapters);
  } catch (error) {
    if (!(error instanceof AiBudgetError)) throw error;
    return finished(job, { status: "failed", errorCategory: `budget_${error.reason}` });
  }

  const [marked] = await getDb().update(generationJobs)
    .set({ startRequestedAt: job.startRequestedAt ?? new Date() })
    .where(and(owned(job.workspaceId, job.id), eq(generationJobs.status, "running"), eq(generationJobs.leaseOwner, context.token), isNull(generationJobs.cancelRequestedAt)))
    .returning();
  if (!marked) {
    const current = await findJob(job.workspaceId, job.id);
    if (current && isActive(current) && current.cancelRequestedAt) return finished(current, { status: "canceled" });
    return lost(job);
  }

  let operationId: string;
  try {
    ({ operationId } = await operations.start({ model: job.model, input: job.input, workspaceId: job.workspaceId, idempotencyKey: job.id, correlationId: job.correlationId }));
  } catch (error) {
    // Refused outright, and no earlier attempt either: nothing is running or billed.
    const refused = rejected(error, operations) && !job.startRequestedAt;
    if (refused) await updateHeld(marked, context.token, { startRequestedAt: null });
    if (retryable(error) && (refused || operations.idempotentStart)) throw error;
    return finished(marked, { status: "failed", errorCategory: refused || operations.idempotentStart ? category(error) : `start_outcome_unknown:${category(error)}` });
  }
  return (await updateHeld(marked, context.token, { operationId })) ?? lost(job);
}

export async function runJob(jobId: string, workspaceId: string, context: RunnerContext): Promise<RunResult> {
  const adapters = context.adapters ?? ADAPTERS;
  let job = await claim(workspaceId, jobId, context.token);
  if (!job) {
    const current = await findJob(workspaceId, jobId);
    return current ? lost(current) : "missing";
  }
  logger.info("ai_job_running", { jobId, correlationId: job.correlationId, attempt: job.attempts });
  try {
    return await advance(job, context, adapters);
  } catch (error) {
    // Kept on the row: if the runner gives up, this is why.
    await getDb().update(generationJobs).set({ errorCategory: category(error) })
      .where(and(owned(workspaceId, jobId), eq(generationJobs.status, "running"), eq(generationJobs.leaseOwner, context.token)))
      .catch((failure: unknown) => logger.error("ai_job_error_record_failed", failure, { jobId }));
    throw error;
  }
}

/** Takes a claimed job as far as it can go in this run. */
async function advance(claimed: Job, context: RunnerContext, adapters: Record<string, ProviderAdapter>): Promise<RunResult> {
  let job = claimed;
  const { id: jobId, workspaceId } = claimed;
  const operations = adapters[job.provider]?.operations;
  if (!operations) return finished(job, { status: "failed", errorCategory: "provider_unavailable" });

  if (!job.operationId) {
    const started = await start(job, operations, context, adapters);
    if (typeof started === "string") return started;
    job = started;
  }

  for (let delay = 5; ; delay = Math.min(delay * 2, 30)) {
    const request = { model: job.model, operationId: job.operationId!, input: job.input, correlationId: job.correlationId };
    let state;
    try {
      state = await operations.check(request);
    } catch (error) {
      if (retryable(error) && job.deadlineAt > new Date()) throw error;
      return finished(job, { status: "failed", errorCategory: category(error) });
    }
    if (state.status === "succeeded") {
      const measured = Object.values(state.units).some((value) => value > 0);
      const usage = measured ? { kind: "actual" as const, units: state.units } : { kind: "unknown" as const };
      let output = state.output;
      if (operations.persist) {
        if (await workspaceClosing(workspaceId)) return finished(job, { status: "canceled", errorCategory: "account_deletion", usage });
        // Copying can take minutes: renew the lease first.
        if (!(await updateHeld(job, context.token, {}))) return lost(job);
        try {
          output = await operations.persist({ workspaceId, jobId, model: job.model, input: job.input, output, correlationId: job.correlationId });
        } catch (error) {
          if (retryable(error) && job.deadlineAt > new Date()) throw error;
          return finished(job, { status: "failed", errorCategory: category(error), usage });
        }
      }
      return finished(job, { status: "succeeded", output, usage });
    }
    if (state.status === "failed") return finished(job, { status: "failed", errorCategory: state.errorCategory.slice(0, 80), usage: { kind: state.billed ? "unknown" : "none" } });

    const current = await findJob(workspaceId, jobId);
    if (!current || !isActive(current)) return lost(job);
    if (current.cancelRequestedAt || (await workspaceClosing(workspaceId))) return finished(current, { status: "canceled", usage: await stopOperation(operations, current) });
    if (current.deadlineAt <= new Date()) return finished(current, { status: "failed", errorCategory: "timed_out", usage: await stopOperation(operations, current) });
    if (!(await updateHeld(job, context.token, {}))) return lost(job);
    await context.sleep(delay);
  }
}

/** For a run that will not come back: retries used up, or canceled in the runner's dashboard. */
export async function abandonJob(jobId: string, workspaceId: string, token: string, status: "failed" | "canceled", errorCategory: string, adapters: Record<string, ProviderAdapter> = ADAPTERS): Promise<void> {
  const job = await findJob(workspaceId, jobId);
  if (!job) return;
  // A duplicate run that dies must not end a job another run is working on.
  if (job.leaseOwner && job.leaseOwner !== token && job.leaseUntil && job.leaseUntil > new Date()) return;
  const cause = errorCategory === "retries_exhausted" && job.errorCategory ? `${errorCategory}:${job.errorCategory}` : errorCategory;
  // Nobody will look at the operation again, so ask the provider to stop it.
  const operations = adapters[job.provider]?.operations;
  const usage = isActive(job) && operations && job.operationId ? await stopOperation(operations, job) : undefined;
  if (!(await finishJob(job, { status, errorCategory: cause, usage }))) await lost(job);
}

/**
 * The safety net for crashes the runner cannot report: settles finished jobs,
 * fails expired ones and sends stranded ones again.
 */
export async function reconcileJobs({ now = new Date(), limit = 50, queue = triggerQueue, adapters = ADAPTERS }: { now?: Date; limit?: number; queue?: JobQueue; adapters?: Record<string, ProviderAdapter> } = {}) {
  const summary = { settled: 0, expired: 0, redispatched: 0, failed: 0 };
  const idle = or(isNull(generationJobs.leaseUntil), lt(generationJobs.leaseUntil, now));
  const each = async (jobs: Job[], task: (job: Job) => Promise<void>) => {
    for (const job of jobs) {
      try {
        await task(job);
      } catch (error) {
        summary.failed += 1;
        logger.error("ai_job_reconcile_failed", error, { jobId: job.id });
      }
    }
  };
  const select = (condition: ReturnType<typeof and>) => getDb().select().from(generationJobs).where(condition).orderBy(generationJobs.updatedAt).limit(limit);

  await each(await select(and(isNull(generationJobs.settledAt), isNotNull(generationJobs.finishedAt))), async (job) => {
    await settleJob(job);
    summary.settled += 1;
  });
  await each(await select(and(inArray(generationJobs.status, ACTIVE), lt(generationJobs.deadlineAt, now), idle)), async (job) => {
    const operations = adapters[job.provider]?.operations;
    const usage = operations && job.operationId ? await stopOperation(operations, job) : undefined;
    if (await finishJob(job, { status: "failed", errorCategory: "timed_out", usage })) summary.expired += 1;
  });
  // Never dispatched, or silent for ten minutes. The lease and the start mark make a second run harmless.
  const stranded = and(
    inArray(generationJobs.status, ACTIVE), idle, lt(generationJobs.dispatches, MAX_DISPATCHES),
    or(
      and(isNull(generationJobs.triggerRunId), lt(generationJobs.createdAt, new Date(now.getTime() - 60_000))),
      lt(generationJobs.updatedAt, new Date(now.getTime() - 10 * 60_000)),
    ),
  );
  await each(await select(stranded), async (job) => {
    const [next] = await getDb().update(generationJobs).set({ dispatches: sql`${generationJobs.dispatches} + 1` }).where(owned(job.workspaceId, job.id)).returning();
    await dispatchJob(next, queue);
    summary.redispatched += 1;
  });
  return summary;
}
