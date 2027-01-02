import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: context.workspaceId } }) }));

import { regenerateDraftSectionAction, restoreDraftRevisionAction } from "@/features/drafts/actions";
import { composeDraft, readSections, SECTION_IDS } from "@/features/drafts/sections";
import { idleActionState } from "@/features/forms/action-state";
import { getBillingOverview } from "@/server/billing/subscriptions";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { contentIdeas, creatorProfiles, generationRuns, workspaces } from "@/server/db/schema";

const PARTS = { hook: "Old hook", body: "Old body, first part\n\nOld body, second part", callToAction: "Old call", hashtags: "#old #tags" };
// As a browser saves it.
const TEXT = composeDraft(PARTS).replace(/\n/g, "\r\n");
const SAVED = readSections(TEXT);
const ANSWERS = { hook: { hook: "Yangi ilgak" }, body: { body: "Новый текст\n\nпродолжение" }, callToAction: { callToAction: "New call" }, hashtags: { hashtags: ["o'zbek", "#new", "two words"] } };
const CREDITS = 5;

describe.skipIf(!process.env.TEST_DATABASE_URL)("regenerating one section of a draft", () => {
  const content = () => new DrizzleContentRepository(getDb());
  const model = (answer: unknown, status = 200) => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(status === 200 ? { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } : { error: { code: status, status: "UNAVAILABLE", message: "private detail" } }), { status, headers: { "retry-after": "60" } }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const regenerate = (draftId: string, section: string, { language = "uz", requestKey = randomUUID() as string } = {}) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({ draftId, section, language, requestKey })) data.set(name, value);
    return regenerateDraftSectionAction(idleActionState, data);
  };
  const text = async (draftId: string) => (await content().getDraft(context.workspaceId, draftId))!.body.text;
  const runs = () => getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, context.workspaceId));
  const credits = async () => (await getBillingOverview(context.workspaceId)).allowance;

  async function createDraft(body = TEXT) {
    const id = randomUUID();
    await getDb().insert(workspaces).values({ id, name: "sections", slug: `sections-${id}` });
    await getDb().insert(creatorProfiles).values({ workspaceId: id, niche: "cooking", language: "English" });
    const [idea] = await getDb().insert(contentIdeas).values({ workspaceId: id, title: "Source idea" }).returning();
    context.workspaceId = id;
    const draft = await content().createDraft(id, { title: "My draft", draftType: "carousel", body: { text: body }, sourceIdeaId: idea.id, status: "ready" }, "Created draft");
    return draft!.id;
  }

  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "gemini-3.8-flash": { input: 1, output: 2 }, "gemini-3.6-flash": { input: 1, output: 2 } }));
    vi.stubEnv("BILLING_ENABLED", "true");
    vi.stubEnv("BILLING_CONFIG", JSON.stringify({ plans: { free: { credits: CREDITS, text: 50 } }, costs: { text: 1 } }));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    await getDb().update(generationRuns).set({ status: "failed" }).where(eq(generationRuns.status, "running"));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it.each(SECTION_IDS)("replaces only the %s, charges once and keeps the old version", async (section) => {
    const draftId = await createDraft();
    const before = await content().getDraft(context.workspaceId, draftId);
    model(ANSWERS[section]);
    expect(await regenerate(draftId, section)).toMatchObject({ status: "success", data: { answered: true } });

    const fresh = { hook: "Yangi ilgak", body: "Новый текст\r\n\r\nпродолжение", callToAction: "New call", hashtags: "#ozbek #new" }[section];
    expect(await text(draftId)).toBe(TEXT.replace(SAVED[section], fresh));
    const { body: _body, updatedAt: _updatedAt, ...rest } = before!;
    expect(await content().getDraft(context.workspaceId, draftId)).toMatchObject(rest);

    const revisions = await content().getDraftRevisions(context.workspaceId, draftId);
    expect(revisions.map(({ revisionNumber, body }) => [revisionNumber, body.text === TEXT])).toEqual([[2, false], [1, true]]);
    expect(revisions[0].changeDescription).toMatch(/^AI rewrote: /);
    expect(await credits()).toBe(CREDITS - 1);
    expect(await runs()).toMatchObject([{ taskType: "content_section", promptVersion: "content-section-v1", status: "succeeded" }]);

    const data = new FormData();
    data.set("draftId", draftId);
    data.set("revisionId", revisions[1].id);
    await expect(restoreDraftRevisionAction(data)).rejects.toThrow("redirect:");
    expect(await text(draftId)).toBe(TEXT);
    expect(await content().getDraftRevisions(context.workspaceId, draftId)).toHaveLength(3);
  });

  it.each([["uz", "Uzbek"], ["ru", "Russian"], ["en", "English"]])("asks in the chosen language (%s) with the other sections as context", async (language, name) => {
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    await regenerate(draftId, "hook", { language });
    const sent = JSON.parse(String(fetch.mock.calls[0][1].body)) as { contents: { parts: { text: string }[] }[] };
    const prompt = sent.contents[0].parts[0].text;
    const [instructions, block] = prompt.split("<creator_data>");
    expect(instructions).toContain(`in ${name}`);
    expect(instructions).toContain('only "hook"');
    for (const part of Object.values(PARTS)) expect(instructions).not.toContain(part);
    const { hook, ...otherSections } = SAVED;
    expect(JSON.parse(block.split("</creator_data>")[0])).toMatchObject({ title: "My draft", profile: { niche: "cooking" }, sourceIdea: { title: "Source idea" }, otherSections, currentVersion: hook });
    for (const secret of [draftId, context.workspaceId]) expect(prompt).not.toContain(secret);
  });

  it("changes and charges nothing when the provider fails or answers badly, and a retry works", async () => {
    const draftId = await createDraft();
    for (const fail of [() => model(null, 503), () => model({ hook: "" }), () => model({ body: "another section" })]) {
      fail();
      const state = await regenerate(draftId, "hook");
      expect(state).toMatchObject({ status: "error", message: expect.stringContaining("Reference: "), data: { answered: true, retry: true } });
      expect(state.message).not.toContain("private detail");
    }
    model({ hashtags: ["two words"] });
    expect(await regenerate(draftId, "hashtags")).toMatchObject({ status: "error" });
    expect(await text(draftId)).toBe(TEXT);
    expect(await content().getDraftRevisions(context.workspaceId, draftId)).toHaveLength(1);
    expect(await credits()).toBe(CREDITS);
    model(ANSWERS.hook);
    expect(await regenerate(draftId, "hook")).toMatchObject({ status: "success" });
    expect(await credits()).toBe(CREDITS - 1);
  });

  it.each([
    ["credits", { credits: 0 }, /enough credits/],
    ["plan", { text: 0 }, /does not include text/],
  ])("stops before calling the provider when the %s does not allow it", async (_name, free, message) => {
    vi.stubEnv("BILLING_CONFIG", JSON.stringify({ plans: { free } }));
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    expect(await regenerate(draftId, "hook")).toMatchObject({ status: "error", message: expect.stringMatching(message), data: { retry: false } });
    expect(fetch).not.toHaveBeenCalled();
    expect(await text(draftId)).toBe(TEXT);
  });

  it("counts toward the operator's daily limit", async () => {
    vi.stubEnv("AI_DAILY_GENERATION_LIMIT", "1");
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    await regenerate(draftId, "hook");
    expect(await regenerate(draftId, "body")).toMatchObject({ status: "error", message: expect.stringContaining("daily AI limit"), data: { retry: false } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does one request once", async () => {
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    const requestKey = randomUUID();
    const states = await Promise.all([regenerate(draftId, "hook", { requestKey }), regenerate(draftId, "hook", { requestKey })]);
    expect(states.map(({ status }) => status).sort()).toEqual(["error", "success"]);
    expect(states.find(({ status }) => status === "error")!.message).toContain("already arrived");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await credits()).toBe(CREDITS - 1);
    expect(await content().getDraftRevisions(context.workspaceId, draftId)).toHaveLength(2);
  });

  it("keeps what was saved elsewhere in the meantime", async () => {
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    const answer = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (...args) => {
      await content().editDraftText(context.workspaceId, draftId, (current) => current.replace("Old call", "Edited call"), "Edited draft");
      return answer(...args);
    });
    await regenerate(draftId, "hook");
    expect(readSections(await text(draftId))).toEqual({ ...SAVED, hook: "Yangi ilgak", callToAction: "Edited call" });
    expect(await content().getDraftRevisions(context.workspaceId, draftId)).toHaveLength(3);
  });

  it("charges nothing if the draft is deleted before the answer arrives", async () => {
    const draftId = await createDraft();
    const fetch = model(ANSWERS.hook);
    const answer = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (...args) => { await content().deleteDraft(context.workspaceId, draftId); return answer(...args); });
    expect(await regenerate(draftId, "hook")).toMatchObject({ status: "error", message: expect.stringContaining("Nothing was charged") });
    expect(await credits()).toBe(CREDITS);
    expect(await runs()).toMatchObject([{ status: "failed", errorCategory: "DraftGoneError" }]);
  });

  it("refuses other workspaces' drafts, unknown sections, and empty or overlong drafts without a call", async () => {
    const foreign = await createDraft();
    const empty = await createDraft(" ");
    const fetch = model(ANSWERS.hook);
    expect((await regenerate(foreign, "hook")).message).toContain("no longer exists");
    expect((await regenerate(empty, "hook")).message).toContain("Write or generate");
    expect((await regenerate(empty, "title")).status).toBe("error");
    expect((await regenerate(empty, "hook", { language: "de" })).status).toBe("error");
    const long = await createDraft("a".repeat(19_900));
    expect((await regenerate(long, "hook")).message).toContain("too long");
    expect(fetch).not.toHaveBeenCalled();
    expect(await runs()).toEqual([]);
  });
});
