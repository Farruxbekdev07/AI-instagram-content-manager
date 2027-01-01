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

import { GET } from "@/app/api/stories/[episodeId]/clips/route";
import { deleteSeriesAction, saveEpisodeAction } from "@/features/stories/actions";
import { generateSceneClipAction } from "@/features/stories/scene-clip-actions";
import { getDb } from "@/server/db/client";
import { aiUsage, generationJobs, storyEpisodes, storyMedia, storySeries, videoAssets, workspaces, type StoryScene } from "@/server/db/schema";
import { runJob } from "@/server/jobs/runner";
import { listSceneClips, sceneClipSettings } from "@/server/scene-clips";
import { cleanupStoryMedia } from "@/server/story-media";
import { listVideoJobs } from "@/server/video-generation";

const MODEL = "acme/video/v1/text-to-video";
const IMAGE_MODEL = "acme/video/v1/image-to-video";
const MP4 = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypisom"), 1, 2, 3, 4]);

/** fal and the bucket, both faked: no test reaches the network. */
function fakeNetwork() {
  const objects = new Set<string>();
  const submitted: Record<string, unknown>[] = [];
  const endpoints: string[] = [];
  const fal = { status: "COMPLETED", storagePut: 200, beforeDownload: async () => {} };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const { hostname, pathname } = new URL(input);
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (hostname === "storage.test") {
      if (init.method === "PUT" && fal.storagePut === 200) objects.add(pathname);
      if (init.method === "DELETE") objects.delete(pathname);
      return new Response(null, { status: init.method === "PUT" ? fal.storagePut : 204 });
    }
    if (hostname === "v3b.fal.media") {
      await fal.beforeDownload();
      return new Response(MP4);
    }
    if (hostname !== "queue.fal.run") throw new Error(`Unexpected host ${hostname}`);
    if (pathname.endsWith("/status")) return reply({ status: fal.status }, fal.status === "COMPLETED" ? 200 : 202);
    if (pathname.endsWith("/cancel")) return reply({});
    if (pathname.includes("/requests/")) return reply({ video: { url: "https://v3b.fal.media/files/out.mp4" } });
    endpoints.push(pathname.slice(1));
    submitted.push(JSON.parse(init.body as string));
    return reply({ request_id: "req-1" });
  }));
  return { fal, objects, submitted, endpoints };
}

const scene = (values: Partial<StoryScene> = {}): StoryScene => ({ narration: "Salom", onScreenText: "", visual: "A quiet river", durationSeconds: 6, characterIds: ["c1"], ...values });

async function newEpisode(scenes: StoryScene[] = [scene(), scene({ visual: "A dark forest", durationSeconds: 15 })]) {
  const workspaceId = randomUUID();
  await getDb().insert(workspaces).values({ id: workspaceId, name: "clips", slug: `clips-${workspaceId}` });
  const [series] = await getDb().insert(storySeries).values({ workspaceId, title: "Zumrad", sourceType: "fairy_tale", sourceText: "x", language: "uz", visualStyle: "anime", characters: [{ id: "c1", name: "Zumrad", role: "heroine", appearance: "a girl with two long black braids" }] }).returning();
  const [episode] = await getDb().insert(storyEpisodes).values({ workspaceId, seriesId: series.id, number: 1, title: "Bir", summary: "Boshi", scenes }).returning();
  session.workspaceId = workspaceId;
  return { workspaceId, seriesId: series.id, episodeId: episode.id };
}
const scenesOf = async (episodeId: string) => (await getDb().select().from(storyEpisodes).where(eq(storyEpisodes.id, episodeId)))[0].scenes;
const jobsOf = (workspaceId: string) => getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, workspaceId));
const mediaOf = (workspaceId: string) => getDb().select().from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId));
const run = (jobId: string, workspaceId: string, token = "run-1") => runJob(jobId, workspaceId, { token, sleep: async () => undefined });
const save = (episodeId: string, scenes: StoryScene[]) => saveEpisodeAction({ episodeId, title: "Bir", summary: "Boshi", caption: "", hashtags: [], scenes });

