import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), unstable_rethrow: () => undefined }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import DraftDetailPage from "@/app/(app)/drafts/[draftId]/page";
import EpisodePage from "@/app/(app)/stories/[seriesId]/[episodeId]/page";
import SeriesPage from "@/app/(app)/stories/[seriesId]/page";
import { generateContentAction } from "@/features/drafts/actions";
import { idleActionState } from "@/features/forms/action-state";
import type { QualityReport } from "@/features/quality/report";
import { createSeriesAction, generateEpisodeAction } from "@/features/stories/actions";
import { contentRules } from "@/server/ai/content-rules";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { contentDrafts, contentIdeas, creatorProfiles, generationRuns, storyEpisodes, storySeries, workspaces } from "@/server/db/schema";

const CAPTION = { hook: "Salom hammaga", body: "Oilaviy byudjetni yozib boring. Har kuni xarajatlarni daftarga yozing.", callToAction: "Hammasi shu", hashtags: ["byudjet", "oila", "tejash"] };
const SERIES = { title: "Zumrad", logline: "Mehribon qiz haqida.", characters: [{ name: "Zumrad", role: "", appearance: "a girl with long black braids" }], episodes: [{ title: "O'rmonda", summary: "Zumrad o'rmonda adashadi." }, { title: "Uyda", summary: "Zumrad uyiga qaytadi." }] };
const scene = (narration: string) => ({ narration, onScreenText: "", visual: "A quiet forest path", durationSeconds: 5, characterNames: ["Robot"] });
const EPISODE = { scenes: [scene("Kema uchdi."), scene("Yulduzlar yondi."), scene("Hammasi tugadi.")], caption: "Kosmos", hashtags: ["#viral"] };

describe.skipIf(!process.env.TEST_DATABASE_URL)("quality in the generation flow", () => {
  const model = (data: unknown) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const form = (values: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(values)) data.set(name, value); return data; };
  const generate = () => generateContentAction(idleActionState, form({ topic: "Oilaviy byudjet", format: "caption", language: "uz", sourceIdeaId: "", requestKey: randomUUID() }));
  const run = async () => (await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, context.workspaceId)))[0];

  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "gemini-3.8-flash": { input: 1, output: 2 }, "gemini-3.6-flash": { input: 1, output: 2 } }));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    await getDb().update(generationRuns).set({ status: "failed" }).where(eq(generationRuns.status, "running"));
    context.workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: context.workspaceId, name: "quality", slug: `quality-${context.workspaceId}` });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("returns the report with the untouched text, keeps it with the run, and makes no second request", async () => {
    const fetch = model(CAPTION);
    const state = await generate();
    expect(state.status).toBe("success");
    expect(state.data?.text).toContain(CAPTION.hook);
    const report = state.data?.quality as QualityReport;
    expect(report.criteria.filter(({ score }) => score < 70).map(({ id }) => id)).toEqual(["hook", "callToAction"]);
    expect(report.criteria.find(({ id }) => id === "relevance")?.score).toBeGreaterThanOrEqual(70);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await run()).toMatchObject({ status: "succeeded", metadata: { output: { hook: CAPTION.hook }, quality: { semantic: "evaluated", results: [{ id: "content-rules", criteria: report.criteria }] } } });
  });

  it("delivers the content when the evaluation fails or answers nonsense", async () => {
    model(CAPTION);
    for (const broken of [async () => { throw new Error("down"); }, async () => ({ score: 7 })]) {
      const spy = vi.spyOn(contentRules, "evaluate").mockImplementationOnce(broken);
      const state = await generate();
      expect(state).toMatchObject({ status: "success", data: { quality: null } });
      spy.mockRestore();
    }
    expect(await run()).toMatchObject({ status: "succeeded", metadata: { quality: { semantic: "not_evaluated" } } });
  });

  it("shows the quality of the saved draft without AI and without changing it", async () => {
    const fetch = model(CAPTION);
    const content = new DrizzleContentRepository(getDb());
    await getDb().insert(creatorProfiles).values({ workspaceId: context.workspaceId, niche: "finance", language: "Uzbek" });
    const [idea] = await getDb().insert(contentIdeas).values({ workspaceId: context.workspaceId, title: "Kosmik kemalar tarixi" }).returning();
    const text = "Salom hammaga va siz uchun yangi post!\n\nOilaviy byudjet haqida.\n\nHammasi shu";
    const draft = (await content.createDraft(context.workspaceId, { title: "Post", draftType: "caption", body: { text }, sourceIdeaId: idea.id, status: "draft" }, "Created draft"))!;
    const html = renderToStaticMarkup(await DraftDetailPage({ params: Promise.resolve({ draftId: draft.id }) }));
    expect(html).toContain("Content quality");
    expect(html).toContain("read as Uzbek");
    expect(html).toContain("It opens with a greeting");
    expect(html).toContain("Few words of your idea appear");
    expect(fetch).not.toHaveBeenCalled();
    expect((await getDb().select().from(contentDrafts).where(eq(contentDrafts.id, draft.id)))[0]).toEqual(draft);
    expect(await run()).toBeUndefined();
  });

  it("judges a series and an episode against each other", async () => {
    model(SERIES);
    await expect(createSeriesAction(idleActionState, form({ sourceType: "original", sourceText: "Zumrad o'rmonda adashadi", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: randomUUID() }))).rejects.toThrow("redirect:/stories/");
    expect(await run()).toMatchObject({ metadata: { quality: { semantic: "evaluated" } } });
    const [series] = await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, context.workspaceId));
    const [episode] = await getDb().select().from(storyEpisodes).where(eq(storyEpisodes.seriesId, series.id)).orderBy(storyEpisodes.number);
    expect(renderToStaticMarkup(await SeriesPage({ params: Promise.resolve({ seriesId: series.id }) }))).toContain("Story coherence");

    model(EPISODE);
    expect((await generateEpisodeAction(idleActionState, form({ episodeId: episode.id, requestKey: randomUUID() }))).status).toBe("success");
    const runs = await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, context.workspaceId));
    expect(JSON.stringify(runs.find(({ taskType }) => taskType === "story_episode")?.metadata)).toContain("These names are not in the cast");
    const html = renderToStaticMarkup(await EpisodePage({ params: Promise.resolve({ seriesId: series.id, episodeId: episode.id }) }));
    expect(html).toContain("None of the series&#x27; characters appears");
  });
});
