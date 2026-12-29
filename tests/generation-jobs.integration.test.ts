import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiProviderError } from "@/server/ai/core/errors";
import type { AsyncOperations, OperationState, ProviderAdapter } from "@/server/ai/core/types";
import type { ModelDefinition } from "@/server/ai/model-registry";
import { requestAccountDeletion } from "@/server/account-deletion";
import { getDb } from "@/server/db/client";
import { aiUsage, generationJobs, users, workspaceMembers, workspaces } from "@/server/db/schema";
import type { JobQueue } from "@/server/jobs/queue";
import { abandonJob, reconcileJobs, runJob } from "@/server/jobs/runner";
import { cancelGeneration, enqueueGeneration, getJob, MAX_ACTIVE_JOBS_PER_WORKSPACE } from "@/server/jobs/service";
import { jobReservationId } from "@/server/jobs/store";

// A stand-in that exists only in tests: no real video provider is connected.
const catalog: ModelDefinition[] = [{ provider: "test-provider", modelId: "test-video", capabilities: ["video-generation"], inputs: ["text"], outputs: ["video"], limits: {}, qualityRank: 1, status: "available" }];
const done: OperationState<unknown> = { status: "succeeded", output: { assetKey: "out.mp4" }, units: { videoSeconds: 4 } };
const failure = (httpStatus?: number, retry = true) => new AiProviderError({ message: "x", correlationId: "c", stage: httpStatus ? "provider_http" : "provider_transport", httpStatus, retryable: retry });

function provider(overrides: Partial<AsyncOperations<{ topic: string }>> = {}) {
  const operations = {
    inputSchema: z.object({ topic: z.string().min(1) }),
    maxUnits: () => ({ videoSeconds: 10 }),
    idempotentStart: false,
    start: vi.fn(async () => ({ operationId: "op-1" })),
    check: vi.fn(async (): Promise<OperationState<unknown>> => done),
    cancel: vi.fn(async () => ({ billed: false })),
    ...overrides,
  };
  const adapters: Record<string, ProviderAdapter> = { "test-provider": { id: "test-provider", capabilities: ["video-generation"], operations } };
  return { operations, adapters };
}
const fakeQueue = () => ({ isConfigured: () => true, dispatch: vi.fn(async () => `run_${randomUUID()}`), cancel: vi.fn(async () => undefined) }) satisfies JobQueue;

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "jobs", slug: `jobs-${id}` });
  return id;
}
const row = async (id: string) => (await getDb().select().from(generationJobs).where(eq(generationJobs.id, id)))[0];
const ledger = (workspaceId: string) => getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId));