describe.skipIf(!process.env.TEST_DATABASE_URL)("scene clips", () => {
  let network: ReturnType<typeof fakeNetwork>;
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(() => {
    for (const [name, value] of Object.entries({
      FAL_KEY: "fal-test-key", FAL_VIDEO_MODEL: MODEL, FAL_VIDEO_IMAGE_MODEL: IMAGE_MODEL, FAL_VIDEO_DURATIONS: "5,8", FAL_VIDEO_RESOLUTIONS: "540p,720p", FAL_VIDEO_ASPECT_RATIOS: "16:9,9:16",
      AI_MODEL_PRICES: JSON.stringify({ [MODEL]: { videoSecond: 0.05 }, [IMAGE_MODEL]: { videoSecond: 0.05 } }), TRIGGER_SECRET_KEY: "tr_test",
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

  const generate = async (episodeId: string, index = 0) => {
    const result = await generateSceneClipAction({ episodeId, index });
    if (result.error) throw new Error(result.error);
    return result.sceneId!;
  };

  it("generates the scene's composed prompt vertically and gives the clip to the scene, not the library", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const sceneId = await generate(episodeId);
    const [job] = await jobsOf(workspaceId);
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ id: job.id, sceneId, status: "queued", media: null, attached: false }]);
    expect(await run(job.id, workspaceId)).toBe("finished");

    expect(network.submitted).toHaveLength(1);
    // 6 seconds planned: the 8-second clip fills it.
    expect(network.submitted[0]).toEqual({ prompt: expect.stringContaining("Zumrad: a girl with two long black braids"), duration: "8", resolution: "720p", aspect_ratio: "9:16" });
    const [first, second] = await scenesOf(episodeId);
    expect(first).toEqual({ ...scene(), id: sceneId, visualId: job.id });
    expect(second.visualId).toBeUndefined();
    expect([...network.objects]).toEqual([`/private/workspaces/${workspaceId}/story-media/${job.id}.mp4`]);
    expect(await mediaOf(workspaceId)).toMatchObject([{ id: job.id, episodeId, kind: "visual", status: "uploaded", sizeBytes: MP4.byteLength }]);
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId))).toHaveLength(0);
    expect(await listVideoJobs(workspaceId)).toEqual([]);
    expect(await listSceneClips(workspaceId, episodeId)).toEqual([{ id: job.id, sceneId, sourceId: null, status: "succeeded", message: null, media: { id: job.id, kind: "visual", contentType: "video/mp4" }, attached: true }]);
    expect((await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId))).map((row) => row.costMicros)).toEqual([400_000]);
    // The editor can save the scene with its new ID and clip.
    expect((await save(episodeId, await scenesOf(episodeId))).status).toBe("success");
  });

  it("finds its scene after the storyboard changed, and never replaces a file the user chose", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    const sceneId = await generate(episodeId, 1);
    const [job] = await jobsOf(workspaceId);
    const [, second] = await scenesOf(episodeId);
    await save(episodeId, [second]);
    await run(job.id, workspaceId);
    expect(await scenesOf(episodeId)).toMatchObject([{ id: sceneId, visualId: job.id }]);

    const { visualId: _clip, ...empty } = (await scenesOf(episodeId))[0];
    await save(episodeId, [empty]);
    await generate(episodeId);
    const again = (await jobsOf(workspaceId)).find(({ id }) => id !== job.id)!;
    await save(episodeId, [{ ...empty, visualId: job.id }]);
    await run(again.id, workspaceId);
    expect(await scenesOf(episodeId)).toMatchObject([{ visualId: job.id }]);
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ id: again.id, media: { id: again.id }, attached: false }]);
    expect((await generateSceneClipAction({ episodeId, index: 0, visualId: job.id })).error).toContain("already has a clip");
  });

  it("pays once for simultaneous clicks", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    await Promise.all([1, 2, 3].map(() => generateSceneClipAction({ episodeId, index: 0 })));
    expect(await jobsOf(workspaceId)).toHaveLength(1);
    expect((await generateSceneClipAction({ episodeId, index: 0 })).error).toContain("already being generated");
    expect(await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId))).toHaveLength(1);
  });

  it("repeats a failed copy without generating again", async () => {
    const { workspaceId, episodeId } = await newEpisode();
    await generate(episodeId);
    const [job] = await jobsOf(workspaceId);
    network.fal.storagePut = 500;
    await expect(run(job.id, workspaceId)).rejects.toMatchObject({ stage: "output_storage" });
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ status: "running", media: null }]);
    network.fal.storagePut = 412;
    expect(await run(job.id, workspaceId)).toBe("finished");
    expect((await scenesOf(episodeId))[0].visualId).toBe(job.id);
    expect(network.submitted).toHaveLength(1);
  });

  it("explains a failure on the scene and lets the user try again", async () => {
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.1");
    const { workspaceId, episodeId } = await newEpisode();
    const refused = await generateSceneClipAction({ episodeId, index: 0 });
    expect(refused).toEqual({ sceneId: expect.any(String), error: expect.stringContaining("spending limit") });
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ sceneId: refused.sceneId, status: "failed", message: expect.stringContaining("not charged") }]);
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "10");
    expect(await generate(episodeId)).toBe(refused.sceneId);
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ status: "queued" }]);
  });

  it("refuses before spending: another workspace, a changed or missing scene, a prompt that is too long", async () => {
    const owner = await newEpisode([scene({ visual: "я".repeat(1000), id: randomUUID() }), scene()]);
    expect((await generateSceneClipAction({ episodeId: owner.episodeId, index: 0 })).error).toContain("too long");
    for (const extra of [{ index: 5 }, { index: 0, sceneId: randomUUID() }]) {
      expect((await generateSceneClipAction({ episodeId: owner.episodeId, ...extra })).error).toContain("another window");
    }
    await generate(owner.episodeId, 1);
    session.workspaceId = (await newEpisode()).workspaceId;
    expect((await generateSceneClipAction({ episodeId: owner.episodeId, index: 0 })).error).toContain("not available");
    const list = async () => GET(new Request("http://test.local"), { params: Promise.resolve({ episodeId: owner.episodeId }) });
    expect(await (await list()).json()).toEqual({ clips: [] });
    session.workspaceId = "";
    expect((await list()).status).toBe(401);
    expect(await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, owner.workspaceId))).toHaveLength(1);
  });

  /** An episode whose first scene has an uploaded picture. */
  async function withPicture() {
    const episode = await newEpisode();
    const pictureId = randomUUID();
    const storageKey = `workspaces/${episode.workspaceId}/story-media/${pictureId}.png`;
    await getDb().insert(storyMedia).values({ id: pictureId, workspaceId: episode.workspaceId, episodeId: episode.episodeId, kind: "visual", storageKey, contentType: "image/png", sizeBytes: 9_000_000, status: "uploaded", createdAt: new Date(Date.now() - 9 * 86_400_000), updatedAt: new Date(Date.now() - 9 * 86_400_000) });
    network.objects.add(`/private/${storageKey}`);
    await save(episode.episodeId, [scene({ visualId: pictureId })]);
    return { ...episode, pictureId, storageKey };
  }

  it("animates the scene's own picture, replaces it and keeps it for two more days", async () => {
    const { workspaceId, episodeId, pictureId, storageKey } = await withPicture();
    expect(await generateSceneClipAction({ episodeId, index: 0, visualId: pictureId })).toEqual({ sceneId: expect.any(String) });
    const [job] = await jobsOf(workspaceId);
    await run(job.id, workspaceId);
    expect(network.endpoints).toEqual([IMAGE_MODEL]);
    expect(network.submitted[0]).not.toHaveProperty("aspect_ratio");
    expect(network.submitted[0].image_url).toContain(`/private/${storageKey}?`);
    expect((await scenesOf(episodeId))[0].visualId).toBe(job.id);
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ id: job.id, sourceId: pictureId, attached: true }]);

    // Nine days old, but only now unused.
    await cleanupStoryMedia({ workspaceId });
    expect(network.objects.has(`/private/${storageKey}`)).toBe(true);
    await getDb().update(storyMedia).set({ updatedAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(storyMedia.id, pictureId));
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 1, failed: 0 });
    expect(network.objects.has(`/private/${storageKey}`)).toBe(false);
  });

  it("leaves the scene alone when its picture was changed during the work, and keeps the picture of a failed clip", async () => {
    const { workspaceId, episodeId, pictureId, storageKey } = await withPicture();
    await generateSceneClipAction({ episodeId, index: 0, visualId: pictureId });
    const [job] = await jobsOf(workspaceId);
    const { visualId: _picture, ...empty } = (await scenesOf(episodeId))[0];
    await save(episodeId, [empty]);
    await run(job.id, workspaceId);
    expect((await scenesOf(episodeId))[0].visualId).toBeUndefined();
    expect(await listSceneClips(workspaceId, episodeId)).toMatchObject([{ media: { id: job.id }, attached: false }]);

    await save(episodeId, [{ ...empty, visualId: pictureId }]);
    vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.1");
    expect((await generateSceneClipAction({ episodeId, index: 0, visualId: pictureId })).error).toContain("spending limit");
    expect(network.objects.has(`/private/${storageKey}`)).toBe(true);
  });

  it("does not animate a picture unasked, or without a model for it", async () => {
    const { workspaceId, episodeId, pictureId } = await withPicture();
    expect((await generateSceneClipAction({ episodeId, index: 0 })).error).toContain("another window");
    vi.stubEnv("FAL_VIDEO_IMAGE_MODEL", "");
    expect((await generateSceneClipAction({ episodeId, index: 0, visualId: pictureId })).error).toContain("cannot be animated");
    expect(await jobsOf(workspaceId)).toHaveLength(0);
  });

  it("is offered only when the model makes vertical video", () => {
    expect(sceneClipSettings()).toEqual({ durations: [5, 8], resolution: "720p", acceptsImage: true });
    vi.stubEnv("FAL_VIDEO_ASPECT_RATIOS", "16:9");
    expect(sceneClipSettings()).toBeNull();
    vi.stubEnv("FAL_KEY", "");
    expect(sceneClipSettings()).toBeNull();
  });

  it("stops the clips of a deleted series and stores nothing for it", async () => {
    const { workspaceId, episodeId, seriesId } = await newEpisode();
    await generate(episodeId, 0);
    await generate(episodeId, 1);
    const [waiting, working] = await jobsOf(workspaceId);
    // The series goes while the finished clip is being copied.
    network.fal.beforeDownload = async () => {
      const form = new FormData();
      form.set("id", seriesId);
      await deleteSeriesAction(form);
    };
    await run(working.id, workspaceId);
    const jobs = new Map((await jobsOf(workspaceId)).map((job) => [job.id, job]));
    expect(jobs.get(waiting.id)).toMatchObject({ status: "canceled" });
    expect(jobs.get(working.id)).toMatchObject({ status: "failed", errorCategory: "output_discarded" });
    expect(await mediaOf(workspaceId)).toHaveLength(0);
    expect(network.objects.size).toBe(0);
  });
});
