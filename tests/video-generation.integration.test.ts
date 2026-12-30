import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: undefined as string | undefined }));
vi.mock("@/server/workspace-context", () => ({
  resolveWorkspaceContext: async () => ({ workspace: { id: session.workspaceId } }),
  resolveApiWorkspaceContext: async () => (session.workspaceId ? { workspace: { id: session.workspaceId } } : null),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@trigger.dev/sdk", () => ({ tasks: { trigger: vi.fn(async () => ({ id: "run_test" })) }, runs: { cancel: vi.fn() }, idempotencyKeys: { create: vi.fn(async (key: string) => key) } }));

import { tasks } from "@trigger.dev/sdk";
import { GET } from "@/app/api/video-jobs/route";
import { cancelVideoAction, generateVideoAction } from "@/features/video-generation/actions";
import { falAdapter, requestPath } from "@/server/ai/providers/fal";
import { getDb } from "@/server/db/client";
import { aiUsage, generationJobs, videoAssets, workspaces } from "@/server/db/schema";
import { isProviderMediaUrl } from "@/server/generated-video";
import type { JobQueue } from "@/server/jobs/queue";
import { abandonJob, runJob } from "@/server/jobs/runner";
import { cancelGeneration, getJob } from "@/server/jobs/service";
import { listVideoJobs, startVideoGeneration, videoGenerationStatus } from "@/server/video-generation";

const TEXT_MODEL = "acme/video/v1/text-to-video";
const IMAGE_MODEL = "acme/video/v1/image-to-video";
const OUTPUT_URL = "https://v3b.fal.media/files/out.mp4";
const MP4 = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypisom"), 1, 2, 3, 4]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown; bytes?: Uint8Array };
type Call = { method: string; url: string; headers: Record<string, string>; body?: unknown };

/** fal and the bucket, both faked: no test reaches the network. */
function fakeNetwork() {
  const calls: Call[] = [];
  const objects = new Map<string, unknown>();
  const fal = {
    submit: { body: { request_id: "req-1" } } as Reply,
    status: { body: { status: "COMPLETED" } } as Reply,
    result: { body: { video: { url: OUTPUT_URL } } } as Reply,
    cancel: { body: { status: "OK" } } as Reply,
    download: { bytes: MP4 } as Reply,
    storagePut: { status: 200 } as Reply,
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    calls.push({ method, url: input, headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    let reply: Reply;
    if (url.hostname === "storage.test") {
      reply = method === "PUT" ? fal.storagePut : { status: 204 };
      if (method === "PUT" && (reply.status ?? 200) < 300) objects.set(url.pathname, init.body);
      if (method === "DELETE") objects.delete(url.pathname);
    } else if (url.hostname === "v3b.fal.media") reply = fal.download;
    else if (url.pathname.endsWith("/status")) reply = fal.status;
    else if (url.pathname.endsWith("/cancel")) reply = fal.cancel;
    else if (url.pathname.includes("/requests/")) reply = fal.result;
    else reply = fal.submit;
    const status = reply.status ?? 200;
    if (status === 204) return new Response(null, { status });
    return new Response(reply.bytes ? (reply.bytes as BodyInit) : JSON.stringify(reply.body ?? {}), { status, headers: reply.headers });
  }));
  const to = (host: string) => calls.filter((call) => new URL(call.url).hostname === host);
  return { fal, calls, objects, to };
}

const fakeQueue = () => ({ isConfigured: () => true, dispatch: vi.fn(async () => `run_${randomUUID()}`), cancel: vi.fn(async () => undefined) }) satisfies JobQueue;

function stubConfig() {
  vi.stubEnv("FAL_KEY", "fal-test-key");
  vi.stubEnv("FAL_VIDEO_MODEL", TEXT_MODEL);
  vi.stubEnv("FAL_VIDEO_IMAGE_MODEL", IMAGE_MODEL);
  vi.stubEnv("FAL_VIDEO_DURATIONS", "5,8");
  vi.stubEnv("FAL_VIDEO_RESOLUTIONS", "540p,720p");
  vi.stubEnv("FAL_VIDEO_ASPECT_RATIOS", "9:16,16:9");
  vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ [TEXT_MODEL]: { videoSecond: 0.05 }, [IMAGE_MODEL]: { videoSecond: 0.05 } }));
  vi.stubEnv("TRIGGER_SECRET_KEY", "tr_test");
  vi.stubEnv("S3_ENDPOINT", "https://storage.test");
  vi.stubEnv("S3_REGION", "auto");
  vi.stubEnv("S3_BUCKET", "private");
  vi.stubEnv("S3_ACCESS_KEY_ID", "id");
  vi.stubEnv("S3_SECRET_ACCESS_KEY", "secret");
}

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "video", slug: `video-${id}` });
  return id;
}
const row = async (id: string) => (await getDb().select().from(generationJobs).where(eq(generationJobs.id, id)))[0];
const ledger = (workspaceId: string) => getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId));
const assets = (workspaceId: string) => getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId));
const settings = () => ({ prompt: "A barista pours latte art", durationSeconds: 5, aspectRatio: "9:16", resolution: "720p", requestKey: randomUUID() as string, correlationId: randomUUID() });
const run = (jobId: string, workspaceId: string, token = "run-1") => runJob(jobId, workspaceId, { token, sleep: async () => undefined });