async function setup(overrides: Partial<AsyncOperations<{ topic: string }>> = {}) {
  const workspaceId = await createWorkspace();
  const { operations, adapters } = provider(overrides);
  const queue = fakeQueue();
  const request = { workspaceId, kind: "video_generation" as const, input: { topic: "t" }, idempotencyKey: randomUUID() as string, correlationId: randomUUID() };
  const enqueue = (extra: Partial<typeof request> = {}) => enqueueGeneration({ ...request, ...extra }, { adapters, catalog, queue });
  const run = (jobId: string, token = "run-1", sleep = async (_seconds: number) => undefined as void) => runJob(jobId, workspaceId, { token, sleep, adapters });
  return { workspaceId, operations, adapters, queue, enqueue, run };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("durable generation jobs", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });
  beforeEach(() => {
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "test-video": { videoSecond: 0.1 } }));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(async () => {
    // Jobs are global to reconciliation, so none may outlive its test.
    await getDb().delete(generationJobs);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("says why a job ran out of retries", async () => {
    const { workspaceId, enqueue, run } = await setup({ check: vi.fn(async () => { throw failure(503); }) });
    const job = await enqueue();
    await expect(run(job.id)).rejects.toMatchObject({ httpStatus: 503, retryable: true });
    await abandonJob(job.id, workspaceId, "run-1", "failed", "retries_exhausted");
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "failed", errorCategory: "retries_exhausted:provider_http_503" });
  });

  it("forgets an earlier failure once a retry succeeds", async () => {
    const check = vi.fn(async (): Promise<OperationState<unknown>> => done).mockRejectedValueOnce(failure(503));
    const { workspaceId, enqueue, run } = await setup({ check });
    const job = await enqueue();
    await expect(run(job.id)).rejects.toMatchObject({ httpStatus: 503 });
    expect(await run(job.id)).toBe("finished");
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "succeeded" });
    expect((await row(job.id)).errorCategory).toBeNull();
  });

  it("reserves before dispatch and bills the measured units once", async () => {
    const { workspaceId, enqueue, run, operations, queue } = await setup();
    const job = await enqueue();
    expect(job).toMatchObject({ status: "queued", provider: "test-provider", model: "test-video" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "reserved", costMicros: 1_000_000 }]);
    expect(queue.dispatch).toHaveBeenCalledTimes(1);

    expect(await run(job.id)).toBe("finished");
    expect(await run(job.id, "run-2")).toBe("finished");
    expect(operations.start).toHaveBeenCalledTimes(1);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "succeeded", output: { assetKey: "out.mp4" } });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "billed", costMicros: 400_000 }]);
  });

  it("returns the same job for a repeated or concurrent request, and refuses a reused key", async () => {
    const { workspaceId, enqueue, queue } = await setup();
    const [first, second] = await Promise.all([enqueue(), enqueue()]);
    const third = await enqueue();
    expect(new Set([first.id, second.id, third.id]).size).toBe(1);
    expect(queue.dispatch).toHaveBeenCalledTimes(1);
    expect(await ledger(workspaceId)).toHaveLength(1);
    await expect(enqueue({ input: { topic: "other" } })).rejects.toMatchObject({ reason: "key_conflict" });
  });

  it("starts the provider once when two runs race", async () => {
    const { enqueue, run, operations } = await setup();
    const job = await enqueue();
    const results = await Promise.all([run(job.id, "a"), run(job.id, "b")]);
    expect(results).toContain("finished");
    expect(operations.start).toHaveBeenCalledTimes(1);
  });

  it("waits while the provider works, and resumes after a failed status check without restarting", async () => {
    const check = vi.fn<() => Promise<OperationState<unknown>>>().mockResolvedValueOnce({ status: "running" }).mockRejectedValueOnce(failure(503)).mockResolvedValue(done);
    const { workspaceId, enqueue, run, operations } = await setup({ check });
    const sleep = vi.fn(async () => undefined);
    const job = await enqueue();
    await expect(run(job.id, "run-1", sleep)).rejects.toBeInstanceOf(AiProviderError);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "reserved" }]);
    expect(await run(job.id)).toBe("finished");
    expect(operations.start).toHaveBeenCalledTimes(1);
    expect((await row(job.id)).attempts).toBe(2);
  });

  it("retries a refused start, then releases when retries run out", async () => {
    const start = vi.fn(async () => { throw failure(429); });
    const { workspaceId, enqueue, run } = await setup({ start });
    const job = await enqueue();
    await expect(run(job.id)).rejects.toBeInstanceOf(AiProviderError);
    await expect(run(job.id)).rejects.toBeInstanceOf(AiProviderError);
    await abandonJob(job.id, workspaceId, "run-1", "failed", "retries_exhausted");
    await abandonJob(job.id, workspaceId, "run-1", "failed", "retries_exhausted");
    expect(start).toHaveBeenCalledTimes(2);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "failed", errorCategory: "retries_exhausted:provider_http_429" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "not_billed", costMicros: 0 }]);
  });

  it("never repeats a start whose outcome is unknown, and keeps the charge", async () => {
    const start = vi.fn(async () => { throw failure(); });
    const { workspaceId, enqueue, run } = await setup({ start });
    const job = await enqueue();
    await run(job.id);
    await run(job.id);
    expect(start).toHaveBeenCalledTimes(1);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "failed", errorCategory: "start_outcome_unknown" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "assumed_billed", costMicros: 1_000_000 }]);
  });

  it("repeats an ambiguous start only when the provider deduplicates it", async () => {
    const start = vi.fn<() => Promise<{ operationId: string }>>().mockRejectedValueOnce(failure()).mockResolvedValue({ operationId: "op-1" });
    const { enqueue, run, workspaceId } = await setup({ start, idempotentStart: true });
    const job = await enqueue();
    await expect(run(job.id)).rejects.toBeInstanceOf(AiProviderError);
    await run(job.id);
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[0]).toEqual(start.mock.calls[1]);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "succeeded" });
  });

  it.each([[false, "not_billed"], [true, "assumed_billed"]])("settles a provider failure (billed: %s)", async (billed, outcome) => {
    const { workspaceId, enqueue, run } = await setup({ check: vi.fn(async () => ({ status: "failed" as const, errorCategory: "content_rejected", billed })) });
    const job = await enqueue();
    await run(job.id);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "failed", errorCategory: "content_rejected" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome }]);
  });

  it("cancels an unstarted job at once and releases it", async () => {
    const { workspaceId, enqueue, run, operations, queue } = await setup();
    const job = await enqueue();
    expect(await cancelGeneration(workspaceId, job.id, { queue })).toMatchObject({ status: "canceled" });
    expect(await cancelGeneration(workspaceId, job.id, { queue })).toMatchObject({ status: "canceled" });
    await run(job.id);
    expect(operations.start).not.toHaveBeenCalled();
    expect(queue.cancel).toHaveBeenCalledTimes(1);
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "not_billed", costMicros: 0 }]);
  });

  it("asks the provider to stop a running job", async () => {
    const context = await setup({ check: vi.fn(async () => ({ status: "running" as const })) });
    const { workspaceId, enqueue, run, operations, queue } = context;
    const job = await enqueue();
    await run(job.id, "run-1", async () => { await cancelGeneration(workspaceId, job.id, { queue }); });
    expect(operations.cancel).toHaveBeenCalledTimes(1);
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "canceled" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "not_billed" }]);
  });

  it("does not let a duplicate run end a job another run holds", async () => {
    const { workspaceId, enqueue } = await setup();
    const job = await enqueue();
    await getDb().update(generationJobs).set({ status: "running", leaseOwner: "owner", leaseUntil: new Date(Date.now() + 60_000) }).where(eq(generationJobs.id, job.id));
    await abandonJob(job.id, workspaceId, "duplicate", "canceled", "run_canceled");
    expect((await row(job.id)).status).toBe("running");
  });

  it("hides and protects a job from other workspaces", async () => {
    const mine = await setup();
    const job = await mine.enqueue();
    const other = await createWorkspace();
    expect(await getJob(other, job.id)).toBeNull();
    expect(await cancelGeneration(other, job.id, { queue: mine.queue })).toBeNull();
    expect(await runJob(job.id, other, { token: "x", sleep: async () => undefined, adapters: mine.adapters })).toBe("missing");
    await abandonJob(job.id, other, "x", "failed", "x");
    expect(mine.operations.start).not.toHaveBeenCalled();
    expect((await row(job.id)).status).toBe("queued");
    expect(await ledger(mine.workspaceId)).toMatchObject([{ outcome: "reserved" }]);
  });

  it("limits how many jobs a workspace runs at once", async () => {
    const { enqueue } = await setup();
    for (let index = 0; index < MAX_ACTIVE_JOBS_PER_WORKSPACE; index += 1) await enqueue({ idempotencyKey: `k${index}` });
    await expect(enqueue({ idempotencyKey: "extra" })).rejects.toMatchObject({ reason: "too_many_jobs" });
  });

  it("enforces the budget before anything is dispatched", async () => {
    vi.stubEnv("AI_GLOBAL_DAILY_BUDGET_USD", "0");
    const { workspaceId, enqueue, queue, operations } = await setup();
    await expect(enqueue()).rejects.toMatchObject({ name: "AiBudgetError" });
    expect(queue.dispatch).not.toHaveBeenCalled();
    expect(operations.start).not.toHaveBeenCalled();
    expect(await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, workspaceId))).toMatchObject([{ status: "failed", errorCategory: "budget_exhausted" }]);
    expect(await ledger(workspaceId)).toHaveLength(0);
  });

  it("refuses work when no runner or capable provider is configured", async () => {
    const workspaceId = await createWorkspace();
    const request = { workspaceId, kind: "video_generation" as const, input: { topic: "t" }, idempotencyKey: "k", correlationId: "c" };
    await expect(enqueueGeneration(request, { queue: fakeQueue() })).rejects.toMatchObject({ reason: "unavailable" });
    vi.stubEnv("TRIGGER_SECRET_KEY", "");
    await expect(enqueueGeneration(request, { adapters: provider().adapters, catalog })).rejects.toMatchObject({ reason: "unavailable" });
    expect(await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, workspaceId))).toHaveLength(0);
  });

  it("does not start work for an account awaiting deletion", async () => {
    const { workspaceId, enqueue, run, operations } = await setup();
    const id = randomUUID();
    const [user] = await getDb().insert(users).values({ authSubject: `auth_${id}`, email: `${id}@example.test` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
    const job = await enqueue();
    await requestAccountDeletion(user.id);
    await run(job.id);
    expect(operations.start).not.toHaveBeenCalled();
    expect(await getJob(workspaceId, job.id)).toMatchObject({ status: "canceled", errorCategory: "account_deletion" });
    expect(await ledger(workspaceId)).toMatchObject([{ outcome: "not_billed" }]);
    await getDb().delete(workspaces).where(and(eq(workspaces.id, workspaceId)));
  });

  it("reconciles stranded, expired and unsettled jobs", async () => {
    const stranded = await setup();
    stranded.queue.dispatch.mockRejectedValueOnce(new Error("runner down"));
    const lost = await stranded.enqueue();
    expect(lost.status).toBe("queued");
    const soon = new Date(Date.now() + 2 * 60_000);
    expect(await reconcileJobs({ now: soon, queue: stranded.queue, adapters: stranded.adapters })).toMatchObject({ redispatched: 1 });
    expect(stranded.queue.dispatch).toHaveBeenCalledTimes(2);

    const late = new Date(Date.now() + 2 * 60 * 60_000);
    expect(await reconcileJobs({ now: late, queue: stranded.queue, adapters: stranded.adapters })).toMatchObject({ expired: 1 });
    expect(await getJob(stranded.workspaceId, lost.id)).toMatchObject({ status: "failed", errorCategory: "timed_out" });
    expect(await ledger(stranded.workspaceId)).toMatchObject([{ outcome: "not_billed" }]);

    // A crash after deciding the outcome but before the ledger write.
    const crashed = await setup();
    const job = await crashed.enqueue();
    await getDb().update(generationJobs).set({ status: "succeeded", finishedAt: new Date(), finalUsage: { kind: "actual", units: { videoSeconds: 2 } } }).where(eq(generationJobs.id, job.id));
    expect(await reconcileJobs({ queue: crashed.queue, adapters: crashed.adapters })).toMatchObject({ settled: 1 });
    expect(await reconcileJobs({ queue: crashed.queue, adapters: crashed.adapters })).toMatchObject({ settled: 0 });
    expect(await ledger(crashed.workspaceId)).toMatchObject([{ id: jobReservationId({ id: job.id, workspaceId: crashed.workspaceId }), outcome: "billed", costMicros: 200_000 }]);
  });
});
