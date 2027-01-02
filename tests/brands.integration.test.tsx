import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/ideas", unstable_rethrow: () => undefined }));
vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }));
vi.mock("@/server/workspace-context", async () => {
  const { getDb } = await import("@/server/db/client");
  const { creatorProfiles } = await import("@/server/db/schema");
  const { eq } = await import("drizzle-orm");
  return { resolveWorkspaceContext: async () => ({ user: { name: "Test" }, workspace: { id: context.workspaceId, name: "Workspace" }, profile: (await getDb().select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, context.workspaceId)))[0] }) };
});

import WorkspaceLayout from "@/app/(app)/layout";
import BrandPage from "@/app/(app)/brands/[brandId]/page";
import EditBrandPage from "@/app/(app)/brands/[brandId]/edit/page";
import BrandsPage from "@/app/(app)/brands/page";
import DashboardPage from "@/app/(app)/dashboard/page";
import DraftPage from "@/app/(app)/drafts/[draftId]/page";
import DraftsPage from "@/app/(app)/drafts/page";
import HistoryPage from "@/app/(app)/history/page";
import IdeasPage from "@/app/(app)/ideas/page";
import StoriesPage from "@/app/(app)/stories/page";
import { archiveBrandAction, saveBrandAction, selectBrandAction } from "@/features/brands/actions";
import { duplicateDraftAction, generateContentAction, regenerateDraftSectionAction, saveDraftAction } from "@/features/drafts/actions";
import { idleActionState, type FormActionState } from "@/features/forms/action-state";
import { MESSAGES } from "@/features/i18n/messages";
import { generateIdeasAction, saveGeneratedIdeaAction, saveIdeaAction } from "@/features/ideas/actions";
import { createSeriesAction, generateEpisodeAction } from "@/features/stories/actions";
import { brandOf, getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { brandContent, brands, contentDrafts, contentIdeas, creatorProfiles, generationRuns, storyEpisodes, storySeries, workspaces, workspaceSettings } from "@/server/db/schema";

type Values = Record<string, string | string[]>;
const BRAND: Values = { name: "Nur Kosmetika", description: "Tabiiy kosmetika", instagramUsername: "@nur.kosmetika", niche: "Go'zallik", targetAudience: "Yosh onalar", mainLanguage: "ru", languages: ["ru", "uz"], tone: "Do'stona", personality: "G'amxo'r do'st", guidelines: "Doim siz deb murojaat qiling", goals: ["sales"] };
const IDEA = { title: "Generated idea", description: "A practical description.", targetAudience: "Mothers", contentFormat: "reel", hook: "A strong hook", angle: "An angle", outline: ["One", "Two"], callToAction: "Save it", rationale: "Because it helps" };
const CAPTION = { hook: "Salom", body: "Matn shu yerda.", callToAction: "Yozing", hashtags: ["nur"] };
const SERIES = { title: "Zumrad", logline: "Mehribon qiz haqida.", characters: [{ name: "Zumrad", role: "", appearance: "a girl with long black braids" }], episodes: [{ title: "O'rmonda", summary: "Zumrad o'rmonda adashadi." }, { title: "Uyda", summary: "Zumrad uyiga qaytadi." }] };
const scene = { narration: "Zumrad yurdi.", onScreenText: "", visual: "A quiet forest path", durationSeconds: 5, characterNames: ["Zumrad"] };
const EPISODE = { scenes: [scene, scene, scene], caption: "Ertak", hashtags: ["#ertak"] };

describe.skipIf(!process.env.TEST_DATABASE_URL)("brands", () => {
  const form = (values: Values) => { const data = new FormData(); for (const [name, value] of Object.entries(values)) for (const item of [value].flat()) data.append(name, item); return data; };
  /** What the action returned, or where it redirected to. */
  const act = async (action: (previous: FormActionState, data: FormData) => Promise<FormActionState>, values: Values): Promise<FormActionState & { to?: string }> =>
    action(idleActionState, form(values)).catch((error: Error) => ({ status: "success" as const, to: error.message }));
  const html = (page: React.ReactNode) => renderToStaticMarkup(page).replaceAll("&#x27;", "'");

  async function createWorkspace() {
    const id = randomUUID();
    await getDb().insert(workspaces).values({ id, name: "brands", slug: `brands-${id}` });
    await getDb().insert(creatorProfiles).values({ workspaceId: id, niche: "My own niche", targetAudience: { description: "My own audience", painPoints: [] } });
    context.workspaceId = id;
    return id;
  }
  const createBrand = async (name: string, values: Values = {}) => (await act(saveBrandAction, { ...BRAND, name, ...values })).to!.split("/").at(-1)!;
  const select = (brandId: string) => act(selectBrandAction, { brandId });
  const state = () => getBrandState(context.workspaceId);
  /** Answers like Gemini and returns what it was asked. */
  const model = (data: unknown) => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    return { fetch, asked: () => String(fetch.mock.calls.at(-1)![1].body) };
  };
  const key = () => randomUUID() as string;
  const lastRun = async () => (await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, context.workspaceId)).orderBy(sql`created_at desc`).limit(1))[0];
  const newIdea = async (title: string, brandId = "") => {
    expect(await act(saveIdeaAction, { title, description: "", targetAudience: "", contentFormat: "reel", hook: "", status: "saved", brandId })).toMatchObject({ status: "success" });
    return (await getDb().select().from(contentIdeas).where(and(eq(contentIdeas.workspaceId, context.workspaceId), eq(contentIdeas.title, title))))[0].id;
  };
  const draft = (title: string, values: Values = {}) => act(saveDraftAction, { title, draftType: "caption", text: "Some text", status: "draft", ...values });
  const newDraft = async (title: string, values: Values = {}) => (await draft(title, values)).redirectTo!.split("/").at(-1)!;
  const nameOf = async (kind: "ideaId" | "draftId" | "seriesId" | "runId", id: string) => (await brandOf(context.workspaceId, kind, id))?.name ?? null;

  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "gemini-3.8-flash": { input: 1, output: 2 }, "gemini-3.6-flash": { input: 1, output: 2 } }));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    // Any request a test did not expect must fail, never reach a provider.
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("unexpected request"); }));
    await getDb().update(generationRuns).set({ status: "failed" }).where(eq(generationRuns.status, "running"));
    await createWorkspace();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  describe("management", () => {
    it("creates a brand, selects it and shows all of it", async () => {
      const id = await createBrand("Nur Kosmetika");
      expect((await state()).selected).toMatchObject({ id, name: "Nur Kosmetika", description: "Tabiiy kosmetika", instagramUsername: "nur.kosmetika", niche: "Go'zallik", targetAudience: "Yosh onalar", languages: ["ru", "uz"], tone: "Do'stona", personality: "G'amxo'r do'st", guidelines: "Doim siz deb murojaat qiling", goals: ["sales"], archivedAt: null });
      const page = html(await BrandPage({ params: Promise.resolve({ brandId: id }) }));
      for (const text of ["Nur Kosmetika", "Tabiiy kosmetika", "@nur.kosmetika", "Yosh onalar", "G'amxo'r do'st", "Doim siz deb murojaat qiling", "Sales", "Русский, O'zbekcha"]) expect(page).toContain(text);
      // The ready answers were chosen in Uzbek and are shown in the language of the page.
      expect(page).toContain("Beauty");
      expect(page).toContain("Friendly");
      expect(html(await EditBrandPage({ params: Promise.resolve({ brandId: id }) }))).toContain('value="@nur.kosmetika"');
    });

    it("changes a brand and can empty its optional fields", async () => {
      const id = await createBrand("Old name");
      expect(await act(saveBrandAction, { ...BRAND, id, name: "New name", instagramUsername: "", tone: "", mainLanguage: "en", languages: [], goals: [] })).toMatchObject({ to: `redirect:/brands/${id}` });
      expect((await state()).active).toMatchObject([{ id, name: "New name", instagramUsername: null, tone: "", languages: ["en"], goals: [] }]);
    });

    it("explains what is wrong, in the language of the customer", async () => {
      await getDb().insert(workspaceSettings).values({ workspaceId: context.workspaceId, uiLanguage: "uz", onboardingCompletedAt: new Date() });
      const result = await act(saveBrandAction, { ...BRAND, name: " ", niche: "", instagramUsername: "not a name", mainLanguage: "de", languages: [], guidelines: "x".repeat(2001), goals: ["fame"] });
      const { errors } = MESSAGES.uz;
      expect(result).toMatchObject({ status: "error", fieldErrors: { name: [errors.name], niche: [errors.niche], instagramUsername: [errors.instagramUsername], languages: [errors.languages], guidelines: [errors.guidelines], goals: [errors.goals] } });
      expect((await state()).active).toEqual([]);
    });

    it("archives a brand without losing its content, and restores it", async () => {
      const id = await createBrand("Client");
      const ideaId = await newIdea("Client idea", id);
      expect(await act(archiveBrandAction, { id, archived: "true" })).toMatchObject({ status: "success" });
      expect(await state()).toMatchObject({ active: [], selected: null });
      expect(html(await BrandsPage())).toContain(MESSAGES.en.brands.archivedText);
      // Not selectable, and no new content, even from a page opened earlier.
      expect(await select(id)).toMatchObject({ status: "error" });
      expect(await act(saveIdeaAction, { title: "Late", description: "", targetAudience: "", contentFormat: "reel", hook: "", status: "saved", brandId: id })).toMatchObject({ status: "error" });
      expect(await nameOf("ideaId", ideaId)).toBe("Client");
      await act(archiveBrandAction, { id, archived: "false" });
      expect(await select(id)).toMatchObject({ status: "success" });
      expect(html(await IdeasPage({ searchParams: Promise.resolve({}) }))).toContain("Client idea");
    });

    it("has empty states and a clear selection", async () => {
      expect(html(await BrandsPage())).toContain(MESSAGES.en.brands.emptyTitle);
      await createBrand("First"); const second = await createBrand("Second");
      const layout = html(await WorkspaceLayout({ children: null }));
      expect(layout).toMatch(new RegExp(`<option value="${second}" selected="">Second</option>`));
      expect(layout).toContain("First");
    });

    it("limits brands only if the operator configured it for the plan", async () => {
      await createBrand("One"); const two = await createBrand("Two");
      vi.stubEnv("BILLING_ENABLED", "true");
      vi.stubEnv("BILLING_CONFIG", JSON.stringify({ plans: { free: { brands: 2 } } }));
      const limited = { status: "error", message: "Your plan allows 2 active brands. Archive one first." };
      expect(await act(saveBrandAction, { ...BRAND, name: "Three" })).toMatchObject(limited);
      await act(archiveBrandAction, { id: two, archived: "true" });
      const results = await Promise.all(["A", "B", "C"].map((name) => act(saveBrandAction, { ...BRAND, name })));
      expect(results.filter(({ status }) => status === "success")).toHaveLength(1);
      expect(await act(archiveBrandAction, { id: two, archived: "false" })).toMatchObject(limited);
      vi.stubEnv("BILLING_CONFIG", "");
      expect(await act(archiveBrandAction, { id: two, archived: "false" })).toMatchObject({ status: "success" });
    });
  });

  describe("isolation between workspaces", () => {
    it("finds nothing of another workspace, whatever ID is sent", async () => {
      const victim = context.workspaceId;
      const brandId = await createBrand("Secret client");
      const ideaId = await newIdea("Secret idea", brandId);
      await createWorkspace();
      const { fetch } = model(CAPTION);
      for (const page of [BrandPage, EditBrandPage]) await expect(page({ params: Promise.resolve({ brandId }) })).rejects.toThrow("not found");
      expect(await act(saveBrandAction, { ...BRAND, id: brandId, name: "Taken over" })).toMatchObject({ status: "error" });
      expect(await act(archiveBrandAction, { id: brandId, archived: "true" })).toMatchObject({ status: "error" });
      expect(await select(brandId)).toMatchObject({ status: "error" });
      const attempts = [
        act(saveIdeaAction, { title: "X", description: "", targetAudience: "", contentFormat: "reel", hook: "", status: "saved", brandId }),
        draft("X", { brandId }),
        act(generateIdeasAction, { topic: "", language: "uz", count: "3", requestKey: key(), brandId }),
        act(generateContentAction, { topic: "Topic", format: "caption", language: "uz", sourceIdeaId: "", requestKey: key(), brandId }),
        act(createSeriesAction, { sourceType: "original", sourceText: "A long enough story", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: key(), brandId }),
      ];
      for (const result of await Promise.all(attempts)) { expect(result).toMatchObject({ status: "error" }); expect(JSON.stringify(result)).not.toContain("Secret"); }
      expect(fetch).not.toHaveBeenCalled();
      for (const table of [contentIdeas, contentDrafts, storySeries, generationRuns]) expect(await getDb().select({ id: table.id }).from(table).where(eq(table.workspaceId, context.workspaceId))).toEqual([]);
      expect(await nameOf("ideaId", ideaId)).toBeNull();
      context.workspaceId = victim;
      expect((await state()).selected).toMatchObject({ name: "Secret client", archivedAt: null });
    });

    it("is also enforced by the database", async () => {
      const brandId = await createBrand("Other");
      const other = context.workspaceId;
      const workspaceId = await createWorkspace();
      const ideaId = await newIdea("Mine");
      for (const owner of [other, workspaceId]) await expect(getDb().insert(brandContent).values({ workspaceId: owner, brandId, ideaId })).rejects.toThrow();
      await expect(getDb().insert(workspaceSettings).values({ workspaceId, selectedBrandId: brandId })).rejects.toThrow();
    });

    it("goes away with its workspace", async () => {
      const brandId = await createBrand("Client");
      await newIdea("Idea", brandId);
      await getDb().delete(workspaces).where(eq(workspaces.id, context.workspaceId));
      expect(await getDb().select().from(brands).where(eq(brands.id, brandId))).toEqual([]);
      expect(await getDb().select().from(brandContent).where(eq(brandContent.brandId, brandId))).toEqual([]);
    });
  });

  describe("switching and content", () => {
    const lists = async () => [await IdeasPage({ searchParams: Promise.resolve({}) }), await DraftsPage({ searchParams: Promise.resolve({}) }), await StoriesPage({ searchParams: Promise.resolve({}) })].map(html).join("");
    const manualSeries = (title: string, brandId: string) => act(createSeriesAction, { mode: "manual", title, sourceType: "original", sourceText: "A long enough story", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: key(), brandId });

    it("shows only the content of the selected brand, and older content without one", async () => {
      // As it was before brands existed: rows without a link.
      const old = await newIdea("Old idea"); await newDraft("Old draft", { sourceIdeaId: old }); await manualSeries("Old series", "");
      const a = await createBrand("Brand A"); const b = await createBrand("Brand B");
      for (const [letter, id] of [["A", a], ["B", b]]) { await newIdea(`Idea of ${letter}`, id); await newDraft(`Draft of ${letter}`, { brandId: id }); await manualSeries(`Series of ${letter}`, id); }
      const expectOnly = async (own: string[], others: string[]) => {
        const page = await lists();
        for (const text of own) expect(page).toContain(text);
        for (const text of others) expect(page).not.toContain(text);
      };
      const of = (letter: string) => [`Idea of ${letter}`, `Draft of ${letter}`, `Series of ${letter}`];
      const older = ["Old idea", "Old draft", "Old series"];
      await select(a); await expectOnly(of("A"), [...of("B"), ...older]);
      await select(b); await expectOnly(of("B"), [...of("A"), ...older]);
      expect(html(await DashboardPage())).toContain("Brand B");
      await select(""); await expectOnly(older, [...of("A"), ...of("B")]);
    });

    it("files new content under the brand of its form, although another was selected in another tab", async () => {
      const a = await createBrand("Brand A"); await createBrand("Brand B");
      expect((await state()).selected?.name).toBe("Brand B");
      expect(await nameOf("ideaId", await newIdea("From the old tab", a))).toBe("Brand A");
      expect(await nameOf("draftId", await newDraft("From the old tab", { brandId: a }))).toBe("Brand A");
    });

    it("never moves content by editing it, and copies stay with the brand", async () => {
      const a = await createBrand("Brand A");
      const ideaId = await newIdea("Idea", a); const draftId = await newDraft("Draft", { brandId: a, sourceIdeaId: ideaId });
      const b = await createBrand("Brand B");
      await act(saveIdeaAction, { id: ideaId, title: "Idea", description: "edited", targetAudience: "", contentFormat: "reel", hook: "", status: "saved", brandId: b });
      await draft("Draft", { id: draftId, brandId: b, sourceIdeaId: ideaId });
      expect([await nameOf("ideaId", ideaId), await nameOf("draftId", draftId)]).toEqual(["Brand A", "Brand A"]);
      const copy = await duplicateDraftAction(form({ id: draftId })).catch((error: Error) => error.message.split("/").at(-1)!);
      expect(await nameOf("draftId", copy!)).toBe("Brand A");
      // The page says whose draft it is although another brand is selected.
      expect(html(await DraftPage({ params: Promise.resolve({ draftId }) }))).toContain("Brand: Brand A");
    });

    it("does not let an idea of one brand into the content of another", async () => {
      const a = await createBrand("Brand A"); const ideaId = await newIdea("Idea of A", a);
      const own = await newDraft("No brand"); const b = await createBrand("Brand B");
      const { fetch } = model(CAPTION);
      const refused = { status: "error", message: expect.stringContaining("another brand") };
      for (const brandId of [b, ""]) {
        expect(await draft("X", { brandId, sourceIdeaId: ideaId })).toMatchObject(refused);
        expect(await act(generateContentAction, { topic: "Topic", format: "caption", language: "uz", sourceIdeaId: ideaId, requestKey: key(), brandId })).toMatchObject(refused);
      }
      expect(await draft("No brand", { id: own, sourceIdeaId: ideaId })).toMatchObject(refused);
      expect(fetch).not.toHaveBeenCalled();
      // Ideas without a brand may be used for any.
      expect(await draft("Y", { brandId: b, sourceIdeaId: await newIdea("Free idea") })).toMatchObject({ status: "success" });
    });
  });

  describe("AI context", () => {
    const expectBrand = (asked: string) => {
      for (const text of ["Nur Kosmetika", "Tabiiy kosmetika", "Yosh onalar", "G'amxo'r do'st", "Doim siz deb murojaat qiling", 'described under \\"brand\\"']) expect(asked).toContain(text);
      // The creator's own profile must not colour a client's content, and no IDs are sent.
      for (const text of ["My own niche", "My own audience", context.workspaceId]) expect(asked).not.toContain(text);
    };
    const ideas = (values: Values = {}) => act(generateIdeasAction, { topic: "", language: "uz", count: "3", requestKey: key(), ...values });
    const content = (values: Values = {}) => act(generateContentAction, { topic: "Topic", format: "caption", language: "uz", sourceIdeaId: "", requestKey: key(), ...values });

    it("writes ideas for the brand, and saves them there even after switching", async () => {
      const a = await createBrand("Nur Kosmetika"); await createBrand("Brand B");
      const { asked } = model({ ideas: [IDEA, { ...IDEA, title: "Second idea" }, { ...IDEA, title: "Third idea" }] });
      const result = await ideas({ brandId: a });
      expect(result.status).toBe("success");
      expectBrand(asked());
      const run = await lastRun();
      expect(run.promptVersion).toBe("ideas-v3+brand-v1");
      expect(await nameOf("runId", run.id)).toBe("Nur Kosmetika");
      expect(html(await HistoryPage())).toContain("Nur Kosmetika");
      expect(await saveGeneratedIdeaAction(form({ idea: JSON.stringify({ ...IDEA, generationRunId: run.id }) }))).toMatchObject({ status: "success" });
      const [saved] = await getDb().select().from(contentIdeas).where(eq(contentIdeas.generationRunId, run.id));
      expect(await nameOf("ideaId", saved.id)).toBe("Nur Kosmetika");
    });

    it("writes a draft and rewrites a section with the brand of the draft, not the selected one", async () => {
      const a = await createBrand("Nur Kosmetika");
      const first = model(CAPTION);
      const result = await content({ brandId: a });
      expectBrand(first.asked());
      const b = await createBrand("Brand B", { description: "Other client", guidelines: "Other rules" });
      // The form still names B: a generated text belongs to the brand it was written for.
      const draftId = await newDraft("Generated", { brandId: b, text: result.data!.text as string, generationRunId: result.data!.runId as string });
      expect(await nameOf("draftId", draftId)).toBe("Nur Kosmetika");
      const second = model({ hook: "Yangi" });
      expect(await act(regenerateDraftSectionAction, { draftId, section: "hook", language: "uz", requestKey: key() })).toMatchObject({ status: "success" });
      expectBrand(second.asked());
      expect(second.asked()).not.toContain("Other");
      expect(await nameOf("runId", (await lastRun()).id)).toBe("Nur Kosmetika");
    });

    it("plans a series and its episodes for the brand", async () => {
      const a = await createBrand("Nur Kosmetika");
      const plan = model(SERIES);
      const { to } = await act(createSeriesAction, { sourceType: "original", sourceText: "A long enough story", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: key(), brandId: a });
      expectBrand(plan.asked());
      const seriesId = to!.split("/").at(-1)!;
      expect(await nameOf("seriesId", seriesId)).toBe("Nur Kosmetika");
      await select("");
      const [episode] = await getDb().select().from(storyEpisodes).where(eq(storyEpisodes.seriesId, seriesId)).orderBy(storyEpisodes.number);
      const storyboard = model(EPISODE);
      expect(await act(generateEpisodeAction, { episodeId: episode.id, requestKey: key() })).toMatchObject({ status: "success" });
      expectBrand(storyboard.asked());
    });

    it("without a brand asks exactly as before, from the creator profile", async () => {
      await createBrand("Nur Kosmetika"); await select("");
      const expectOwn = (asked: string) => { expect(asked).toContain("My own niche"); expect(asked).not.toMatch(/brand|Nur/i); };
      const a = model({ ideas: [IDEA, { ...IDEA, title: "Second idea" }, { ...IDEA, title: "Third idea" }] });
      await ideas(); expectOwn(a.asked());
      const run = await lastRun();
      expect(run.promptVersion).toBe("ideas-v3");
      expect(await nameOf("runId", run.id)).toBeNull();
      const b = model(CAPTION);
      await content(); expectOwn(b.asked());
      const c = model(SERIES);
      await act(createSeriesAction, { sourceType: "original", sourceText: "A long enough story", language: "uz", visualStyle: "storybook", episodeCount: "2", requestKey: key() });
      expect(c.asked()).not.toMatch(/brand|Nur|My own/i);
    });
  });

  it("works as before while the migration is not applied", async () => {
    const tables = ["brand_content", "workspace_settings", "brands"];
    const rename = (from: string, to: string) => getDb().execute(sql.raw(`alter table ${from} rename to ${to}`));
    for (const table of tables) await rename(table, `hidden_${table}`);
    try {
      const ideaId = await newIdea("Idea");
      const draftId = await newDraft("Draft", { sourceIdeaId: ideaId });
      await draft("Edited draft", { id: draftId, sourceIdeaId: ideaId });
      await expect(duplicateDraftAction(form({ id: draftId }))).rejects.toThrow("redirect:/drafts/");
      const { asked } = model(CAPTION);
      const made = await act(generateContentAction, { topic: "Topic", format: "caption", language: "uz", sourceIdeaId: ideaId, requestKey: key(), brandId: "" });
      expect(made).toMatchObject({ status: "success" });
      expect(asked()).toContain("My own niche");
      await draft("Generated", { text: made.data!.text as string, generationRunId: made.data!.runId as string });
      model({ hook: "Yangi" });
      expect(await act(regenerateDraftSectionAction, { draftId, section: "hook", language: "uz", requestKey: key() })).toMatchObject({ status: "success" });
      for (const [page, text] of [[await IdeasPage({ searchParams: Promise.resolve({}) }), "Idea"], [await DraftsPage({ searchParams: Promise.resolve({}) }), "Generated"], [await DraftPage({ params: Promise.resolve({ draftId }) }), "Edited draft"], [await HistoryPage(), "succeeded"], [await DashboardPage(), "Drafts"], [await StoriesPage({ searchParams: Promise.resolve({}) }), "No series yet"], [await BrandsPage(), MESSAGES.en.brands.notReady]] as const) expect(html(page)).toContain(text);
      expect(await act(saveBrandAction, BRAND)).toMatchObject({ status: "error", message: MESSAGES.en.brands.notReady });
      expect(await select("")).toMatchObject({ status: "error", message: MESSAGES.en.brands.notReady });
    } finally {
      for (const table of tables) await rename(`hidden_${table}`, table);
    }
  });
});
