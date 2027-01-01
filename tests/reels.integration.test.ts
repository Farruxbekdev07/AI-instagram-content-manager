import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({
  resolveWorkspaceContext: async () => ({ workspace: { id: session.workspaceId } }),
  resolveApiWorkspaceContext: async () => (session.workspaceId ? { workspace: { id: session.workspaceId } } : null),
}));
const compose = vi.hoisted(() => vi.fn());
vi.mock("@/server/reels/compose", () => ({ composeReel: compose }));

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { GET as preview } from "@/app/api/story-media/[mediaId]/route";
import { GET as reelList } from "@/app/api/stories/[episodeId]/reels/route";
import { saveEpisodeAction } from "@/features/stories/actions";
import { cancelReelAction, completeMediaAction, prepareMediaAction } from "@/features/stories/reel-actions";
import { getDb } from "@/server/db/client";
import { reelRenders, storyEpisodes, storyMedia, storySeries, videoAssets, workspaces } from "@/server/db/schema";
import { ReelError } from "@/server/reels/format";
import { abandonReel, cancelReel, listReels, runReel, startReel } from "@/server/reels/service";
import { cleanupStoryMedia, countStoryMedia, matchesMediaSignature } from "@/server/story-media";

const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1]);
const MP3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
const MP4 = Buffer.from("\0\0\0\x18ftypisom-video-");

/** The bucket, faked: no test reaches the network. */
function fakeStorage() {
  const objects = new Map<string, Uint8Array>();
  let refuseDeletes = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const { hostname, pathname } = new URL(input);
    if (hostname !== "storage.test") throw new Error(`Unexpected host ${hostname}`);
    const method = init.method ?? "GET";
    if (method === "PUT") return objects.set(pathname, new Uint8Array(init.body as Uint8Array)) && new Response(null, { status: 200 });
    if (method === "DELETE") return refuseDeletes ? new Response(null, { status: 500 }) : objects.delete(pathname) ? new Response(null, { status: 204 }) : new Response(null, { status: 404 });
    const bytes = objects.get(pathname);
    if (!bytes) return new Response(null, { status: 404 });
    if ((init.headers as Record<string, string> | undefined)?.Range) return new Response(bytes.slice(0, 12), { status: 206, headers: { "content-range": `bytes 0-11/${bytes.byteLength}` } });
    return new Response(bytes.slice(), { status: 200 });
  }));
  return { objects, refuseDeletes: (value: boolean) => { refuseDeletes = value; } };
}
const fakeQueue = () => ({ isConfigured: () => true, dispatch: vi.fn(async () => "run_1"), cancel: vi.fn(async () => undefined) });

async function newEpisode(workspaceId?: string) {
  const workspace = workspaceId ?? randomUUID();
  if (!workspaceId) await getDb().insert(workspaces).values({ id: workspace, name: "reel", slug: `reel-${workspace}` });
  const [series] = await getDb().insert(storySeries).values({ workspaceId: workspace, title: "Zumrad", sourceType: "fairy_tale", sourceText: "x", language: "uz", visualStyle: "anime", characters: [] }).returning();
  const [episode] = await getDb().insert(storyEpisodes).values({ workspaceId: workspace, seriesId: series.id, number: 1, title: "Bir", summary: "Boshi" }).returning();
  return { workspaceId: workspace, seriesId: series.id, episodeId: episode.id };
}
const render = async (id: string) => (await getDb().select().from(reelRenders).where(eq(reelRenders.id, id)))[0];
const sceneOf = (files: { visualId?: string; audioId?: string } = {}) => ({ narration: "Salom", onScreenText: "", visual: "A river", durationSeconds: 5, characterIds: [], ...files });

