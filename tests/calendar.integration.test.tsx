import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: "", userId: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }), unstable_rethrow: () => undefined }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: session.workspaceId }, user: { id: session.userId } }) }));
/** No Meta app or key is needed: only the answer of the platform is replaced. */
const platform = vi.hoisted(() => ({ publish: vi.fn(), beforePublish: undefined as undefined | (() => Promise<void>) }));

import CalendarPage from "@/app/(app)/calendar/page";
import EntryPage from "@/app/(app)/calendar/[entryId]/page";
import NewEntryPage from "@/app/(app)/calendar/new/page";
import { cancelEntryPostAction, deleteEntryAction, saveEntryAction, saveTimeZoneAction, setAutomationAction, setEntryDoneAction } from "@/features/calendar/actions";
import { toLocal } from "@/features/calendar/time";
import { idleActionState, type FormActionState } from "@/features/forms/action-state";
import { MESSAGES } from "@/features/i18n/messages";
import { getEntry } from "@/server/calendar";
import { getDb } from "@/server/db/client";
import { brandContent, brands, calendarEntries, contentDrafts, creatorProfiles, publicationEvents, publications, socialAccounts, users, videoAssets, workspaceMembers, workspaces, workspaceSettings } from "@/server/db/schema";
import { saveInstagramAccount } from "@/server/publishing/connection";
import { publishDueEntries } from "@/server/publishing/schedule";
import { contentFingerprint, runPublication } from "@/server/publishing/service";
import { getPublishingSettings } from "@/server/publishing/settings";
import type { SocialPublisherAdapter } from "@/server/publishing/types";
import { saveVideoPost } from "@/server/video-repository";

