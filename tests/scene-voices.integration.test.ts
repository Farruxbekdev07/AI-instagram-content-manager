import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({
  resolveWorkspaceContext: async () => ({ workspace: { id: session.workspaceId } }),
  resolveApiWorkspaceContext: async () => (session.workspaceId ? { workspace: { id: session.workspaceId } } : null),
}));
vi.mock("@trigger.dev/sdk", () => ({ tasks: { trigger: vi.fn(async () => ({ id: "run_test" })) }, runs: { cancel: vi.fn() }, idempotencyKeys: { create: vi.fn(async (key: string) => key) } }));

import { GET } from "@/app/api/stories/[episodeId]/voices/route";
import { saveEpisodeAction } from "@/features/stories/actions";
import { generateSceneVoiceAction } from "@/features/stories/scene-clip-actions";
import { getDb } from "@/server/db/client";
import { aiUsage, generationJobs, storyEpisodes, storyMedia, storySeries, workspaces, type StoryScene } from "@/server/db/schema";
import { abandonJob, runJob } from "@/server/jobs/runner";
import { cancelSeriesClips, listSceneClips } from "@/server/scene-clips";
import { listSceneVoices, sceneVoicesReady } from "@/server/scene-voices";

const MODEL = "gemini-3.8-flash-tts";
const PRICES = JSON.stringify({ [MODEL]: { input: 1, output: 18 }, "gemini-3.8-flash": { input: 1.5, output: 7.5 }, "gemini-3.6-flash": { input: 1.5, output: 7.5 } });
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WAVEfmt "), Buffer.alloc(100)]);

/** Gemini and the bucket, both faked: no test reaches the network. */
function fakeNetwork() {
  const objects = new Map<string, string | null>();
  const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const answer = (data: string | null = WAV.toString("base64")) => ({
    status: "completed",
    steps: [{ type: "thought" }, { type: "model_output", content: data === null ? [] : [{ type: "audio", mime_type: "audio/wav", data }] }],
    usage: { total_input_tokens: 20, total_output_tokens: 100, total_thought_tokens: 0 },
  });
  const gemini = { reply: (): Response | Promise<Response> => new Response(JSON.stringify(answer())), puts: [] as number[] };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const { hostname, pathname } = new URL(input);
    if (hostname === "storage.test") {
      const status = gemini.puts.shift() ?? 200;
      if (status === 200) objects.set(pathname, new Headers(init.headers).get("content-type"));
      return new Response(null, { status });
    }
    if (hostname !== "generativelanguage.googleapis.com") throw new Error(`Unexpected host ${hostname}`);
    requests.push({ url: input, headers: new Headers(init.headers), body: JSON.parse(init.body as string) });
    return gemini.reply();
  }));
  return { gemini, objects, requests, answer };
}

const scene = (values: Partial<StoryScene> = {}): StoryScene => ({ narration: "Bir bor ekan, bir yo‘q ekan.", onScreenText: "", visual: "A river", durationSeconds: 6, characterIds: [], ...values });
async function newEpisode(scenes: StoryScene[] = [scene(), scene({ narration: "Ikkinchi sahna." })]) {
  const workspaceId = randomUUID();
  await getDb().insert(workspaces).values({ id: workspaceId, name: "voices", slug: `voices-${workspaceId}` });
  const [series] = await getDb().insert(storySeries).values({ workspaceId, title: "Zumrad", sourceType: "fairy_tale", sourceText: "x", language: "uz", visualStyle: "anime", characters: [] }).returning();
  const [episode] = await getDb().insert(storyEpisodes).values({ workspaceId, seriesId: series.id, number: 1, title: "Bir", summary: "Boshi", scenes }).returning();
  session.workspaceId = workspaceId;
  return { workspaceId, seriesId: series.id, episodeId: episode.id };
}
const scenesOf = async (episodeId: string) => (await getDb().select().from(storyEpisodes).where(eq(storyEpisodes.id, episodeId)))[0].scenes;
const jobsOf = (workspaceId: string) => getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, workspaceId));
const mediaOf = (workspaceId: string) => getDb().select().from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId));
const usageOf = (workspaceId: string) => getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId));
const run = (jobId: string, workspaceId: string, token = "run-1") => runJob(jobId, workspaceId, { token, sleep: async () => undefined });
const save = (episodeId: string, scenes: StoryScene[]) => saveEpisodeAction({ episodeId, title: "Bir", summary: "Boshi", caption: "", hashtags: [], scenes });

