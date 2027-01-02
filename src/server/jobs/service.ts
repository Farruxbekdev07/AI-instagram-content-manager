import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, count, desc, eq, gt, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm";
import type { ProviderAdapter, TaskType } from "../ai/core/types";
import { modelKey, type ModelDefinition } from "../ai/model-registry";
import { ADAPTERS } from "../ai/providers";
import { operationalLimit } from "../ai/operational-limits";
import { planRoute, type ModelSelection } from "../ai/routing";
import { AiBudgetError, createUsageMeter } from "../ai/spending";
import { billingEnabled, type ChargeKind } from "../billing/config";
import { holdCredits } from "../billing/credits";
import { getDb } from "../db/client";
import { aiUsage, generationJobs } from "../db/schema";
import { logger } from "../logger";
import { triggerQueue, type JobQueue } from "./queue";
import { ACTIVE, findJob, finishJob, isActive, jobReservationId, owned, settleJob, type Job } from "./store";

export type JobKind = Extract<TaskType, "image_generation" | "video_generation" | "audio_generation" | "avatar_generation">;
/** What customers pay for. Kinds without a price are refused while billing is on. */
const CHARGES: Partial<Record<JobKind, ChargeKind>> = { audio_generation: "voice", video_generation: "video" };
/** How far back provider failures count against new jobs. */
export const PROVIDER_HEALTH_WINDOW_MS = 5 * 60_000;
// Matches the stored category itself or the cause after "retries_exhausted:" and "start_outcome_unknown:".
const OUTAGE_CATEGORY = /(^|:)(provider_)?(transport|deadline|http_(401|402|403|429|5\d\d))$/;
export const JOB_DEADLINE_MS = 60 * 60 * 1000;

const JOB_ERRORS = {
  unavailable: "This kind of generation is not available.",
  too_many_jobs: "Too many generations are already running.",
  daily_limit: "Your workspace reached its daily limit for this kind of generation.",
  busy: "The service is busy. Try again in a few minutes.",
  provider_unavailable: "The provider keeps failing. Try again in a few minutes. Nothing was charged.",
  key_conflict: "This request key was already used for something else.",
} as const;

export class JobError extends Error {
  constructor(readonly reason: keyof typeof JOB_ERRORS) {
    super(JOB_ERRORS[reason]);
    this.name = "JobError";
  }
}

export type JobDeps = { adapters?: Record<string, ProviderAdapter>; catalog?: readonly ModelDefinition[]; queue?: JobQueue };

/** What callers may see: no operation IDs, leases or billing internals. */
export const jobView = ({ id, kind, provider, model, status, output, errorCategory, correlationId, createdAt, finishedAt, triggerRunId }: Job) =>
  ({ id, kind, provider, model, status, output, errorCategory, correlationId, createdAt, finishedAt, dispatched: triggerRunId !== null });
export type JobView = ReturnType<typeof jobView>;

/** Holds the job's worst-case cost. Repeating it changes nothing. */
export async function ensureReserved(job: Job, adapters: Record<string, ProviderAdapter>): Promise<void> {
  const operations = adapters[job.provider]?.operations;
  if (!operations) throw new JobError("unavailable");
  const [existing] = await getDb().select({ id: aiUsage.id }).from(aiUsage).where(and(eq(aiUsage.workspaceId, job.workspaceId), eq(aiUsage.id, jobReservationId(job)))).limit(1);
  if (existing) return;
  const bound = operations.maxUnits(job.model, job.input);
  // Without a bound there is nothing to hold against the budget.
  if (!Object.values(bound).some((value) => value > 0)) throw new AiBudgetError("misconfigured");
  try {
    await createUsageMeter({ workspaceId: job.workspaceId, runId: job.id }).meter.reserve({ provider: job.provider, model: job.model, bound, operationKey: "job" });
  } catch (error) {
    // Someone else reserved it between the check and here.
    if (!(error instanceof Error && error.name === "AiDuplicateUsageError")) throw error;
  }
}

/** Sends a job to the runner. A failure leaves it queued for reconciliation. */
export async function dispatchJob(job: Job, queue: JobQueue = triggerQueue): Promise<void> {
  try {
    const triggerRunId = await queue.dispatch(job);
    await getDb().update(generationJobs).set({ triggerRunId }).where(owned(job.workspaceId, job.id));
    logger.info("ai_job_dispatched", { jobId: job.id, correlationId: job.correlationId, triggerRunId });
  } catch (error) {
    logger.error("ai_job_dispatch_failed", error, { jobId: job.id, correlationId: job.correlationId });
  }
}

/**
 * The only way to start a long generation. `workspaceId` must come from the
 * signed-in session, never from the client. Repeating a key returns the same job.
 */
