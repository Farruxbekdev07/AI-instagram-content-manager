import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import { saveGeneratedIdeaAction } from "@/features/ideas/actions";
import { generateContent, generateIdeas } from "@/server/ai/content-generator";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { contentIdeas, creatorProfiles, generationRuns, workspaces } from "@/server/db/schema";

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "content test", slug: `content-${id}` });
  const [profile] = await getDb().insert(creatorProfiles).values({ workspaceId: id, niche: "cooking", language: "English" }).returning();
  context.workspaceId = id;
  return { id, profile };
}

const idea = (title: string, contentFormat = "reel") => ({ title, description: "A practical explanation.", targetAudience: "New cooks", contentFormat, hook: "Stop doing this", angle: "Step by step", outline: ["Problem", "Fix"], callToAction: "Save it", rationale: "Useful" });
const stubModel = (output: unknown) => {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const sentPrompt = (fetch: ReturnType<typeof stubModel>) => JSON.parse(String(fetch.mock.calls[0][1].body)).contents[0].parts[0].text as string;
const base = () => ({ topic: "meal prep", language: "uz" as const, correlationId: randomUUID(), requestKey: randomUUID() });

describe.skipIf(!process.env.TEST_DATABASE_URL)("generated content", () => {
  beforeAll(() => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, GEMINI_API_KEY: "test-key" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the model no internal IDs, timestamps or conflicting profile language", async () => {
    const { id, profile } = await createWorkspace();
    const [source] = await getDb().insert(contentIdeas).values({ workspaceId: id, title: "Source idea" }).returning();
    const fetch = stubModel({ hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] });
    await generateContent({ ...base(), workspaceId: id, profile, format: "caption", sourceIdea: source });
    const prompt = sentPrompt(fetch);
    expect(prompt).toContain("cooking");
    expect(prompt).toContain("Source idea");
    expect(prompt).toContain("in Uzbek");
    for (const secret of [id, profile.id, source.id, "workspaceId", "createdAt", "English"]) expect(prompt).not.toContain(secret);
  });

  it("repairs hashtags instead of rejecting the draft", async () => {
    const { id, profile } = await createWorkspace();
    stubModel({ hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: ["o'zbek", "#oʻzbekiston", "two words", "##food", ...Array(30).fill("#tag")] });
    const { text } = await generateContent({ ...base(), workspaceId: id, profile, format: "caption" });
    const tags = text.split("HASHTAGS\n")[1].split(" ");
    expect(tags.slice(0, 3)).toEqual(["#ozbek", "#oʻzbekiston", "#food"]);
    expect(tags).toHaveLength(20);
  });

  it("accepts capitalised formats and drops surplus ideas", async () => {
    const { id, profile } = await createWorkspace();
    stubModel({ ideas: [idea("One", "Reel"), idea("Two", "STORY"), idea("Three")] });
    const { ideas } = await generateIdeas({ ...base(), workspaceId: id, profile, count: 2 });
    expect(ideas.map((item) => item.contentFormat)).toEqual(["reel", "story"]);
  });

  it("stores a generated idea once, linked to the profile, even on double submit", async () => {
    const { id, profile } = await createWorkspace();
    const [run] = await getDb().insert(generationRuns).values({ workspaceId: id, taskType: "idea_generation", provider: "gemini", model: "m", promptVersion: "v", outputSchemaVersion: "v", status: "succeeded" }).returning();
    const form = () => { const data = new FormData(); data.set("idea", JSON.stringify({ ...idea("Once"), generationRunId: run.id })); return data; };
    const results = await Promise.all([saveGeneratedIdeaAction(form()), saveGeneratedIdeaAction(form())]);
    expect(results.map((result) => result.status)).toEqual(["success", "success"]);
    const rows = await getDb().select().from(contentIdeas).where(eq(contentIdeas.workspaceId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0].creatorProfileId).toBe(profile.id);
  });

  it("reports a save that did not happen, such as another workspace's run", async () => {
    const owner = await createWorkspace();
    const [run] = await getDb().insert(generationRuns).values({ workspaceId: owner.id, taskType: "idea_generation", provider: "gemini", model: "m", promptVersion: "v", outputSchemaVersion: "v", status: "succeeded" }).returning();
    await createWorkspace();
    const data = new FormData();
    data.set("idea", JSON.stringify({ ...idea("Stolen"), generationRunId: run.id }));
    expect((await saveGeneratedIdeaAction(data)).status).toBe("error");
    expect(await getDb().select().from(contentIdeas).where(eq(contentIdeas.generationRunId, run.id))).toHaveLength(0);
  });

  it("keeps a duplicated draft's title within the editor limit", async () => {
    const { id } = await createWorkspace();
    const repository = new DrizzleContentRepository(getDb());
    const draft = await repository.createDraft(id, { title: "x".repeat(160), draftType: "caption", body: { text: "" }, sourceIdeaId: null }, "Created");
    const copy = await repository.duplicateDraft(id, draft!.id);
    expect(copy!.title).toHaveLength(160);
    expect(copy!.title.startsWith("Copy of x")).toBe(true);
  });
});