describe.skipIf(!process.env.TEST_DATABASE_URL)("scene voice-overs", () => {
  let network: ReturnType<typeof fakeNetwork>;
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(() => {
    for (const [name, value] of Object.entries({
      GEMINI_API_KEY: "gemini-test-key", AI_MODEL_PRICES: PRICES, TRIGGER_SECRET_KEY: "tr_test",
      S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret",
    })) vi.stubEnv(name, value);
    network = fakeNetwork();
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await getDb().delete(generationJobs);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Requests a voice and returns its job. */
  async function request(workspaceId: string, episodeId: string, extra: { audioId?: string; index?: number } = {}) {
    const known = new Set((await jobsOf(workspaceId)).map(({ id }) => id));
    const result = await generateSceneVoiceAction({ episodeId, index: 0, voice: "Charon", ...extra });
    if (result.error) throw new Error(result.error);
    return (await jobsOf(workspaceId)).find(({ id }) => !known.has(id))!;
  }

  it("reads the saved narration and gives the sound to the scene", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const job = await request(workspaceId, episodeId);
    expect(await run(job.id, workspaceId)).toBe("finished");

    expect(network.requests).toHaveLength(1);
    const [{ url, headers, body }] = network.requests;
    expect(url).not.toContain("gemini-test-key");
    expect(headers.get("x-goog-api-key")).toBe("gemini-test-key");
    expect(body).toMatchObject({ model: MODEL, store: false, response_format: { type: "audio" }, generation_config: { speech_config: [{ voice: "Charon" }] } });
    expect(body.input).toMatchObject([{ type: "user_input", content: [{ type: "text", text: scene().narration, annotations: [{ type: "speech_metadata" }] }] }]);

    const [first, second] = await scenesOf(episodeId);
    expect(first).toEqual({ ...scene(), id: expect.any(String), audioId: job.id });
    expect(second.audioId).toBeUndefined();
    expect([...network.objects]).toEqual([[`/private/workspaces/${workspaceId}/story-media/${job.id}.wav`, "audio/wav"]]);
    expect(await mediaOf(workspaceId)).toMatchObject([{ id: job.id, kind: "audio", contentType: "audio/wav", status: "uploaded", sizeBytes: WAV.byteLength }]);
    // 20 tokens at $1 and 100 at $18 per million.
    expect(await usageOf(workspaceId)).toMatchObject([{ costMicros: 1820, outcome: "billed" }]);
    expect(await listSceneVoices(workspaceId, episodeId)).toEqual([{ id: job.id, sceneId: first.id, sourceId: null, voice: "Charon", status: "succeeded", message: null, media: { id: job.id, kind: "audio", contentType: "audio/wav" }, attached: true }]);
    expect(await listSceneClips(workspaceId, episodeId)).toEqual([]);
    expect((await save(episodeId, await scenesOf(episodeId))).status).toBe("success");
  });

  it("replaces a sound only when asked to, and never one chosen during the work", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const first = await request(workspaceId, episodeId);
    await run(first.id, workspaceId);
    expect((await generateSceneVoiceAction({ episodeId, index: 0, voice: "Kore" })).error).toContain("another window");

    const second = await request(workspaceId, episodeId, { audioId: first.id });
    await run(second.id, workspaceId);
    expect((await scenesOf(episodeId))[0].audioId).toBe(second.id);
    expect(await listSceneVoices(workspaceId, episodeId)).toMatchObject([{ id: second.id, sourceId: first.id, attached: true }]);

    const third = await request(workspaceId, episodeId, { audioId: second.id });
    const [changed, other] = await scenesOf(episodeId);
    await save(episodeId, [{ ...changed, audioId: first.id }, other]);
    await run(third.id, workspaceId);
    expect((await scenesOf(episodeId))[0].audioId).toBe(first.id);
    expect(await listSceneVoices(workspaceId, episodeId)).toMatchObject([{ id: third.id, media: { id: third.id }, attached: false }]);
  });

  it("repeats an overloaded provider for free, then gives up without a charge", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const job = await request(workspaceId, episodeId);
    const working = network.gemini.reply;
    network.gemini.reply = () => new Response(JSON.stringify({ error: { status: "UNAVAILABLE", message: "secret narration" } }), { status: 503 });
    await expect(run(job.id, workspaceId)).rejects.toMatchObject({ httpStatus: 503 });
    network.gemini.reply = working;
    expect(await run(job.id, workspaceId)).toBe("finished");
    expect((await scenesOf(episodeId))[0].audioId).toBe(job.id);
    expect(await usageOf(workspaceId)).toMatchObject([{ costMicros: 1820 }]);

    const failing = await request(workspaceId, episodeId, { index: 1 });
    network.gemini.reply = () => new Response("{}", { status: 503 });
    await expect(run(failing.id, workspaceId)).rejects.toMatchObject({ httpStatus: 503 });
    await abandonJob(failing.id, workspaceId, "run-1", "failed", "retries_exhausted");
    expect((await usageOf(workspaceId)).map((row) => row.outcome).sort()).toEqual(["billed", "not_billed"]);
    expect((await listSceneVoices(workspaceId, episodeId))[0]).toMatchObject({ id: failing.id, status: "failed", message: expect.stringContaining("not charged") });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret narration");
  });

  it("never pays twice: an unanswered request is not repeated, a failed save is", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const working = network.gemini.reply;
    network.gemini.reply = () => Promise.reject(new TypeError("socket closed"));
    const lost = await request(workspaceId, episodeId);
    expect(await run(lost.id, workspaceId)).toBe("finished");
    expect((await listSceneVoices(workspaceId, episodeId))[0]).toMatchObject({ status: "failed", message: expect.stringContaining("not repeated") });
    expect(await usageOf(workspaceId)).toMatchObject([{ outcome: "assumed_billed" }]);

    network.gemini.reply = working;
    network.gemini.puts = [500, 200];
    const saved = await request(workspaceId, episodeId);
    expect(await run(saved.id, workspaceId)).toBe("finished");
    expect((await scenesOf(episodeId))[0].audioId).toBe(saved.id);
    expect(network.requests).toHaveLength(2);
  });

  it("explains an answer without sound", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    network.gemini.reply = () => new Response(JSON.stringify(network.answer(null)));
    const job = await request(workspaceId, episodeId);
    await run(job.id, workspaceId);
    expect(await listSceneVoices(workspaceId, episodeId)).toMatchObject([{ status: "failed", media: null, message: expect.stringContaining("could not read this narration") }]);
    expect((await scenesOf(episodeId))[0].audioId).toBeUndefined();
  });

  it("pays once for simultaneous clicks and refuses before spending", async () => {
    const { workspaceId, episodeId } = await newEpisode([scene(), scene({ narration: "  " })]);
    await Promise.all([1, 2, 3].map(() => generateSceneVoiceAction({ episodeId, index: 0, voice: "Kore" })));
    expect(await jobsOf(workspaceId)).toHaveLength(1);
    expect((await generateSceneVoiceAction({ episodeId, index: 0, voice: "Kore" })).error).toContain("already being generated");
    expect((await generateSceneVoiceAction({ episodeId, index: 1, voice: "Kore" })).error).toContain("Write the narration");
    expect((await generateSceneVoiceAction({ episodeId, index: 0, voice: "Nobody" as "Kore" })).error).toContain("not available");
    session.workspaceId = (await newEpisode()).workspaceId;
    expect((await generateSceneVoiceAction({ episodeId, index: 0, voice: "Kore" })).error).toContain("not available");
    const list = async () => GET(new Request("http://test.local"), { params: Promise.resolve({ episodeId }) });
    expect(await (await list()).json()).toEqual({ voices: [] });
    session.workspaceId = "";
    expect((await list()).status).toBe(401);
    expect(await usageOf(workspaceId)).toHaveLength(1);
    expect(network.requests).toHaveLength(0);
  });

  it("respects the spending limit and its own daily limit", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.000001");
    expect((await generateSceneVoiceAction({ episodeId, index: 0, voice: "Kore" })).error).toContain("spending limit");
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "10");
    vi.stubEnv("AI_DAILY_JOB_LIMIT", "0");
    await request(workspaceId, episodeId);
    vi.stubEnv("AI_DAILY_VOICE_LIMIT", "1");
    expect((await generateSceneVoiceAction({ episodeId, index: 1, voice: "Kore" })).error).toContain("daily limit");
  });

  it("is offered only with a key and both prices, and stops with its series", async () => {
    const { workspaceId, seriesId, episodeId } = await newEpisode();
    const job = await request(workspaceId, episodeId);
    await cancelSeriesClips(workspaceId, seriesId);
    expect((await jobsOf(workspaceId))[0]).toMatchObject({ id: job.id, status: "canceled" });
    expect(sceneVoicesReady()).toBe(true);
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ [MODEL]: { output: 18 } }));
    expect(sceneVoicesReady()).toBe(false);
    vi.stubEnv("AI_MODEL_PRICES", PRICES);
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(sceneVoicesReady()).toBe(false);
  });
});
