import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "", signedIn: true }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
vi.mock("@/server/workspace-context", () => ({
  resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }),
  resolveApiWorkspaceContext: async () => (context.signedIn ? { workspace: { id: context.workspaceId } } : null),
}));

import { GET as exportEpisode } from "@/app/api/stories/[episodeId]/export/route";
import { idleActionState } from "@/features/forms/action-state";
import { createSeriesAction, deleteSeriesAction, generateEpisodeAction, saveEpisodeAction, saveSeriesAction } from "@/features/stories/actions";
import { getDb } from "@/server/db/client";
import { generationRuns, storyEpisodes, storySeries, workspaces } from "@/server/db/schema";
import { getSeries, listEpisodes, listSeries } from "@/server/story-repository";

const SERIES_ANSWER = {
  title: "Zumrad va Qimmat",
  logline: "Mehribonlik haqida ertak.",
  characters: [{ name: "Zumrad", role: "heroine", appearance: "a girl with long black braids and a green dress" }],
  episodes: [{ title: "Birinchi", summary: "Ertakning boshlanishi" }, { title: "Ikkinchi", summary: "Ertakning davomi shu yerda" }, { title: "Extra", summary: "Not asked for at all" }],
};
const scene = (characterNames: string[]) => ({ narration: "Matn", onScreenText: "", visual: "A courtyard", durationSeconds: 5, characterNames });
const EPISODE_ANSWER = { scenes: [scene([" zumrad "]), scene(["Nobody"]), scene(["Zumrad", "Zumrad"])], caption: "Caption", hashtags: ["ertak"] };

const answer = (data: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } }), { status: 200 });

function form(values: Record<string, string>) {
  const data = new FormData();
  Object.entries(values).forEach(([name, value]) => data.set(name, value));
  return data;
}
const seriesForm = (values: Record<string, string> = {}) => form({ sourceType: "fairy_tale", sourceText: "Zumrad va Qimmat ertagi", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: randomUUID(), ...values });

async function newWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "story", slug: `story-${id}` });
  return id;
}

async function createSeriesFor(workspaceId: string) {
  context.workspaceId = workspaceId;
  vi.stubGlobal("fetch", vi.fn(async () => answer(SERIES_ANSWER)));
  await expect(createSeriesAction(idleActionState, seriesForm())).rejects.toThrow(/REDIRECT \/stories\//);
  const [series] = await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, workspaceId));
  return { series, episodes: await listEpisodes(workspaceId, series.id) };
}

const download = (episodeId: string, format: string) => exportEpisode(new Request(`http://test.local/api/stories/${episodeId}/export?format=${format}`), { params: Promise.resolve({ episodeId }) });