export async function enqueueGeneration(
  request: { workspaceId: string; kind: JobKind; input: unknown; idempotencyKey: string; correlationId: string; selection?: Pick<ModelSelection, "modelKey"> },
  deps: JobDeps = {},
): Promise<JobView> {
  const { adapters = ADAPTERS, catalog, queue = triggerQueue } = deps;
  const { workspaceId, kind, idempotencyKey, correlationId } = request;
  if (!idempotencyKey || idempotencyKey.length > 200) throw new JobError("key_conflict");
  const byKey = and(eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.idempotencyKey, idempotencyKey));

  const repeat = (job: Job, input: unknown) => {
    if (job.kind !== kind || !isDeepStrictEqual(job.input, input)) throw new JobError("key_conflict");
    return jobView(job);
  };

  if (!queue.isConfigured()) throw new JobError("unavailable");
  let model: ModelDefinition;
  try {
    // One model and no fallback: a paid job is never silently substituted.
    model = planRoute(kind, { catalog, selection: request.selection }).models[0];
  } catch {
    throw new JobError("unavailable");
  }
  const operations = adapters[model.provider]?.operations;
  const chargeKind = CHARGES[kind];
  if (!operations || (!chargeKind && billingEnabled())) throw new JobError("unavailable");
  // Stored as JSON, so compare it the way it will read back.
  const input: unknown = JSON.parse(JSON.stringify(operations.inputSchema.parse(request.input)));

  const { job, created } = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ai-jobs:${workspaceId}`}, 0))`);
    const [existing] = await tx.select().from(generationJobs).where(byKey).limit(1);
    if (existing) return { job: existing, created: false };
    const [active] = await tx.select({ total: count() }).from(generationJobs).where(and(eq(generationJobs.workspaceId, workspaceId), inArray(generationJobs.status, ACTIVE)));
    if (active.total >= operationalLimit("AI_MAX_ACTIVE_JOBS_PER_WORKSPACE")) throw new JobError("too_many_jobs");
    // Every job that may have cost money counts; ones the provider never saw and that ended do not.
    const [today] = await tx.select({ total: count() }).from(generationJobs).where(and(
      eq(generationJobs.workspaceId, workspaceId), eq(generationJobs.kind, kind), gt(generationJobs.createdAt, new Date(Date.now() - 24 * 60 * 60_000)),
      or(notInArray(generationJobs.status, ["failed", "canceled"]), isNotNull(generationJobs.startRequestedAt)),
    ));
    if (today.total >= operationalLimit(kind === "audio_generation" ? "AI_DAILY_VOICE_LIMIT" : "AI_DAILY_JOB_LIMIT")) throw new JobError("daily_limit");
    const id = randomUUID();
    if (chargeKind) await holdCredits(tx, { workspaceId, reference: id, kind: chargeKind, videoSeconds: operations.maxUnits(model.modelId, input).videoSeconds });
    // Backpressure per provider across all workspaces. Expired jobs do not hold a place.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai-jobs:global', 0))`);
    const [queued] = await tx.select({ total: count() }).from(generationJobs)
      .where(and(eq(generationJobs.provider, model.provider), inArray(generationJobs.status, ACTIVE), gt(generationJobs.deadlineAt, new Date())));
    if (queued.total >= operationalLimit("AI_MAX_ACTIVE_JOBS")) throw new JobError("busy");
    // Breaker for jobs, read from the database because workers are separate processes.
    const threshold = operationalLimit("AI_CIRCUIT_FAILURES");
    if (threshold) {
      const recent = await tx.select({ status: generationJobs.status, errorCategory: generationJobs.errorCategory }).from(generationJobs)
        .where(and(eq(generationJobs.provider, model.provider), inArray(generationJobs.status, ["succeeded", "failed"]), gt(generationJobs.finishedAt, new Date(Date.now() - PROVIDER_HEALTH_WINDOW_MS))))
        .orderBy(desc(generationJobs.finishedAt)).limit(threshold);
      if (recent.length === threshold && recent.every((job) => job.status === "failed" && OUTAGE_CATEGORY.test(job.errorCategory ?? ""))) throw new JobError("provider_unavailable");
    }
    const [inserted] = await tx.insert(generationJobs)
      .values({ id, workspaceId, kind, provider: model.provider, model: model.modelId, idempotencyKey, correlationId, input, deadlineAt: new Date(Date.now() + JOB_DEADLINE_MS) })
      .returning();
    return { job: inserted, created: true };
  });
  if (!created) return repeat(job, input);
  logger.info("ai_job_created", { jobId: job.id, correlationId, kind, model: modelKey(model) });

  try {
    await ensureReserved(job, adapters);
  } catch (error) {
    await finishJob(job, { status: "failed", errorCategory: error instanceof AiBudgetError ? `budget_${error.reason}` : "reservation_failed" }, { neverStarted: true });
    throw error;
  }
  const current = (await findJob(workspaceId, job.id))!;
  // Canceled while reserving: release what was just held.
  if (!isActive(current)) await settleJob(current);
  else await dispatchJob(current, queue);
  return jobView((await findJob(workspaceId, job.id))!);
}

export async function getJob(workspaceId: string, jobId: string): Promise<JobView | null> {
  const job = await findJob(workspaceId, jobId);
  return job ? jobView(job) : null;
}

/**
 * Stops a job. One the provider never saw is canceled and released at once;
 * otherwise the worker is asked to stop, and may find it already finished.
 */
export async function cancelGeneration(workspaceId: string, jobId: string, deps: Pick<JobDeps, "queue"> = {}): Promise<JobView | null> {
  const { queue = triggerQueue } = deps;
  const [requested] = await getDb().update(generationJobs).set({ cancelRequestedAt: new Date() })
    .where(and(owned(workspaceId, jobId), inArray(generationJobs.status, ACTIVE))).returning();
  if (requested && (await finishJob(requested, { status: "canceled" }, { neverStarted: true })) && requested.triggerRunId) {
    await queue.cancel(requested.triggerRunId).catch((error) => logger.error("ai_job_run_cancel_failed", error, { jobId }));
  }
  return getJob(workspaceId, jobId);
}