describe.skipIf(!process.env.TEST_DATABASE_URL)("reels", () => {
  let storage: ReturnType<typeof fakeStorage>;
  let queue: ReturnType<typeof fakeQueue>;
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(() => {
    for (const [name, value] of Object.entries({ S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret", TRIGGER_SECRET_KEY: "tr_test" })) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    storage = fakeStorage();
    queue = fakeQueue();
    compose.mockReset().mockImplementation(async (_scenes: unknown, { dir }: { dir: string }) => {
      await writeFile(path.join(dir, "reel.mp4"), MP4);
      return { file: "reel.mp4", seconds: 5 };
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** The whole upload as the browser does it. */
  async function attach(episodeId: string, bytes: Uint8Array, contentType: string) {
    const prepared = await prepareMediaAction({ episodeId, contentType, sizeBytes: bytes.byteLength });
    if ("error" in prepared) throw new Error(prepared.error);
    await fetch(prepared.uploadUrl, { method: "PUT", body: bytes as BodyInit });
    const media = await completeMediaAction(prepared.mediaId);
    if ("error" in media) throw new Error(media.error);
    return media.id;
  }
  async function readyEpisode() {
    const episode = await newEpisode();
    session.workspaceId = episode.workspaceId;
    const visualId = await attach(episode.episodeId, JPG, "image/jpeg");
    const audioId = await attach(episode.episodeId, MP3, "audio/mp3");
    const saved = await saveEpisodeAction({ episodeId: episode.episodeId, title: "Bir", summary: "Boshi", caption: "", hashtags: [], scenes: [sceneOf({ visualId, audioId }), sceneOf({ visualId })] });
    expect(saved.status).toBe("success");
    return { ...episode, visualId, audioId };
  }

  it("uploads scene files, joins them and puts the Reel in the private library", async () => {
    const { workspaceId, episodeId, visualId } = await readyEpisode();
    const id = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    expect(queue.dispatch).toHaveBeenCalledOnce();
    expect(await listReels(workspaceId, episodeId)).toMatchObject([{ id, status: "queued", videoId: null }]);
    expect(await runReel(id, workspaceId)).toBe("finished");

    const [scenes, options] = compose.mock.calls[0];
    // The same picture in two scenes is downloaded once.
    expect(scenes).toMatchObject([{ visual: { file: "media0.jpg", contentType: "image/jpeg" }, audio: { file: "media1.mp3", contentType: "audio/mpeg" }, narration: "Salom" }, { visual: { file: "media0.jpg" } }]);
    expect(options.subtitles).toBe(true);
    expect([...storage.objects.keys()]).toContain(`/private/workspaces/${workspaceId}/videos/${id}.mp4`);
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.id, id))).toMatchObject([{ workspaceId, status: "uploaded", metadata: { source: "reel" } }]);
    expect(await listReels(workspaceId, episodeId)).toMatchObject([{ id, status: "succeeded", videoId: id, message: null }]);
    expect(await runReel(id, workspaceId)).toBe("gone");
    expect((await preview(new Request("http://test.local"), { params: Promise.resolve({ mediaId: visualId }) })).headers.get("location")).toContain("X-Amz-Signature=");
  });

  it("adds the chosen music, remembers it for the next Reel and keeps its file", async () => {
    const { workspaceId, episodeId, visualId } = await readyEpisode();
    const musicId = await attach(episodeId, MP3, "audio/mpeg");
    const music = { mediaId: musicId, level: "medium" as const };
    const id = await startReel({ workspaceId, episodeId, subtitles: true, music }, queue);
    await runReel(id, workspaceId);
    expect(compose.mock.calls[0][1].music).toEqual({ file: "media2.mp3", contentType: "audio/mpeg", level: "medium" });
    expect((await listReels(workspaceId, episodeId))[0].music).toEqual(music);

    const old = () => getDb().update(storyMedia).set({ createdAt: new Date(Date.now() - 3 * 86_400_000), updatedAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(storyMedia.id, musicId));
    await old();
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 0, failed: 0 });
    // A later Reel without music lets it go.
    await runReel(await startReel({ workspaceId, episodeId, subtitles: true }, queue), workspaceId);
    expect(compose.mock.calls[1][1]).not.toHaveProperty("music");
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 1, failed: 0 });
    await expect(startReel({ workspaceId, episodeId, subtitles: true, music }, queue)).rejects.toThrow("music is no longer available");
    await expect(startReel({ workspaceId, episodeId, subtitles: true, music: { ...music, mediaId: visualId } }, queue)).rejects.toThrow("music is no longer available");
  });

  it("refuses another workspace's music and explains an unreadable one", async () => {
    const owner = await readyEpisode();
    const { workspaceId, episodeId } = await readyEpisode();
    await expect(startReel({ workspaceId, episodeId, subtitles: true, music: { mediaId: owner.audioId, level: "soft" } }, queue)).rejects.toThrow("music is no longer available");
    const musicId = await attach(episodeId, MP3, "audio/mpeg");
    const id = await startReel({ workspaceId, episodeId, subtitles: true, music: { mediaId: musicId, level: "soft" } }, queue);
    compose.mockRejectedValueOnce(new ReelError("music"));
    await runReel(id, workspaceId);
    expect((await listReels(workspaceId, episodeId))[0].message).toContain("background music could not be read");
  });

  it("refuses wrong types, sizes and files that are not what they claim", async () => {
    const { episodeId, workspaceId } = await newEpisode();
    session.workspaceId = workspaceId;
    expect(await prepareMediaAction({ episodeId, contentType: "image/svg+xml", sizeBytes: 10 })).toHaveProperty("error");
    expect(await prepareMediaAction({ episodeId, contentType: "image/png", sizeBytes: 16 * 1024 * 1024 })).toHaveProperty("error");
    await expect(attach(episodeId, Uint8Array.from(Buffer.from("<html>not a picture</html>")), "image/jpeg")).rejects.toThrow("does not match");
    const prepared = await prepareMediaAction({ episodeId, contentType: "image/jpeg", sizeBytes: 5 });
    if ("error" in prepared) throw new Error(prepared.error);
    expect(await completeMediaAction(prepared.mediaId)).toHaveProperty("error");
    await fetch(prepared.uploadUrl, { method: "PUT", body: JPG as BodyInit });
    expect(await completeMediaAction(prepared.mediaId)).toHaveProperty("error");
    expect(matchesMediaSignature(JPG, "image/png")).toBe(false);
    expect(matchesMediaSignature(Uint8Array.from(Buffer.from("RIFF1234WAVE")), "audio/wav")).toBe(true);
  });

  it("keeps one workspace's files and Reels away from another", async () => {
    const owner = await readyEpisode();
    const id = await startReel({ ...owner, subtitles: true }, queue);
    const other = await newEpisode();
    session.workspaceId = other.workspaceId;
    expect(await prepareMediaAction({ episodeId: owner.episodeId, contentType: "image/jpeg", sizeBytes: 10 })).toHaveProperty("error");
    expect((await preview(new Request("http://test.local"), { params: Promise.resolve({ mediaId: owner.visualId }) })).status).toBe(404);
    expect((await saveEpisodeAction({ episodeId: other.episodeId, title: "Bir", summary: "Boshi", caption: "", hashtags: [], scenes: [sceneOf({ visualId: owner.visualId })] })).status).toBe("error");
    expect(await cancelReelAction(id)).toEqual({ ok: false });
    await expect(startReel({ workspaceId: other.workspaceId, episodeId: owner.episodeId, subtitles: true }, queue)).rejects.toThrow("not available");
    expect(await (await reelList(new Request("http://test.local"), { params: Promise.resolve({ episodeId: owner.episodeId }) })).json()).toEqual({ reels: [] });
    expect((await render(id)).status).toBe("queued");
    session.workspaceId = "";
    expect((await reelList(new Request("http://test.local"), { params: Promise.resolve({ episodeId: owner.episodeId }) })).status).toBe(401);
  });

  it("asks for a picture in every scene, and refuses a voice in a picture's place", async () => {
    const { workspaceId, episodeId, visualId, audioId } = await readyEpisode();
    const save = (scenes: ReturnType<typeof sceneOf>[]) => saveEpisodeAction({ episodeId, title: "Bir", summary: "Boshi", caption: "", hashtags: [], scenes });
    expect((await save([sceneOf({ visualId: audioId })])).status).toBe("error");
    await save([sceneOf({ visualId }), sceneOf()]);
    await expect(startReel({ workspaceId, episodeId, subtitles: true }, queue)).rejects.toThrow("scene 2");
    expect(queue.dispatch).not.toHaveBeenCalled();
  });

  it("makes one Reel at a time, also for simultaneous clicks, and up to a daily limit", async () => {
    const { workspaceId, episodeId } = await readyEpisode();
    const results = await Promise.allSettled([1, 2, 3].map(() => startReel({ workspaceId, episodeId, subtitles: true }, queue)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(queue.dispatch).toHaveBeenCalledOnce();
    // One whose worker died does not block the workspace for ever.
    await getDb().update(reelRenders).set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) }).where(eq(reelRenders.workspaceId, workspaceId));
    expect((await listReels(workspaceId, episodeId))[0]).toMatchObject({ status: "failed", message: expect.stringContaining("too long") });
    const second = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    await cancelReel(workspaceId, second, queue);
    vi.stubEnv("REEL_DAILY_LIMIT", "2");
    await expect(startReel({ workspaceId, episodeId, subtitles: true }, queue)).rejects.toThrow("daily limit");
  });

  it("says so when the worker did not take the Reel, and lets the user retry", async () => {
    const { workspaceId, episodeId } = await readyEpisode();
    queue.dispatch.mockRejectedValueOnce(new Error("refused"));
    await expect(startReel({ workspaceId, episodeId, subtitles: true }, queue)).rejects.toThrow("could not be started");
    vi.stubEnv("REEL_DAILY_LIMIT", "1");
    await expect(startReel({ workspaceId, episodeId, subtitles: true }, queue)).resolves.toBeTypeOf("string");
  });

  it("stops when canceled and leaves no video, even if the cancel comes during the work", async () => {
    const { workspaceId, episodeId } = await readyEpisode();
    const first = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    expect(await cancelReel(workspaceId, first, queue)).toBe(true);
    expect(queue.cancel).toHaveBeenCalledWith("run_1");
    expect(await runReel(first, workspaceId)).toBe("gone");
    const second = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    compose.mockImplementationOnce(async (_scenes: unknown, { dir }: { dir: string }) => {
      await cancelReel(workspaceId, second, queue);
      await writeFile(path.join(dir, "reel.mp4"), MP4);
      return { file: "reel.mp4", seconds: 5 };
    });
    await runReel(second, workspaceId);
    expect((await render(second)).status).toBe("canceled");
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId))).toHaveLength(0);
  });

  it("explains a bad file, and retries only what may pass", async () => {
    const { workspaceId, episodeId } = await readyEpisode();
    const first = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    compose.mockRejectedValueOnce(new ReelError("scene_1_audio"));
    expect(await runReel(first, workspaceId)).toBe("finished");
    expect((await listReels(workspaceId, episodeId))[0].message).toBe("The voice-over of scene 1 could not be read. Replace the file and try again.");
    const second = await startReel({ workspaceId, episodeId, subtitles: true }, queue);
    compose.mockRejectedValueOnce(new Error("disk full"));
    await expect(runReel(second, workspaceId)).rejects.toThrow("disk full");
    expect((await render(second)).status).toBe("running");
    await abandonReel(second, workspaceId, "failed");
    expect(await render(second)).toMatchObject({ status: "failed", errorCategory: "worker_failed" });
  });

  it("cleans up only files nothing can reach", async () => {
    const { workspaceId, episodeId, visualId } = await readyEpisode();
    const unused = await attach(episodeId, JPG, "image/jpeg");
    const abandoned = await prepareMediaAction({ episodeId, contentType: "image/jpeg", sizeBytes: 10 });
    const ids = async () => (await getDb().select({ id: storyMedia.id }).from(storyMedia).where(eq(storyMedia.workspaceId, workspaceId))).map((row) => row.id);
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 0, failed: 0 });
    const age = (interval: string) => getDb().update(storyMedia).set({ createdAt: sql`now() - ${interval}::interval`, updatedAt: sql`now() - ${interval}::interval` }).where(eq(storyMedia.workspaceId, workspaceId));
    await age("3 hours");
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 1, failed: 0 });
    expect(await ids()).not.toContain((abandoned as { mediaId: string }).mediaId);
    await age("3 days");
    storage.refuseDeletes(true);
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 0, failed: 1 });
    storage.refuseDeletes(false);
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 1, failed: 0 });
    expect(await ids()).not.toContain(unused);
    expect(await ids()).toContain(visualId);
    // Deleting the series must not lose track of its objects.
    await getDb().delete(storySeries).where(eq(storySeries.workspaceId, workspaceId));
    expect(await countStoryMedia(workspaceId)).toBe(2);
    expect(await cleanupStoryMedia({ workspaceId })).toEqual({ deleted: 2, failed: 0 });
    expect(storage.objects.size).toBe(0);
  });

  it("removes every file of a closing account", async () => {
    const { workspaceId } = await readyEpisode();
    expect(await cleanupStoryMedia({ workspaceId, everything: true })).toEqual({ deleted: 2, failed: 0 });
    expect(storage.objects.size).toBe(0);
  });
});
