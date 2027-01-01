import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@trigger.dev/sdk", () => ({ schedules: { task: (options: unknown) => options } }));

import { getDb } from "@/server/db/client";
import { accountDeletions, storyEpisodes, storyMedia, storySeries, users, videoAssets, workspaces } from "@/server/db/schema";
import { markVideoAssetForDeletion } from "@/server/video-repository";
import { fileCleanup } from "../trigger/cleanup";

const task = fileCleanup as unknown as { cron: string; run: () => Promise<Record<string, number>> };
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);

describe.skipIf(!process.env.TEST_DATABASE_URL)("scheduled cleanup", () => {
  const removed: string[] = [];
  let refuse: string | undefined;
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    for (const [name, value] of Object.entries({ S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" })) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    // The task works on every workspace, so earlier tests must leave nothing behind.
    await getDb().delete(workspaces);
    removed.length = 0;
    refuse = undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
      const { hostname, pathname } = new URL(input);
      if (hostname !== "storage.test" || init.method !== "DELETE") throw new Error(`Unexpected request ${init.method} ${hostname}`);
      if (refuse && pathname.includes(refuse)) return new Response(null, { status: 500 });
      removed.push(pathname.split("/").at(-1)!);
      return new Response(null, { status: 204 });
    }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function seed() {
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "clean", slug: `clean-${workspaceId}` });
    const video = async (name: string, status: "pending" | "uploaded", hours: number) => (await getDb().insert(videoAssets)
      .values({ workspaceId, storageKey: `workspaces/${workspaceId}/videos/${name}`, originalFileName: name, contentType: "video/mp4", sizeBytes: 10, status, createdAt: ago(hours) }).returning())[0].id;
    await video("abandoned.mp4", "pending", 2);
    await video("uploading.mp4", "pending", 0);
    await video("library.mp4", "uploaded", 900);
    await markVideoAssetForDeletion(workspaceId, await video("deleted.mp4", "uploaded", 5));
    const [series] = await getDb().insert(storySeries).values({ workspaceId, title: "Zumrad", sourceType: "fairy_tale", sourceText: "x", language: "uz", visualStyle: "anime", characters: [] }).returning();
    const [episode] = await getDb().insert(storyEpisodes).values({ workspaceId, seriesId: series.id, number: 1, title: "Bir", summary: "" }).returning();
    const file = async (name: string, hours: number) => (await getDb().insert(storyMedia)
      .values({ workspaceId, episodeId: episode.id, kind: "visual", storageKey: `workspaces/${workspaceId}/story-media/${name}`, contentType: "image/png", sizeBytes: 10, status: "uploaded", createdAt: ago(hours), updatedAt: ago(hours) }).returning())[0].id;
    const usedId = await file("used.png", 900);
    await file("unused.png", 72);
    await file("just-replaced.png", 24);
    await getDb().update(storyEpisodes).set({ scenes: [{ narration: "", onScreenText: "", visual: "x", durationSeconds: 5, characterIds: [], visualId: usedId }] }).where(eq(storyEpisodes.id, episode.id));
    return workspaceId;
  }

  it("removes only abandoned, deleted and long unused files, and only once", async () => {
    await seed();
    expect(await task.run()).toEqual({ videosDeleted: 2, videosFailed: 0, storyMediaDeleted: 1, storyMediaFailed: 0 });
    expect(removed.sort()).toEqual(["abandoned.mp4", "deleted.mp4", "unused.png"]);
    expect((await getDb().select({ name: videoAssets.originalFileName }).from(videoAssets)).map(({ name }) => name).sort()).toEqual(["library.mp4", "uploading.mp4"]);
    expect(await task.run()).toEqual({ videosDeleted: 0, videosFailed: 0, storyMediaDeleted: 0, storyMediaFailed: 0 });
    expect(removed).toHaveLength(3);
  });

  it("keeps the record of a file storage did not delete and tries it again", async () => {
    await seed();
    refuse = "unused.png";
    expect(await task.run()).toMatchObject({ videosDeleted: 2, storyMediaDeleted: 0, storyMediaFailed: 1 });
    refuse = undefined;
    expect(await task.run()).toMatchObject({ storyMediaDeleted: 1, storyMediaFailed: 0 });
  });

  it("fails visibly without storage and never deletes an account", async () => {
    await seed();
    const [user] = await getDb().insert(users).values({ authSubject: `user_${randomUUID()}`, email: `${randomUUID()}@example.test` }).returning();
    await getDb().insert(accountDeletions).values({ userId: user.id, requestedAt: ago(2000), purgeAfter: ago(1000) });
    await task.run();
    expect(await getDb().select().from(accountDeletions).where(eq(accountDeletions.userId, user.id))).toMatchObject([{ status: "scheduled" }]);
    expect(await getDb().select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
    await getDb().delete(accountDeletions).where(eq(accountDeletions.userId, user.id));
    vi.stubEnv("S3_BUCKET", "");
    await expect(task.run()).rejects.toThrow("File cleanup failed.");
  });
});