describe.skipIf(!process.env.TEST_DATABASE_URL)("story studio", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });
  beforeEach(() => {
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    context.signedIn = true;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("creates a series, storyboards an episode with consistent characters and exports it", async () => {
    const workspaceId = await newWorkspace();
    const { series, episodes } = await createSeriesFor(workspaceId);
    expect(series).toMatchObject({ language: "uz", sourceType: "fairy_tale", characters: [expect.objectContaining({ id: "c1", name: "Zumrad" })] });
    expect(episodes.map((episode) => episode.number)).toEqual([1, 2]);

    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer(EPISODE_ANSWER));
    vi.stubGlobal("fetch", fetch);
    const state = await generateEpisodeAction(idleActionState, form({ episodeId: episodes[0].id, requestKey: randomUUID() }));
    expect(state.status).toBe("success");
    // The model is told the cast and the other episodes.
    expect(String(fetch.mock.calls[0][1]?.body)).toContain("long black braids");
    expect(String(fetch.mock.calls[0][1]?.body)).toContain("Ikkinchi");

    const [first] = await listEpisodes(workspaceId, series.id);
    expect(first.scenes.map((item) => item.characterIds)).toEqual([["c1"], [], ["c1"]]);
    expect(first.hashtags).toEqual(["#ertak"]);
    const runs = await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId));
    expect(runs.map((run) => [run.taskType, run.status]).sort()).toEqual([["story_episode", "succeeded"], ["story_series", "succeeded"]]);

    const response = await download(first.id, "txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="episode-1.txt"');
    expect(await response.text()).toContain("long black braids");
    expect((await download(first.id, "exe")).status).toBe(400);
    context.signedIn = false;
    expect((await download(first.id, "srt")).status).toBe(401);
  });

  it("creates a series by hand without calling AI, ready for scenes and characters", async () => {
    const workspaceId = await newWorkspace();
    context.workspaceId = workspaceId;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubEnv("GEMINI_API_KEY", "");
    expect((await createSeriesAction(idleActionState, seriesForm({ mode: "manual" }))).message).toBe("Give the series a title.");
    expect((await createSeriesAction(idleActionState, seriesForm({ mode: "manual", title: "Asar", sourceType: "literary" }))).message).toContain("public domain");
    await expect(createSeriesAction(idleActionState, seriesForm({ mode: "manual", title: "Mening ertagim" }))).rejects.toThrow(/REDIRECT \/stories\//);
    const [series] = await listSeries(workspaceId, { limit: 10, offset: 0 });
    const episodes = await listEpisodes(workspaceId, series.id);
    expect(series.title).toBe("Mening ertagim");
    expect(episodes.map((episode) => [episode.title, episode.scenes])).toEqual([["1-qism", []], ["2-qism", []]]);
    expect((await saveSeriesAction({ seriesId: series.id, title: "Mening ertagim", visualStyle: "anime", characters: [] })).status).toBe("success");
    expect((await saveSeriesAction({ seriesId: series.id, title: "Mening ertagim", visualStyle: "anime", characters: [{ id: "c1", name: "Bulut", role: "", appearance: "a small round white cloud" }] })).status).toBe("success");
    expect((await saveEpisodeAction({ episodeId: episodes[0].id, title: "1-qism", summary: "", caption: "", hashtags: [], scenes: [{ narration: "Salom", onScreenText: "", visual: "A cloud", durationSeconds: 3, characterIds: ["c1"] }] })).status).toBe("success");
    expect(fetch).not.toHaveBeenCalled();
    expect(await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId))).toHaveLength(0);
  });

  it("saves edits and rejects invalid ones", async () => {
    const workspaceId = await newWorkspace();
    const { series, episodes } = await createSeriesFor(workspaceId);
    const characters = [{ ...series.characters[0], appearance: "a girl in a blue dress with one braid" }];
    expect((await saveSeriesAction({ seriesId: series.id, title: "New title", visualStyle: "anime", characters })).status).toBe("success");
    const edit = { episodeId: episodes[0].id, title: "Yangi", summary: "Qisqacha", caption: "", hashtags: ["#ertak", "#ўзбек"], scenes: [{ narration: "Salom", onScreenText: "", visual: "A garden", durationSeconds: 4, characterIds: ["c1"] }] };
    expect((await saveEpisodeAction(edit)).status).toBe("success");
    expect((await saveEpisodeAction({ ...edit, hashtags: ["no hash"] })).status).toBe("error");
    expect((await saveEpisodeAction({ ...edit, scenes: [{ ...edit.scenes[0], durationSeconds: 600 }] })).status).toBe("error");
    expect((await getSeries(workspaceId, series.id))?.characters).toEqual(characters);
    expect((await listEpisodes(workspaceId, series.id))[0]).toMatchObject({ title: "Yangi", scenes: edit.scenes });
  });

  it("keeps another workspace away from a series", async () => {
    const owner = await newWorkspace();
    const { series, episodes } = await createSeriesFor(owner);
    context.workspaceId = await newWorkspace();
    const fetch = vi.fn(async () => answer(EPISODE_ANSWER));
    vi.stubGlobal("fetch", fetch);

    expect(await getSeries(context.workspaceId, series.id)).toBeNull();
    expect(await listEpisodes(context.workspaceId, series.id)).toEqual([]);
    expect(await listSeries(context.workspaceId, { limit: 10, offset: 0 })).toEqual([]);
    expect((await generateEpisodeAction(idleActionState, form({ episodeId: episodes[0].id, requestKey: randomUUID() }))).status).toBe("error");
    expect(fetch).not.toHaveBeenCalled();
    expect((await saveSeriesAction({ seriesId: series.id, title: "Stolen", visualStyle: "anime", characters: series.characters })).status).toBe("error");
    expect((await saveEpisodeAction({ episodeId: episodes[0].id, title: "Stolen", summary: "Stolen", caption: "", hashtags: [], scenes: [] })).status).toBe("error");
    expect((await download(episodes[0].id, "txt")).status).toBe(404);
    await expect(deleteSeriesAction(form({ id: series.id }))).rejects.toThrow("REDIRECT /stories");

    expect((await getSeries(owner, series.id))?.title).toBe("Zumrad va Qimmat");
    // The database refuses an episode that points at another workspace's series.
    await expect(getDb().insert(storyEpisodes).values({ workspaceId: context.workspaceId, seriesId: series.id, number: 9, title: "x", summary: "x" })).rejects.toThrow();

    context.workspaceId = owner;
    await expect(deleteSeriesAction(form({ id: series.id }))).rejects.toThrow("REDIRECT /stories");
    expect(await getDb().select().from(storyEpisodes).where(eq(storyEpisodes.seriesId, series.id))).toEqual([]);
  });

  it("requires rights for literary works before spending anything", async () => {
    context.workspaceId = await newWorkspace();
    const fetch = vi.fn(async () => answer(SERIES_ANSWER));
    vi.stubGlobal("fetch", fetch);
    const state = await createSeriesAction(idleActionState, seriesForm({ sourceType: "literary" }));
    expect(state).toMatchObject({ status: "error", message: expect.stringContaining("public domain") });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("saves nothing when the model's answer is unusable", async () => {
    const workspaceId = await newWorkspace();
    context.workspaceId = workspaceId;
    vi.stubGlobal("fetch", vi.fn(async () => answer({ title: "Only a title" })));
    const state = await createSeriesAction(idleActionState, seriesForm());
    expect(state).toMatchObject({ status: "error", message: expect.stringContaining("Reference:") });
    expect(await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, workspaceId))).toEqual([]);
  });
});
