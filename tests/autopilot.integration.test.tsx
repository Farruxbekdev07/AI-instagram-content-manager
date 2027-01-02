import { randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { asc, eq, inArray } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: "", userId: "" }));
const compose = vi.hoisted(() => vi.fn());
vi.mock("@/server/reels/compose", () => ({ composeReel: compose }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }), unstable_rethrow: () => undefined }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ workspace: { id: session.workspaceId }, user: { id: session.userId } }) }));
vi.mock("@trigger.dev/sdk", () => ({ tasks: { trigger: vi.fn(async () => ({ id: "run_test" })) }, runs: { cancel: vi.fn() }, idempotencyKeys: { create: vi.fn(async (key: string) => key) } }));

import AutopilotPage from "@/app/(app)/autopilot/page";
import { saveAutopilotAction, skipItemAction, turnAutopilotOffAction } from "@/features/autopilot/actions";
import { AutopilotSection } from "@/features/autopilot/autopilot-settings";
import { idleActionState } from "@/features/forms/action-state";
import { MESSAGES } from "@/features/i18n/messages";
import { listAutopilotWorkspaces, runAutopilot } from "@/server/autopilot/engine";
import { getDb } from "@/server/db/client";
import { autopilotItems, autopilotSettings, calendarEntries, creatorProfiles, generationJobs, generationRuns, instagramPosts, publications, reelRenders, socialAccounts, storyEpisodes, storySeries, users, videoAssets, workspaceMembers, workspaces } from "@/server/db/schema";
import { runJob } from "@/server/jobs/runner";
import { saveEntry } from "@/server/calendar";
import { saveInstagramAccount } from "@/server/publishing/connection";
import { publishDueEntries } from "@/server/publishing/schedule";
import { contentFingerprint, runPublication } from "@/server/publishing/service";
import { savePublishingSettings } from "@/server/publishing/settings";
import { runReel } from "@/server/reels/service";

const t = MESSAGES.en.autopilot;
const MODEL = "acme/video/v1/text-to-video";
const MP4 = Buffer.from("\0\0\0\x18ftypisom-video-");
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WAVEfmt "), Buffer.alloc(100)]);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const scene = (number: number) => ({ narration: `Bu ${number}-sahna matni.`, onScreenText: "", visual: `Zumrad walks by a river, shot ${number}`, durationSeconds: 5, characterNames: ["Zumrad"] });
const SCRIPT = { title: "Non sirlari", characters: [{ name: "Zumrad", role: "novvoy", appearance: "a young woman with long black braids" }], scenes: [scene(1), scene(2), scene(3)], caption: "Siz qanday non yopasiz? Izohda yozing.", hashtags: ["#non", "#taom"] };