const t = MESSAGES.en.calendar;
const ZONE = "Asia/Tashkent";
const HOUR = 60 * 60_000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("content calendar", () => {
  type Values = Record<string, string>;
  const act = async (action: (previous: FormActionState, data: FormData) => Promise<FormActionState>, values: Values): Promise<FormActionState & { to?: string }> => {
    const data = new FormData();
    for (const [name, value] of Object.entries(values)) data.append(name, value);
    return action(idleActionState, data).catch((error: Error) => ({ status: "success" as const, to: error.message }));
  };
  const html = (node: React.ReactNode) => renderToStaticMarkup(node).replaceAll("&#x27;", "'");
  const calendar = async (query: { month?: string; brands?: string } = {}) => html(await CalendarPage({ searchParams: Promise.resolve(query) }));
  const entryPage = async (entryId: string) => html(await EntryPage({ params: Promise.resolve({ entryId }) }));
  const queue = { isConfigured: () => true, dispatch: vi.fn(async (_row: { id: string; workspaceId: string }) => "run_1"), cancel: vi.fn(async () => undefined) };
  const local = (moment: Date) => toLocal(moment, ZONE);
  const inHours = (hours: number) => new Date(Date.now() + hours * HOUR);

  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    for (const [name, value] of Object.entries({
      S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret", TRIGGER_SECRET_KEY: "tr_test",
      META_APP_ID: "app", META_APP_SECRET: "app-secret", META_REDIRECT_URI: "https://app.test/callback", SOCIAL_TOKEN_KEYS: `v1:${randomBytes(32).toString("base64")}`,
    })) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    queue.dispatch.mockReset().mockResolvedValue("run_1");
    platform.publish.mockReset().mockResolvedValue({ postId: "777" });
    platform.beforePublish = undefined;
    // Entries of earlier tests would otherwise be due as well.
    await getDb().delete(calendarEntries);
    await workspace();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  async function workspace() {
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "calendar", slug: `calendar-${workspaceId}` });
    const [user] = await getDb().insert(users).values({ authSubject: `user_${randomUUID()}` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
    Object.assign(session, { workspaceId, userId: user.id });
    return workspaceId;
  }
  async function video(title = "Reel") {
    const [asset] = await getDb().insert(videoAssets).values({ workspaceId: session.workspaceId, storageKey: `k/${randomUUID()}.mp4`, originalFileName: "a.mp4", contentType: "video/mp4", sizeBytes: 10, status: "uploaded", metadata: { source: "reel", post: { title, caption: "Salom", hashtags: ["#ertak"] } } }).returning();
    return asset;
  }
  async function brand(name: string, selected = false) {
    const [row] = await getDb().insert(brands).values({ workspaceId: session.workspaceId, name, languages: ["uz"] }).returning();
    if (selected) await getDb().insert(workspaceSettings).values({ workspaceId: session.workspaceId, selectedBrandId: row.id, onboardingCompletedAt: new Date() }).onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: { selectedBrandId: row.id } });
    return row.id;
  }
  async function profile() {
    const own = eq(creatorProfiles.workspaceId, session.workspaceId);
    await getDb().insert(creatorProfiles).values({ workspaceId: session.workspaceId }).onConflictDoNothing();
    return (await getDb().select({ id: creatorProfiles.id }).from(creatorProfiles).where(own))[0].id;
  }
  async function draft(title: string, brandId?: string) {
    const [row] = await getDb().insert(contentDrafts).values({ workspaceId: session.workspaceId, creatorProfileId: await profile(), title, draftType: "caption", body: { text: "Text" } }).returning();
    if (brandId) await getDb().insert(brandContent).values({ workspaceId: session.workspaceId, brandId, draftId: row.id });
    return row.id;
  }
  const base = (values: Values = {}): Values => ({ id: "", brandId: "", timeZone: ZONE, title: "Post", note: "", at: local(inHours(24)), draftId: "", videoAssetId: "", ...values });
  const save = (values: Values = {}) => act(saveEntryAction, base(values));
  const entries = () => getDb().select().from(calendarEntries).where(eq(calendarEntries.workspaceId, session.workspaceId)).orderBy(calendarEntries.createdAt);
  const only = async () => (await entries())[0];
  const status = async (id: string) => (await getEntry(session.workspaceId, id))!.status;

  /** Instagram connected and automatic posting on. */
  async function connected() {
    await saveInstagramAccount(session.workspaceId, session.userId, { platformAccountId: randomUUID(), username: "zumrad", scopes: ["instagram_business_basic", "instagram_business_content_publish"], token: "token", expiresAt: inHours(24 * 50) });
    await act(setAutomationAction, { on: "true" });
    const [account] = await getDb().select().from(socialAccounts).where(eq(socialAccounts.workspaceId, session.workspaceId));
    return account.id;
  }
  async function approved(values: Values = {}) {
    const accountId = await connected();
    const asset = await video();
    const input = { videoAssetId: asset.id, approve: "on", accountId, fingerprint: contentFingerprint(asset), aiLabel: "on", ...values };
    expect(await save(input)).toMatchObject({ to: expect.stringContaining("redirect:/calendar") });
    return { asset, accountId, input, entry: await only() };
  }
  /** As if the time had come, `minutes` ago. */
  const due = (id: string, minutes = 1) => getDb().update(calendarEntries).set({ scheduledAt: new Date(Date.now() - minutes * 60_000) }).where(eq(calendarEntries.id, id));
  const tick = () => publishDueEntries({}, queue);
  const adapter = (): SocialPublisherAdapter => ({
    remainingQuota: async () => 10, prepare: async () => ({ containerId: "555" }),
    checkPrepared: async () => { await platform.beforePublish?.(); return { state: "ready" }; },
    publish: platform.publish, permalink: async () => "https://www.instagram.com/reel/abc/",
  });
  const run = (publicationId: string) => runPublication(publicationId, session.workspaceId, { sleep: async () => undefined, createPublisher: adapter });
  const publication = async (id: string) => (await getDb().select().from(publications).where(eq(publications.id, id)))[0];

  it("plans a post in the time zone of the form and shows it on its day", async () => {
    expect(await save({ title: "Yangi yil", at: "2027-02-01T01:00", note: "Rasm kerak" })).toMatchObject({ to: "redirect:/calendar?month=2027-02" });
    expect((await only()).scheduledAt.toISOString()).toBe("2027-01-31T20:00:00.000Z");
    const page = await calendar({ month: "2027-02" });
    expect(page).toContain("Yangi yil");
    expect(page).toContain("01:00");
    expect(await calendar({ month: "2027-03" })).toContain(t.empty);
    // Another zone moves the shown time, not the moment.
    expect(await act(saveTimeZoneAction, { timeZone: "Europe/London" })).toMatchObject({ status: "success" });
    expect(await calendar({ month: "2027-01" })).toContain("20:00");
    expect(await act(saveTimeZoneAction, { timeZone: "Mars/Base" })).toMatchObject({ status: "error" });
    expect(await calendar({ month: "nonsense" })).toContain(t.title);
  });

  it("marks wrong fields and saves nothing", async () => {
    expect(await save({ title: " ", at: "2027-02-30T10:00", note: "x".repeat(1001) })).toMatchObject({ status: "error", fieldErrors: { title: [t.nameError], at: [t.whenError], note: [t.noteError] } });
    expect(await save({ timeZone: "Mars/Base" })).toMatchObject({ status: "error" });
    expect(await save({ id: "x" })).toMatchObject({ status: "error" });
    expect(await entries()).toHaveLength(0);
  });

  it("keeps brands apart and can show them together", async () => {
    const a = await brand("Brand A");
    const b = await brand("Brand B", true);
    await save({ brandId: a, title: "For A" });
    await save({ brandId: b, title: "For B" });
    await save({ title: "My own" });
    const month = local(inHours(24)).slice(0, 7);
    const selected = await calendar({ month });
    expect([selected.includes("For A"), selected.includes("For B"), selected.includes("My own")]).toEqual([false, true, false]);
    const all = await calendar({ month, brands: "all" });
    for (const text of ["For A", "For B", "My own", "Brand A"]) expect(all).toContain(text);
    // A draft of another brand cannot be linked.
    const other = await draft("Draft of A", a);
    expect(await save({ brandId: b, draftId: other })).toMatchObject({ status: "error", message: t.errors.draftMissing });
    expect(await save({ brandId: a, draftId: other })).toMatchObject({ status: "success" });
    await getDb().update(brands).set({ archivedAt: new Date() }).where(eq(brands.id, a));
    expect(await save({ brandId: a })).toMatchObject({ status: "error", message: MESSAGES.en.brands.gone });
  });

  it("opens the form for a draft, with the draft's own brand", async () => {
    const a = await brand("Brand A");
    await brand("Brand B", true);
    const id = await draft("Draft of A", a);
    const page = html(await NewEntryPage({ searchParams: Promise.resolve({ draft: id, date: "2027-05-09" }) }));
    expect(page).toContain("Brand: Brand A");
    expect(page).toContain('value="2027-05-09T18:00"');
    expect(page).toContain('value="Draft of A"');
  });

  it("keeps the plan when its draft is deleted", async () => {
    const id = await draft("Short-lived");
    await save({ draftId: id, title: "Plan" });
    await getDb().delete(contentDrafts).where(eq(contentDrafts.id, id));
    expect(await only()).toMatchObject({ title: "Plan", draftId: null });
  });

  it("does not reach another workspace", async () => {
    await save({ title: "Secret plan" });
    const { id } = await only();
    const foreignDraft = await draft("Foreign");
    const foreignVideo = await video();
    await workspace();
    expect(await calendar()).not.toContain("Secret plan");
    await expect(entryPage(id)).rejects.toThrow("not found");
    for (const result of [await save({ id }), await act(deleteEntryAction, { id }), await act(setEntryDoneAction, { id, done: "true" }), await act(cancelEntryPostAction, { id })]) expect(result).toMatchObject({ status: "error", message: t.errors.notFound });
    expect(await save({ draftId: foreignDraft })).toMatchObject({ message: t.errors.draftMissing });
    expect(await save({ videoAssetId: foreignVideo.id })).toMatchObject({ message: t.errors.videoMissing });
    expect((await getDb().select().from(calendarEntries).where(eq(calendarEntries.id, id)))[0]).toMatchObject({ title: "Secret plan", doneAt: null });
  });

  it("is done by hand, and can be reopened and deleted", async () => {
    await save({ at: local(inHours(-3)) });
    const { id } = await only();
    expect(await status(id)).toBe("overdue");
    expect(await calendar()).toContain(t.attention);
    await act(setEntryDoneAction, { id, done: "true" });
    expect(await status(id)).toBe("done");
    expect(await save({ id })).toMatchObject({ message: t.errors.locked });
    await act(setEntryDoneAction, { id, done: "false" });
    expect(await save({ id, title: "Later" })).toMatchObject({ status: "success" });
    expect(await status(id)).toBe("planned");
    expect(await act(deleteEntryAction, { id })).toMatchObject({ to: "redirect:/calendar" });
    expect(await entries()).toHaveLength(0);
  });

  it("posts an approved video once at its time", async () => {
    const { entry, accountId } = await approved();
    expect(await status(entry.id)).toBe("scheduled");
    expect(await tick()).toMatchObject({ started: 0 });
    await due(entry.id);
    expect(await tick()).toEqual({ started: 1, refused: 0, waiting: 0, failed: 0 });
    expect(await tick()).toMatchObject({ started: 0 });
    expect(queue.dispatch).toHaveBeenCalledTimes(1);
    const { publicationId } = await only();
    expect(await publication(publicationId!)).toMatchObject({ accountId, authorizedBy: session.userId, aiLabel: true, caption: "Salom\n\n#ertak", status: "publishing" });
    expect(await status(entry.id)).toBe("posting");
    // Nothing may change under the worker.
    for (const result of [await save({ id: entry.id }), await act(deleteEntryAction, { id: entry.id }), await act(setEntryDoneAction, { id: entry.id, done: "true" })]) expect(result).toMatchObject({ message: t.errors.locked });
    await run(publicationId!);
    expect(platform.publish).toHaveBeenCalledTimes(1);
    expect(await status(entry.id)).toBe("posted");
    expect(await entryPage(entry.id)).toContain("https://www.instagram.com/reel/abc/");
    expect(await tick()).toMatchObject({ started: 0 });
    // The plan may go; the record of the post stays.
    await act(deleteEntryAction, { id: entry.id });
    expect(await publication(publicationId!)).toMatchObject({ status: "published" });
  });

  it("starts an entry once when two rounds run at the same time", async () => {
    const { entry } = await approved();
    await due(entry.id);
    await Promise.all([tick(), tick(), tick()]);
    expect(await getDb().select().from(publications).where(eq(publications.workspaceId, session.workspaceId))).toHaveLength(1);
  });

  it("needs a new approval after the text changes, before and during posting", async () => {
    const { entry, asset, input } = await approved();
    await saveVideoPost(session.workspaceId, asset.id, { title: "", caption: "Changed", hashtags: [] });
    expect(await save({ ...input, id: entry.id })).toMatchObject({ message: t.errors.changed });
    await due(entry.id);
    expect(await tick()).toMatchObject({ refused: 1, started: 0 });
    expect(await entryPage(entry.id)).toContain(t.reasons.changed);
    const [changed] = await getDb().select().from(videoAssets).where(eq(videoAssets.id, asset.id));
    expect(await save({ ...input, id: entry.id, fingerprint: contentFingerprint(changed) })).toMatchObject({ status: "success" });
    await due(entry.id);
    await tick();
    platform.beforePublish = async () => { await saveVideoPost(session.workspaceId, asset.id, { title: "", caption: "Changed again", hashtags: [] }); };
    await run((await only()).publicationId!);
    expect(platform.publish).not.toHaveBeenCalled();
    expect(await status(entry.id)).toBe("failed");
  });

  it("stops everything when automatic posting is turned off, also at the last moment", async () => {
    const { entry, input } = await approved();
    await due(entry.id);
    await tick();
    platform.beforePublish = async () => { await act(setAutomationAction, { on: "false" }); };
    await run((await only()).publicationId!);
    expect(platform.publish).not.toHaveBeenCalled();
    expect(await entryPage(entry.id)).toContain(t.reasons.automation);
    expect(await save({ ...input, id: entry.id })).toMatchObject({ message: t.errors.automationOff });
    await act(setAutomationAction, { on: "true" });
    await save({ ...input, id: entry.id });
    await act(setAutomationAction, { on: "false" });
    expect(await calendar({ month: local(inHours(24)).slice(0, 7) })).toContain(t.autoOffWarning);
    await due(entry.id);
    expect(await tick()).toMatchObject({ refused: 1 });
  });

  it("does not post when it is too late, the brand is archived, or the video is gone", async () => {
    const { entry, input, asset } = await approved({ brandId: await brand("Brand A") });
    await due(entry.id, 125);
    expect(await tick()).toMatchObject({ refused: 1 });
    expect(await entryPage(entry.id)).toContain(t.reasons.missed);

    await save({ ...input, id: entry.id });
    await getDb().update(brands).set({ archivedAt: new Date() }).where(eq(brands.workspaceId, session.workspaceId));
    await due(entry.id);
    await tick();
    expect(await entryPage(entry.id)).toContain(t.reasons.archived);

    await getDb().update(brands).set({ archivedAt: null }).where(eq(brands.workspaceId, session.workspaceId));
    await save({ ...input, id: entry.id });
    await getDb().delete(videoAssets).where(eq(videoAssets.id, asset.id));
    await due(entry.id);
    await tick();
    expect(await entryPage(entry.id)).toContain(t.reasons.video);
    expect(queue.dispatch).not.toHaveBeenCalled();
  });

  it("posts the same video again only after a confirmation", async () => {
    const { entry, input } = await approved();
    expect(await save(input)).toMatchObject({ message: t.errors.repeat, data: { code: "repeat" } });
    await due(entry.id);
    await tick();
    await run((await only()).publicationId!);
    expect(await save(input)).toMatchObject({ message: t.errors.repeat });
    expect(await save({ ...input, repeat: "on" })).toMatchObject({ status: "success" });
    const second = (await entries()).at(-1)!;
    await getDb().update(calendarEntries).set({ repeat: false }).where(eq(calendarEntries.id, second.id));
    await due(second.id);
    expect(await tick()).toMatchObject({ refused: 1 });
    await save({ ...input, id: second.id, repeat: "on" });
    await due(second.id);
    expect(await tick()).toMatchObject({ started: 1 });
  });

  it("posts one at a time per account", async () => {
    const { entry, input } = await approved();
    const other = await video("Second");
    await save({ ...input, videoAssetId: other.id, fingerprint: contentFingerprint(other) });
    const second = (await entries()).at(-1)!;
    await due(entry.id, 2);
    await due(second.id);
    expect(await tick()).toMatchObject({ started: 1, waiting: 1 });
    await run((await getEntry(session.workspaceId, entry.id))!.publicationId!);
    expect(await tick()).toMatchObject({ started: 1, waiting: 0 });
  });

  it("sends a post again when handing it to the worker failed", async () => {
    const { entry } = await approved();
    await due(entry.id);
    queue.dispatch.mockRejectedValueOnce(new Error("offline"));
    expect(await tick()).toMatchObject({ failed: 1 });
    expect(await tick()).toMatchObject({ started: 1 });
    expect(queue.dispatch.mock.calls[0][0].id).toBe(queue.dispatch.mock.calls[1][0].id);
    expect(await tick()).toMatchObject({ started: 0 });
  });

  it("can be canceled until the request is sent, and planned again", async () => {
    const { entry, input } = await approved();
    await due(entry.id);
    await tick();
    expect(await entryPage(entry.id)).toContain(t.cancelPost);
    vi.stubEnv("TRIGGER_SECRET_KEY", "");
    await getDb().update(publications).set({ triggerRunId: null }).where(eq(publications.workspaceId, session.workspaceId));
    expect(await act(cancelEntryPostAction, { id: entry.id })).toMatchObject({ status: "success" });
    expect(await status(entry.id)).toBe("canceled");
    expect(await act(cancelEntryPostAction, { id: entry.id })).toMatchObject({ message: t.tooLate });
    vi.stubEnv("TRIGGER_SECRET_KEY", "tr_test");
    expect(await save({ ...input, id: entry.id })).toMatchObject({ status: "success" });
    expect(await status(entry.id)).toBe("scheduled");
  });

  it("has no permission once the entry behind a scheduled post is gone", async () => {
    const { entry } = await approved();
    await due(entry.id);
    await tick();
    const { publicationId } = await only();
    expect(await getDb().select().from(publicationEvents).where(eq(publicationEvents.publicationId, publicationId!))).toMatchObject([{ event: "authorized", detail: "scheduled" }]);
    await getDb().delete(calendarEntries).where(eq(calendarEntries.id, entry.id));
    await run(publicationId!);
    expect(platform.publish).not.toHaveBeenCalled();
    expect(await publication(publicationId!)).toMatchObject({ status: "failed", errorCategory: "no_authorization" });
  });

  it("lets only an owner approve, for a future time and a working connection", async () => {
    const accountId = await connected();
    const asset = await video();
    const input = { videoAssetId: asset.id, approve: "on", accountId, fingerprint: contentFingerprint(asset) };
    expect(await save({ ...input, at: local(inHours(-1)) })).toMatchObject({ message: t.errors.past });
    expect(await save({ ...input, videoAssetId: "" })).toMatchObject({ message: t.errors.needsVideo });
    expect(await save({ ...input, fingerprint: "" })).toMatchObject({ message: t.errors.needsVideo });
    expect(await save({ ...input, accountId: randomUUID() })).toMatchObject({ message: t.errors.reconnect });
    await getDb().update(workspaceMembers).set({ role: "member" }).where(eq(workspaceMembers.workspaceId, session.workspaceId));
    const [owner] = await getDb().insert(users).values({ authSubject: `user_${randomUUID()}` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId: session.workspaceId, userId: owner.id, role: "owner" });
    expect(await save(input)).toMatchObject({ message: t.errors.ownerOnly });
    expect(await act(setAutomationAction, { on: "true" })).toMatchObject({ message: t.errors.ownerOnly });
    vi.stubEnv("META_APP_ID", "");
    expect(await save(input)).toMatchObject({ message: t.errors.notReady });
    expect(await entries()).toHaveLength(0);
    expect(await save()).toMatchObject({ status: "success" });
  });

  it("withdraws the permission when marked as done or saved without it", async () => {
    const { entry, input } = await approved();
    await act(setEntryDoneAction, { id: entry.id, done: "true" });
    await due(entry.id);
    expect(await tick()).toMatchObject({ started: 0, refused: 0 });
    await act(setEntryDoneAction, { id: entry.id, done: "false" });
    const { approve: _approve, ...plan } = input;
    await save({ ...plan, id: entry.id });
    await due(entry.id);
    expect(await tick()).toMatchObject({ started: 0, refused: 0 });
    expect(await only()).toMatchObject({ approvedBy: null, approvedFingerprint: null });
  });

  it("works without its migration", async () => {
    const { workspaceId } = session;
    const schema = `old_${randomUUID().slice(0, 8)}`;
    await getDb().execute(sql.raw(`alter table calendar_entries rename to ${schema}_entries`));
    await getDb().execute(sql.raw(`alter table publishing_settings rename to ${schema}_settings`));
    try {
      expect(await getPublishingSettings(workspaceId)).toMatchObject({ ready: false, mode: "manual" });
      expect(await calendar()).toContain(t.notReady);
      expect(await save()).toMatchObject({ status: "error", message: t.notReady });
      expect(await tick()).toEqual({ started: 0, refused: 0, waiting: 0, failed: 0 });
    } finally {
      await getDb().execute(sql.raw(`alter table ${schema}_entries rename to calendar_entries`));
      await getDb().execute(sql.raw(`alter table ${schema}_settings rename to publishing_settings`));
    }
  });

  it("speaks Uzbek and Russian", async () => {
    await save({ at: local(inHours(-1)) });
    for (const language of ["uz", "ru"] as const) {
      await getDb().insert(workspaceSettings).values({ workspaceId: session.workspaceId, uiLanguage: language, onboardingCompletedAt: new Date() }).onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: { uiLanguage: language } });
      const page = await calendar();
      expect(page).toContain(MESSAGES[language].calendar.title);
      expect(page).toContain(MESSAGES[language].calendar.status.overdue);
    }
  });
});