describe.skipIf(!process.env.TEST_DATABASE_URL)("fal video generation", () => {
  let network: ReturnType<typeof fakeNetwork>;
  let queue: ReturnType<typeof fakeQueue>;
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });
  beforeEach(() => {
    stubConfig();
    network = fakeNetwork();
    queue = fakeQueue();
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await getDb().delete(generationJobs);
    session.workspaceId = undefined;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const start = async (extra: Partial<Parameters<typeof startVideoGeneration>[0]> = {}) => {
    const workspaceId = extra.workspaceId ?? (await createWorkspace());
    const { jobId } = await startVideoGeneration({ ...settings(), ...extra, workspaceId }, { queue });
    return { workspaceId, jobId };
  };

  it("names missing settings without their values, and starts nothing", async () => {
    vi.stubEnv("FAL_KEY", "");
    vi.stubEnv("FAL_VIDEO_DURATIONS", "");
    vi.stubEnv("AI_MODEL_PRICES", "");
    expect(videoGenerationStatus()).toEqual({ ready: false, missing: ["FAL_KEY", "FAL_VIDEO_DURATIONS"] });
    const workspaceId = await createWorkspace();
    await expect(startVideoGeneration({ ...settings(), workspaceId }, { queue })).rejects.toMatchObject({ reason: "unavailable" });
    expect(network.calls).toHaveLength(0);
  });

  it("requires a price for every configured video model", () => {
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ [TEXT_MODEL]: { videoSecond: 0.05 } }));
    expect(videoGenerationStatus()).toEqual({ ready: false, missing: ["AI_MODEL_PRICES (videoSecond for each video model)"] });
  });

  it("submits to the configured endpoint with the key, then stores the MP4 privately and bills once", async () => {
    const { workspaceId, jobId } = await start();
    expect(await ledger(workspaceId)).toHaveLength(1);
    expect(queue.dispatch).toHaveBeenCalledOnce();
    expect(await run(jobId, workspaceId)).toBe("finished");

    const [submit, status, result] = network.to("queue.fal.run");
    expect(submit).toMatchObject({ method: "POST", url: `https://queue.fal.run/${TEXT_MODEL}`, body: { prompt: "A barista pours latte art", duration: "5", resolution: "720p", aspect_ratio: "9:16" } });
    expect(submit.headers.authorization).toBe("Key fal-test-key");
    expect(status.url).toBe("https://queue.fal.run/acme/video/requests/req-1/status");
    expect(result.url).toBe("https://queue.fal.run/acme/video/requests/req-1");
    // The key never reaches the media host or the bucket.
    for (const call of [...network.to("v3b.fal.media"), ...network.to("storage.test")]) expect(call.headers.authorization).toBeUndefined();

    const key = `workspaces/${workspaceId}/videos/${jobId}.mp4`;
    expect([...network.objects.keys()]).toEqual([`/private/${key}`]);
    expect(await assets(workspaceId)).toMatchObject([{ id: jobId, storageKey: key, status: "uploaded", contentType: "video/mp4", sizeBytes: MP4.byteLength }]);
    const job = await getJob(workspaceId, jobId);
    expect(job).toMatchObject({ status: "succeeded", output: { assetId: jobId } });
    expect(JSON.stringify(job)).not.toMatch(/fal\.media|req-1/);
    const usage = await ledger(workspaceId);
    expect(usage).toHaveLength(1);
    expect(usage[0].costMicros).toBe(250_000);
    expect(await listVideoJobs(workspaceId)).toMatchObject([{ id: jobId, status: "succeeded", videoId: jobId, prompt: "A barista pours latte art", message: null }]);

    expect(await run(jobId, workspaceId, "run-2")).toBe("finished");
    expect(network.to("queue.fal.run")).toHaveLength(3);
  });

  it("keeps waiting while queued or in progress", async () => {
    for (const status of ["IN_QUEUE", "IN_PROGRESS"]) {
      network.fal.status = { status: 202, body: { status } };
      await expect(falAdapter.operations!.check({ model: TEXT_MODEL, operationId: "req-1", input: {}, correlationId: "c" })).resolves.toEqual({ status: "running" });
    }
  });

  it.each([
    ["a runner failure, which fal does not bill", { body: { status: "COMPLETED", error: "private prompt text", error_type: "runner_server_error" } }, {}, "fal_runner_server_error", 0],
    ["a rejected request", { body: { status: "COMPLETED", error: "bad", error_type: "bad_request" } }, {}, "fal_bad_request", 0.25],
    ["a rejected result", { body: { status: "COMPLETED" } }, { status: 422 }, "fal_result_422", 0.25],
    ["a result without a video", { body: { status: "COMPLETED" } }, { body: {} }, "fal_invalid_result", 0.25],
    ["a request fal no longer knows", { status: 404 }, {}, "fal_request_not_found", 0.25],
  ])("fails on %s", async (_name, status, result, errorCategory, cost) => {
    network.fal.status = status;
    network.fal.result = { ...network.fal.result, ...result };
    const { workspaceId, jobId } = await start();
    await run(jobId, workspaceId);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory });
    const spent = (await ledger(workspaceId)).reduce((sum, entry) => sum + (entry.costMicros ?? 0) / 1_000_000, 0);
    expect(spent).toBeCloseTo(cost as number);
    expect(await assets(workspaceId)).toHaveLength(0);
    expect(JSON.stringify(await row(jobId))).not.toContain("private prompt text");
  });

  it("releases the money when fal refuses the submission", async () => {
    network.fal.submit = { status: 422, body: { detail: "no" } };
    const { workspaceId, jobId } = await start();
    await run(jobId, workspaceId);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory: "provider_http_422" });
    expect((await ledger(workspaceId)).reduce((sum, entry) => sum + (entry.costMicros ?? 0) / 1_000_000, 0)).toBe(0);
    expect((await listVideoJobs(workspaceId))[0].message).toContain("rejected this prompt");
  });

  it("never repeats a submission whose outcome is unknown", async () => {
    network.fal.submit = { status: 200, body: {} };
    const { workspaceId, jobId } = await start();
    await run(jobId, workspaceId);
    await run(jobId, workspaceId, "run-2");
    expect(network.to("queue.fal.run")).toHaveLength(1);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory: "start_outcome_unknown:response_envelope" });
  });

  it("retries a temporary status error and a failed copy without generating again", async () => {
    const { workspaceId, jobId } = await start();
    network.fal.status = { status: 503 };
    await expect(run(jobId, workspaceId)).rejects.toMatchObject({ httpStatus: 503 });
    network.fal.status = { body: { status: "COMPLETED" } };
    network.fal.storagePut = { status: 500 };
    await expect(run(jobId, workspaceId)).rejects.toMatchObject({ stage: "output_storage" });
    expect((await getJob(workspaceId, jobId))!.status).toBe("running");
    expect(await assets(workspaceId)).toMatchObject([{ status: "pending" }]);
    expect((await listVideoJobs(workspaceId))[0].videoId).toBeNull();

    // 412: the object is already there from an earlier attempt.
    network.fal.storagePut = { status: 412 };
    expect(await run(jobId, workspaceId)).toBe("finished");
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "succeeded" });
    expect(await assets(workspaceId)).toMatchObject([{ status: "uploaded" }]);
    expect(network.to("queue.fal.run").filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("does not store a file that is not an MP4, and records that fal billed it", async () => {
    network.fal.download = { bytes: Uint8Array.from(Buffer.from("<html>nope</html>")) };
    const { workspaceId, jobId } = await start();
    await run(jobId, workspaceId);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory: "output_not_mp4" });
    expect(await assets(workspaceId)).toHaveLength(0);
    expect(network.to("storage.test")).toHaveLength(0);
    expect((await ledger(workspaceId))[0].costMicros).toBe(250_000);
  });

  it("downloads only from fal's media hosts", async () => {
    expect(isProviderMediaUrl(OUTPUT_URL)).toBe(true);
    for (const url of ["http://v3b.fal.media/a.mp4", "https://fal.media.evil.test/a.mp4", "https://evilfal.media/a.mp4", "https://169.254.169.254/", "https://user@v3b.fal.media/a.mp4", "file:///etc/passwd"]) {
      expect(isProviderMediaUrl(url)).toBe(false);
    }
    network.fal.result = { body: { video: { url: "https://internal.test/secret" } } };
    const { workspaceId, jobId } = await start();
    await run(jobId, workspaceId);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory: "output_untrusted_url" });
    expect(network.calls.some((call) => call.url.startsWith("https://internal.test"))).toBe(false);
  });

  it.each([
    ["removed from the queue", { status: 200 }, 0],
    ["only asked to stop", { status: 202 }, 0.25],
    ["already completed", { status: 400 }, 0.25],
  ])("cancels a running request that was %s", async (_name, reply, cost) => {
    network.fal.status = { status: 202, body: { status: "IN_QUEUE" } };
    network.fal.cancel = reply;
    const { workspaceId, jobId } = await start();
    await runJob(jobId, workspaceId, { token: "run-1", sleep: async () => void (await cancelGeneration(workspaceId, jobId, { queue })) });
    expect(network.to("queue.fal.run").at(-1)).toMatchObject({ method: "PUT", url: "https://queue.fal.run/acme/video/requests/req-1/cancel" });
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "canceled" });
    expect((await ledger(workspaceId)).reduce((sum, entry) => sum + (entry.costMicros ?? 0) / 1_000_000, 0)).toBeCloseTo(cost as number);
  });

  it("asks fal to stop when the job is abandoned", async () => {
    network.fal.status = { status: 503 };
    const { workspaceId, jobId } = await start();
    await expect(run(jobId, workspaceId)).rejects.toBeDefined();
    await abandonJob(jobId, workspaceId, "run-1", "failed", "retries_exhausted");
    expect(network.to("queue.fal.run").at(-1)!.url).toMatch(/\/cancel$/);
    expect(await getJob(workspaceId, jobId)).toMatchObject({ status: "failed", errorCategory: "retries_exhausted:provider_http_503" });
  });

  it("uses the image model, keeps the image private and removes it afterwards", async () => {
    const { workspaceId, jobId } = await start({ image: PNG });
    const [imagePath] = [...network.objects.keys()];
    expect(imagePath).toMatch(new RegExp(`^/private/workspaces/${workspaceId}/video-inputs/[0-9a-f-]{36}\\.png$`));
    await run(jobId, workspaceId);
    const submit = network.to("queue.fal.run")[0];
    expect(submit.url).toBe(`https://queue.fal.run/${IMAGE_MODEL}`);
    expect((submit.body as { image_url: string }).image_url).toContain("X-Amz-Signature=");
    expect(submit.body).not.toHaveProperty("aspect_ratio");
    expect(network.objects.has(imagePath)).toBe(false);
  });

  it("refuses files that are not images and settings the model does not offer before spending anything", async () => {
    const workspaceId = await createWorkspace();
    for (const extra of [{ image: Uint8Array.from(Buffer.from("<svg></svg>")) }, { durationSeconds: 60 }, { resolution: "4320p" }, { aspectRatio: "3:2" }, { prompt: "я".repeat(1200) }]) {
      await expect(startVideoGeneration({ ...settings(), ...extra, workspaceId }, { queue })).rejects.toMatchObject({ name: "VideoRequestError" });
    }
    expect(network.calls).toHaveLength(0);
    expect(await ledger(workspaceId)).toHaveLength(0);
  });

  it("creates one job for a repeated submission", async () => {
    const request = { ...settings(), image: PNG };
    const workspaceId = await createWorkspace();
    const first = await startVideoGeneration({ ...request, workspaceId }, { queue });
    const second = await startVideoGeneration({ ...request, workspaceId }, { queue });
    expect(second).toEqual({ jobId: first.jobId, repeated: true });
    expect(await ledger(workspaceId)).toHaveLength(1);
    expect(queue.dispatch).toHaveBeenCalledOnce();
  });

  it("enforces the daily and concurrency limits and leaves no stray image", async () => {
    vi.stubEnv("AI_DAILY_JOB_LIMIT", "1");
    const { workspaceId } = await start();
    await expect(start({ workspaceId, image: PNG })).rejects.toMatchObject({ reason: "daily_limit" });
    expect(network.objects.size).toBe(0);
    vi.stubEnv("AI_DAILY_JOB_LIMIT", "10");
    vi.stubEnv("AI_MAX_ACTIVE_JOBS_PER_WORKSPACE", "1");
    await expect(start({ workspaceId })).rejects.toMatchObject({ reason: "too_many_jobs" });
  });

  it("holds nothing when the budget is used up", async () => {
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.1");
    const workspaceId = await createWorkspace();
    await expect(startVideoGeneration({ ...settings(), workspaceId }, { queue })).rejects.toMatchObject({ name: "AiBudgetError" });
    expect(await ledger(workspaceId)).toHaveLength(0);
    expect(queue.dispatch).not.toHaveBeenCalled();
    expect((await listVideoJobs(workspaceId))[0]).toMatchObject({ status: "failed", message: expect.stringContaining("not charged") });
  });

  it("keeps one workspace's jobs and videos away from another", async () => {
    network.fal.status = { status: 202, body: { status: "IN_QUEUE" } };
    const owner = await start();
    session.workspaceId = await createWorkspace();
    expect(await (await GET()).json()).toEqual({ jobs: [] });
    expect(await cancelVideoAction(owner.jobId)).toEqual({ ok: false });
    expect((await row(owner.jobId)).cancelRequestedAt).toBeNull();
    session.workspaceId = owner.workspaceId;
    const body = await (await GET()).json();
    expect(body.jobs).toHaveLength(1);
    expect(Object.keys(body.jobs[0]).sort()).toEqual(["createdAt", "id", "message", "prompt", "status", "videoId"]);
    session.workspaceId = undefined;
    expect((await GET()).status).toBe(401);
  });

  it("takes the workspace from the session in the form action, never from the form", async () => {
    session.workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...settings(), workspaceId: other })) form.set(name, String(value));
    const state = await generateVideoAction({ status: "idle", message: "" }, form);
    expect(state.status).toBe("success");
    expect(await listVideoJobs(session.workspaceId)).toHaveLength(1);
    expect(await listVideoJobs(other)).toHaveLength(0);
  });

  const submitForm = async () => {
    const form = new FormData();
    for (const [name, value] of Object.entries(settings())) form.set(name, String(value));
    return generateVideoAction({ status: "idle", message: "" }, form);
  };

  it("does not say a video started when the runner refused the job", async () => {
    session.workspaceId = await createWorkspace();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(tasks.trigger).mockRejectedValueOnce(Object.assign(new Error("Invalid API key tr_secret"), { status: 401 }));
    const refused = await submitForm();
    expect(refused.message).toContain("has not been sent");
    const [job] = await listVideoJobs(session.workspaceId);
    expect(job.status).toBe("not_sent");
    const line = logged.mock.calls.map(([text]) => String(text)).find((text) => text.includes("ai_job_dispatch_failed"))!;
    expect(JSON.parse(line)).toMatchObject({ jobId: job.id, errorStatus: 401 });
    expect(line).not.toContain("tr_secret");
    // It can still be canceled, which releases the money.
    expect(await cancelVideoAction(job.id)).toEqual({ ok: true });
    expect((await listVideoJobs(session.workspaceId))[0].status).toBe("canceled");
    expect((await ledger(session.workspaceId)).reduce((sum, entry) => sum + (entry.costMicros ?? 0), 0)).toBe(0);

    expect((await submitForm()).message).toContain("Video generation started");
    expect((await listVideoJobs(session.workspaceId))[0].status).toBe("queued");
  });

  it("uses only the first two path segments for queue requests", () => {
    expect(requestPath("fal-ai/pixverse/v5.6/text-to-video", "abc")).toBe("fal-ai/pixverse/requests/abc");
  });
});