/** Gemini, fal, the bucket and Instagram, all faked: no test reaches the network. */
function fakeNetwork() {
  const objects = new Map<string, Uint8Array>();
  const fake = {
    objects, prompts: [] as string[], published: [] as string[], captions: [] as string[], clips: 0, voices: 0, media: [] as Record<string, unknown>[], insightCalls: 0,
    geminiStatus: 200, falStatus: "COMPLETED", script: SCRIPT as unknown,
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const text = (data: unknown) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const { hostname, pathname, searchParams } = new URL(input);
    if (hostname === "storage.test") {
      if (init.method === "PUT") { objects.set(pathname, new Uint8Array(init.body as Uint8Array)); return new Response(null, { status: 200 }); }
      const bytes = objects.get(pathname);
      return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
    }
    if (hostname === "v3b.fal.media") return new Response(MP4);
    if (hostname === "queue.fal.run") {
      if (pathname.endsWith("/status")) return json({ status: fake.falStatus });
      if (pathname.includes("/requests/")) return json({ video: { url: "https://v3b.fal.media/files/out.mp4" } });
      fake.clips += 1;
      return json({ request_id: `req-${fake.clips}` });
    }
    if (hostname === "generativelanguage.googleapis.com") {
      if (!pathname.includes(":generateContent")) {
        fake.voices += 1;
        return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: WAV.toString("base64") }] }], usage: { total_input_tokens: 20, total_output_tokens: 100, total_thought_tokens: 0 } });
      }
      if (fake.geminiStatus !== 200) return json({ error: { code: fake.geminiStatus } }, fake.geminiStatus);
      const prompt = (JSON.parse(init.body as string) as { contents: { parts: { text: string }[] }[] }).contents[0].parts[0].text;
      fake.prompts.push(prompt);
      const count = Number(/Plan the next (\d+)/.exec(prompt)?.[1] ?? 0);
      return text(count ? { topics: Array.from({ length: count }, (_, index) => ({ title: `Mavzu ${fake.prompts.length}-${index + 1}`, angle: "Nonni uyda yopish siri", reason: "Auditoriya shuni so'raydi" })) } : fake.script);
    }
    if (hostname === "graph.instagram.com") {
      const fields = init.body instanceof URLSearchParams ? init.body : new URLSearchParams();
      if (pathname.endsWith("/insights")) { fake.insightCalls += 1; return json({ data: [{ name: "views", values: [{ value: 900 }] }, { name: "reach", values: [{ value: 700 }] }] }); }
      if (pathname.endsWith("/media") && init.method !== "POST") return json({ data: fake.media });
      if (pathname.endsWith("/media")) { fake.captions.push(fields.get("caption") ?? ""); return json({ id: "555" }); }
      if (pathname.endsWith("/media_publish")) { fake.published.push("777"); return json({ id: "777" }); }
      if (pathname.endsWith("/content_publishing_limit")) return json({ data: [{ config: { quota_total: 50 }, quota_usage: 0 }] });
      if (searchParams.get("fields")?.includes("status_code")) return json({ status_code: "FINISHED" });
      return json({ permalink: "https://www.instagram.com/reel/abc/" });
    }
    throw new Error(`Unexpected host ${hostname}`);
  }));
  return fake;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("AutoPilot", () => {
  let net: ReturnType<typeof fakeNetwork>;
  const ENV = {
    GEMINI_API_KEY: "gemini-test", FAL_KEY: "fal-test", FAL_VIDEO_MODEL: MODEL, FAL_VIDEO_IMAGE_MODEL: "", FAL_VIDEO_DURATIONS: "5,8", FAL_VIDEO_RESOLUTIONS: "720p", FAL_VIDEO_ASPECT_RATIOS: "9:16",
    AI_MODEL_PRICES: JSON.stringify({ [MODEL]: { videoSecond: 0.05 }, "gemini-3.8-flash-tts": { input: 1, output: 18 }, "gemini-3.8-flash": { input: 1.5, output: 7.5 }, "gemini-3.6-flash": { input: 1.5, output: 7.5 } }),
    AI_GENERATION_DEADLINE_MS: "5000", AI_CIRCUIT_FAILURES: "0", TRIGGER_SECRET_KEY: "tr_test",
    S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret",
    META_APP_ID: "app", META_APP_SECRET: "app-secret", META_REDIRECT_URI: "https://app.test/callback", SOCIAL_TOKEN_KEYS: `v1:${randomBytes(32).toString("base64")}`,
  };
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    compose.mockReset().mockImplementation(async (_scenes: unknown, { dir }: { dir: string }) => { await writeFile(path.join(dir, "reel.mp4"), MP4); return { file: "reel.mp4", seconds: 15 }; });
    net = fakeNetwork();
    await getDb().delete(calendarEntries);
    await getDb().delete(generationJobs);
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "autopilot", slug: `autopilot-${workspaceId}` });
    const [user] = await getDb().insert(users).values({ authSubject: `user_${randomUUID()}` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
    await getDb().insert(creatorProfiles).values({ workspaceId, niche: "Milliy taomlar" });
    Object.assign(session, { workspaceId, userId: user.id });
  });
  afterEach(async () => { await getDb().delete(generationJobs); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const own = <T extends { workspaceId: typeof autopilotItems.workspaceId }>(table: T) => eq(table.workspaceId, session.workspaceId);
  const items = () => getDb().select().from(autopilotItems).where(own(autopilotItems)).orderBy(asc(autopilotItems.scheduledAt), asc(autopilotItems.createdAt));
  const settings = async () => (await getDb().select().from(autopilotSettings).where(eq(autopilotSettings.workspaceId, session.workspaceId)))[0];
  const entries = () => getDb().select().from(calendarEntries).where(eq(calendarEntries.workspaceId, session.workspaceId));
  const connect = async (scopes: string[] = []) => {
    const platformAccountId = String(Math.floor(Math.random() * 1e12));
    await saveInstagramAccount(session.workspaceId, session.userId, { platformAccountId, username: "zumrad", scopes: ["instagram_business_basic", "instagram_business_content_publish", ...scopes], token: "token", expiresAt: new Date(Date.now() + 50 * DAY) });
    return (await getDb().select().from(socialAccounts).where(eq(socialAccounts.platformAccountId, platformAccountId)))[0].id;
  };
  const save = (values: Record<string, string | string[]> = {}) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({ brandId: "", direction: "Uy sharoitida non", language: "uz", visualStyle: "anime", voice: "Kore", weekdays: ["1", "2", "3", "4", "5", "6", "7"], postTime: "18:00", turnOn: "true", accountId: "", consent: "on", ...values })) for (const one of [value].flat()) data.append(name, one);
    return saveAutopilotAction(idleActionState, data);
  };
  const turnOn = async (scopes?: string[]) => {
    const accountId = await connect(scopes);
    expect(await save({ accountId })).toEqual({ status: "success" });
    return accountId;
  };
  const round = (now = new Date()) => runAutopilot(session.workspaceId, { now });
  /** Brings a planned video close enough for work on it to start, as if the days had passed. */
  const soon = (id: string, hours = 24) => getDb().update(autopilotItems).set({ scheduledAt: new Date(Date.now() + hours * HOUR), nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(autopilotItems.id, id));
  const ready = (id: string) => getDb().update(autopilotItems).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(autopilotItems.id, id));
  const work = async () => {
    for (const job of await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, session.workspaceId))) if (["queued", "running"].includes(job.status)) await runJob(job.id, session.workspaceId, { token: "w", sleep: async () => undefined });
    for (const render of await getDb().select().from(reelRenders).where(eq(reelRenders.workspaceId, session.workspaceId))) if (render.status === "queued") await runReel(render.id, session.workspaceId);
  };
  /** One topic only, the rest out of the way. */
  const oneTopic = async () => {
    await round();
    const [first, ...others] = await items();
    await getDb().delete(autopilotItems).where(inArray(autopilotItems.id, others.map(({ id }) => id)));
    // Keeps the planner quiet.
    await getDb().update(autopilotSettings).set({ nextPlanAt: new Date(Date.now() + 90 * DAY) }).where(eq(autopilotSettings.workspaceId, session.workspaceId));
    await soon(first.id);
    return first.id;
  };
  const finishVideo = async () => {
    const id = await oneTopic();
    for (let index = 0; index < 8 && (await items())[0].status !== "scheduled"; index += 1) { await round(); await ready(id); await work(); }
    expect((await items())[0]).toMatchObject({ status: "scheduled" });
    return (await entries())[0];
  };
  const queue = { isConfigured: () => true, dispatch: vi.fn(async () => "run_1"), cancel: vi.fn(async () => undefined) };
  const publishDue = async (entryId: string) => {
    await getDb().update(calendarEntries).set({ scheduledAt: new Date(Date.now() - 60_000) }).where(eq(calendarEntries.id, entryId));
    const summary = await publishDueEntries({}, queue);
    for (const row of await getDb().select().from(publications).where(eq(publications.workspaceId, session.workspaceId))) await runPublication(row.id, session.workspaceId, { sleep: async () => undefined });
    return summary;
  };
  const html = (node: React.ReactNode) => renderToStaticMarkup(node).replaceAll("&#x27;", "'");

  it("goes from the channel's direction to a public Reel without anyone touching it", async () => {
    await turnOn();
    expect(await listAutopilotWorkspaces()).toContain(session.workspaceId);
    const entry = await finishVideo();
    expect(net.prompts[0]).toContain("Milliy taomlar");
    expect(net.prompts[0]).toContain("Uy sharoitida non");
    expect(net.prompts).toHaveLength(2);
    // Three scenes: a clip and a voice each, paid for once.
    expect([net.clips, net.voices]).toEqual([3, 3]);
    expect(compose.mock.calls[0][0]).toHaveLength(3);
    const [asset] = await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, session.workspaceId));
    expect(entry).toMatchObject({ title: "Non sirlari", videoAssetId: asset.id, approvedBy: session.userId, aiLabel: true });
    expect(html(await AutopilotPage())).toContain(t.status.scheduled);

    expect(net.published).toHaveLength(0);
    expect(await publishDue(entry.id)).toMatchObject({ started: 1, refused: 0 });
    expect(net.published).toHaveLength(1);
    expect(net.captions[0]).toBe("Siz qanday non yopasiz? Izohda yozing.\n\n#non #taom");
    expect((await getDb().select().from(publications).where(eq(publications.workspaceId, session.workspaceId)))[0]).toMatchObject({ status: "published", authorizedBy: session.userId });
    // Nothing is posted or paid for twice.
    await round(); await work(); await publishDueEntries({}, queue);
    expect([net.clips, net.voices, net.published.length]).toEqual([3, 3, 1]);
  });

  it("is off until an owner allows it for the account on the screen", async () => {
    expect(await round()).toBe("off");
    const accountId = await connect();
    expect(await save({ accountId, consent: "" })).toMatchObject({ status: "error", message: t.consentNeeded });
    expect(await save({ accountId: "" })).toMatchObject({ status: "error", message: t.noAccount });
    expect(await save({ accountId: randomUUID() })).toMatchObject({ status: "error", message: t.blockers.account });
    expect(await save({ accountId, weekdays: [], postTime: "25:00" })).toMatchObject({ status: "error", fieldErrors: { weekdays: [t.daysError], postTime: [t.timeError] } });
    vi.stubEnv("FAL_KEY", "");
    expect(await save({ accountId })).toMatchObject({ status: "error", message: t.blockers.server });
    vi.stubEnv("FAL_KEY", "fal-test");
    const owner = session.userId;
    session.userId = randomUUID();
    expect(await save({ accountId })).toMatchObject({ status: "error", message: t.ownerOnly });
    expect(await turnAutopilotOffAction(idleActionState, new FormData())).toMatchObject({ status: "error", message: t.ownerOnly });
    session.userId = owner;
    expect(await settings()).toBeUndefined();
    expect(await round()).toBe("off");
    expect(net.prompts).toHaveLength(0);
    expect(html(await AutopilotSection({ workspaceId: session.workspaceId, userId: owner, niche: "x" }))).toContain("@zumrad");
  });

  it("plans a week ahead in the calendar's time zone, around what is there already", async () => {
    await turnOn();
    await savePublishingSettings(session.workspaceId, { timeZone: "Asia/Tashkent" });
    await round();
    const planned = await items();
    expect(planned.length).toBeGreaterThanOrEqual(6);
    for (const { scheduledAt } of planned) expect(scheduledAt.toISOString()).toContain("T13:00:00");
    // Later rounds do not plan again while enough is left; topics further away than two days cost nothing yet.
    await round();
    expect(net.prompts.filter((prompt) => prompt.startsWith("Plan the next"))).toHaveLength(1);
    await getDb().delete(autopilotItems).where(own(autopilotItems));
    await getDb().insert(calendarEntries).values({ workspaceId: session.workspaceId, title: "O'zimniki", scheduledAt: planned.at(-1)!.scheduledAt });
    await round(new Date(Date.now() + 1000));
    expect((await items()).map(({ scheduledAt }) => scheduledAt.getTime())).not.toContain(planned.at(-1)!.scheduledAt.getTime());
  });

  it("stops at once when it is turned off, also for a video waiting in the calendar", async () => {
    await turnOn();
    const entry = await finishVideo();
    expect(await turnAutopilotOffAction(idleActionState, new FormData())).toEqual({ status: "success" });
    expect(await publishDue(entry.id)).toMatchObject({ started: 0, refused: 1 });
    expect((await entries())[0].problem).toBe("automation_off");
    expect(await round()).toBe("off");
    expect(net.published).toHaveLength(0);
    // Turned on again, the finished video gets the next free time instead of being lost.
    const [account] = await getDb().select().from(socialAccounts).where(eq(socialAccounts.workspaceId, session.workspaceId));
    expect(await save({ accountId: account.id })).toEqual({ status: "success" });
    await round();
    const [moved] = await entries();
    expect(moved).toMatchObject({ id: entry.id, problem: null });
    expect(moved.scheduledAt.getTime()).toBeGreaterThan(Date.now());
    expect(await publishDue(entry.id)).toMatchObject({ started: 1 });
    expect(net.published).toHaveLength(1);
  });

  it("asks again right before posting", async () => {
    await turnOn();
    const entry = await finishVideo();
    await getDb().update(calendarEntries).set({ scheduledAt: new Date(Date.now() - 60_000) }).where(eq(calendarEntries.id, entry.id));
    await publishDueEntries({}, queue);
    const [row] = await getDb().select().from(publications).where(eq(publications.workspaceId, session.workspaceId));
    await runPublication(row.id, session.workspaceId, { sleep: async () => { await turnAutopilotOffAction(idleActionState, new FormData()); } });
    expect(net.published).toHaveLength(0);
    expect((await getDb().select().from(publications).where(eq(publications.id, row.id)))[0]).toMatchObject({ status: "failed", errorCategory: "automation_off" });
  });

  it("does not post to an account the owner did not allow", async () => {
    await turnOn();
    const entry = await finishVideo();
    await connect();
    expect(await round()).toBe("blocked");
    expect(await publishDue(entry.id)).toMatchObject({ started: 0, refused: 1 });
    expect(html(await AutopilotPage())).toContain(t.blockers.account);
    expect(net.published).toHaveLength(0);
  });

  it("leaves a post to the customer once they change it", async () => {
    await turnOn();
    const entry = await finishVideo();
    await saveEntry(session.workspaceId, session.userId, entry.id, null, { title: "Meniki", note: "", scheduledAt: new Date(Date.now() + DAY), draftId: null, videoAssetId: entry.videoAssetId, approval: null });
    expect((await items())[0]).toMatchObject({ status: "scheduled", calendarEntryId: null });
    expect(await publishDue(entry.id)).toMatchObject({ started: 0 });
    expect(html(await AutopilotPage())).toContain(t.status.yours);
    // Their own approval needs the calendar's own switch, as for any other entry.
    const accountId = (await settings()).accountId!;
    const [asset] = await getDb().select().from(videoAssets).where(eq(videoAssets.id, entry.videoAssetId!));
    const approval = { accountId, fingerprint: contentFingerprint(asset), aiLabel: true, repeat: false };
    await expect(saveEntry(session.workspaceId, session.userId, entry.id, null, { title: "Meniki", note: "", scheduledAt: new Date(Date.now() + DAY), draftId: null, videoAssetId: asset.id, approval })).rejects.toThrow("automationOff");
  });

  it("waits out an AI outage and gives up in the end, without charging for clips", async () => {
    await turnOn();
    const id = await oneTopic();
    net.geminiStatus = 400;
    await round();
    expect((await items())[0]).toMatchObject({ status: "planned", attempts: 1, problem: "provider" });
    // Not before its time.
    await round();
    expect((await items())[0].attempts).toBe(1);
    for (let index = 0; index < 4; index += 1) { await ready(id); await round(); }
    expect((await items())[0]).toMatchObject({ status: "failed", problem: "script" });
    expect([net.clips, net.voices]).toEqual([0, 0]);
    expect(html(await AutopilotPage())).toContain(t.problems.script);
  });

  it("reports a plan that could not be made and tries again later", async () => {
    await turnOn();
    net.geminiStatus = 400;
    await round();
    expect(await settings()).toMatchObject({ planProblem: "provider", enabled: true });
    net.geminiStatus = 200;
    await round();
    expect(await items()).toHaveLength(0);
    await round(new Date(Date.now() + 2 * HOUR));
    expect((await items()).length).toBeGreaterThan(0);
    expect((await settings()).planProblem).toBeNull();
  });

  it("pays for a failing clip twice at most, and stops by itself when videos keep failing", async () => {
    await turnOn();
    const id = await oneTopic();
    net.falStatus = "UNKNOWN_FAILURE";
    const fail = async () => { for (const job of await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, session.workspaceId))) if (job.kind === "video_generation" && job.status !== "failed") await getDb().update(generationJobs).set({ status: "failed", errorCategory: "provider_result_422", finishedAt: new Date() }).where(eq(generationJobs.id, job.id)); };
    for (let index = 0; index < 6 && (await items())[0].status !== "failed"; index += 1) { await ready(id); await round(); await fail(); }
    expect((await items())[0]).toMatchObject({ status: "failed", problem: "clip" });
    const perScene = Map.groupBy((await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, session.workspaceId))).filter(({ kind }) => kind === "video_generation"), ({ input }) => (input as { scene: { sceneId: string } }).scene.sceneId);
    for (const jobs of perScene.values()) expect(jobs.length).toBeLessThanOrEqual(2);

    await getDb().insert(autopilotItems).values([1, 2].map((number) => ({ workspaceId: session.workspaceId, scheduledAt: new Date(), status: "failed" as const, title: `T${number}`, angle: "x" })));
    expect(await round()).toBe("off");
    expect(await settings()).toMatchObject({ enabled: false, planProblem: "stopped" });
    expect(html(await AutopilotSection({ workspaceId: session.workspaceId, userId: session.userId, niche: "x" }))).toContain(t.problems.stopped);
  });

  it("waits for tomorrow when the daily limit of clips is reached", async () => {
    await turnOn();
    const id = await oneTopic();
    await round();
    vi.stubEnv("AI_DAILY_JOB_LIMIT", "1");
    await ready(id); await round();
    expect((await items())[0]).toMatchObject({ status: "making", problem: "daily_limit" });
    vi.stubEnv("AI_DAILY_JOB_LIMIT", "10");
    for (let index = 0; index < 6 && (await items())[0].status !== "scheduled"; index += 1) { await work(); await ready(id); await round(); }
    expect((await items())[0]).toMatchObject({ status: "scheduled", problem: null });
    expect(net.clips).toBe(3);
  });

  it("writes one script when two rounds run at once", async () => {
    await turnOn();
    await oneTopic();
    await Promise.all([round(), round()]);
    expect(await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, session.workspaceId))).toHaveLength(2);
    expect(await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, session.workspaceId))).toHaveLength(1);
  });

  it("skips a topic, and follows new choices for topics that cost nothing yet", async () => {
    const accountId = await turnOn();
    await round();
    const [first] = await items();
    const data = new FormData();
    data.append("id", first.id);
    expect(await skipItemAction(idleActionState, data)).toEqual({ status: "success" });
    expect(await skipItemAction(idleActionState, data)).toMatchObject({ status: "error", message: t.skipLate });
    expect(await save({ accountId, turnOn: "false", direction: "Shirinliklar" })).toEqual({ status: "success" });
    expect(new Set((await items()).map(({ status }) => status))).toEqual(new Set(["canceled"]));
    expect(await settings()).toMatchObject({ enabled: true, direction: "Shirinliklar", enabledBy: session.userId });
    await round(new Date(Date.now() + 1000));
    expect(net.prompts.at(-1)).toContain("Shirinliklar");
    // What was considered before is not proposed again.
    expect(net.prompts.at(-1)).toContain(first.title);
    const other = session.workspaceId;
    session.workspaceId = randomUUID();
    data.set("id", (await getDb().select().from(autopilotItems).where(eq(autopilotItems.workspaceId, other))).find(({ status }) => status === "planned")!.id);
    expect(await skipItemAction(idleActionState, data)).toMatchObject({ status: "error" });
  });

  const post = (number: number, likes: number) => ({ id: String(1000 + number), caption: `Post ${number}\nmatn`, media_type: "VIDEO", permalink: `https://www.instagram.com/reel/${number}/`, timestamp: new Date(Date.now() - (number + 3) * DAY).toISOString().replace(/\.\d+Z$/, "+0000"), like_count: likes, comments_count: 1 });

  it("learns from the account's own posts when it chooses topics", async () => {
    net.media = [post(1, 5), post(2, 500), post(3, 50), post(4, 1)];
    await turnOn();
    await round();
    expect(net.insightCalls).toBe(0);
    const prompt = net.prompts[0];
    expect(prompt.indexOf('"strongPosts":[{"title":"Post 2"')).toBeGreaterThan(-1);
    expect(prompt).toContain('{"title":"Post 4","likes":1,"comments":1}]');
    const page = html(await AutopilotPage());
    expect(page).toContain("Post 2");
    expect(page).toContain(t.statsLimited);
    // Read once a day.
    const before = vi.mocked(fetch).mock.calls.length;
    await round();
    expect(vi.mocked(fetch).mock.calls.slice(before).filter(([url]) => String(url).includes("graph.instagram.com"))).toHaveLength(0);
  });

  it("reads views and reach once Instagram allows it", async () => {
    net.media = [post(1, 5), { ...post(2, 1), like_count: undefined, caption: undefined }];
    await turnOn(["instagram_business_manage_insights"]);
    await round();
    expect(net.insightCalls).toBe(2);
    const stored = await getDb().select().from(instagramPosts).where(eq(instagramPosts.workspaceId, session.workspaceId)).orderBy(asc(instagramPosts.mediaId));
    expect(stored[0]).toMatchObject({ title: "Post 1", views: 900, reach: 700, saved: null, likes: 5 });
    expect(stored[1]).toMatchObject({ title: "", likes: null, comments: 1 });
    expect(html(await AutopilotPage())).not.toContain(t.statsLimited);
  });

  it("clears away old stories but keeps the videos", async () => {
    await turnOn();
    await finishVideo();
    const old = new Date(Date.now() - 15 * DAY);
    await getDb().update(autopilotItems).set({ scheduledAt: old }).where(own(autopilotItems));
    await round();
    expect(await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, session.workspaceId))).toHaveLength(1);
    await getDb().update(storyEpisodes).set({ updatedAt: old }).where(eq(storyEpisodes.workspaceId, session.workspaceId));
    await round();
    expect(await getDb().select().from(storySeries).where(eq(storySeries.workspaceId, session.workspaceId))).toHaveLength(0);
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, session.workspaceId))).toHaveLength(1);
  });
});
