import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, lt, sql } from "drizzle-orm";
import { postingTimes } from "@/features/autopilot/slots";
import { voiceOf } from "@/features/stories/story-format";
import { composeCaption, MAX_CAPTION_LENGTH, readVideoPost } from "@/features/videos/post-content";
import { AiBusyError, AiDuplicateRequestError, AiQuotaError, AiRateLimitError, planAutopilotTopics, writeAutopilotScript, type AutopilotScript } from "../ai/content-generator";
import { AiBudgetError } from "../ai/spending";
import { PlanLimitError } from "../billing/config";
import { getBrand } from "../brands";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { autopilotItems, autopilotSettings, calendarEntries, creatorProfiles, generationJobs, publications, reelRenders, storyEpisodes, type AutopilotItem, type AutopilotSettings, type StoryScene } from "../db/schema";
import { JobError, type JobDeps } from "../jobs/service";
import type { ReelQueue } from "../jobs/queue";
import { workspaceClosing } from "../jobs/runner";
import { ACTIVE } from "../jobs/store";
import { logger } from "../logger";
import { contentFingerprint } from "../publishing/service";
import { getPublishingSettings } from "../publishing/settings";
import { REEL_DEADLINE_MS, ReelRequestError, startReel } from "../reels/service";
import { identifyScene, startSceneClip } from "../scene-clips";
import { startSceneVoice } from "../scene-voices";
import { isStoryMediaFull } from "../story-media";
import { createSeries, deleteSeries, getEpisode, updateEpisode } from "../story-repository";
import { VideoRequestError } from "../video-generation";
import { findVideoAsset, isCompletedVideo, isVideoStorageFull, saveVideoPost } from "../video-repository";
import { autopilotBlockers } from "./settings";
import { postLessons, refreshPostsQuietly } from "./stats";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How far ahead topics are planned. */
const PLAN_AHEAD_MS = 7 * DAY;
/** Plans again once nothing is planned beyond this. */
const PLAN_LEFT_MS = 2 * DAY;
/** Time a video needs at least; nothing is planned sooner. */
const SHORTEST_LEAD_MS = 3 * HOUR;
/** Money is spent on a video only this long before it goes out, so a topic can be skipped until then. */
export const PRODUCTION_LEAD_MS = 2 * DAY;
/** A video that cannot be finished is given up this long after its time. */
const GIVE_UP_MS = 3 * DAY;
const KEEP_STORY_MS = 14 * DAY;
const MAX_SCRIPT_ATTEMPTS = 5;
/** Paid attempts for one clip, one voice-over and the assembly of one Reel. */
const MAX_TRIES = 2;
const EARLIER_TOPICS = 60;
/** So many videos failing in a row is no accident, and every try may cost money. */
const FAILURES_TO_STOP = 3;

export type EngineDeps = { now?: Date; jobs?: JobDeps; reels?: ReelQueue };
type Context = { settings: AutopilotSettings; now: Date; deps: EngineDeps; /** One text request per round keeps a run short. */ text: number };

const after = (now: Date, ms: number) => new Date(now.getTime() + ms);
const mine = (item: Pick<AutopilotItem, "id" | "workspaceId">) => and(eq(autopilotItems.workspaceId, item.workspaceId), eq(autopilotItems.id, item.id));
const LIVE: AutopilotItem["status"][] = ["planned", "making"];

/** Nothing was spent and nothing is wrong with the video: it only has to wait. */
function waitFor(error: unknown): { problem: string; ms: number } | null {
  if (error instanceof PlanLimitError) return { problem: "credits", ms: 3 * HOUR };
  if (error instanceof AiBudgetError) return { problem: "budget", ms: HOUR };
  if (error instanceof AiQuotaError || (error instanceof JobError && error.reason === "daily_limit")) return { problem: "daily_limit", ms: HOUR };
  if (error instanceof JobError) return error.reason === "unavailable" ? { problem: "server", ms: HOUR } : { problem: "busy", ms: 10 * MINUTE };
  if (error instanceof AiBusyError || error instanceof AiRateLimitError || error instanceof AiDuplicateRequestError) return { problem: "busy", ms: 10 * MINUTE };
  // For example a daily limit of Reels, or a clip the customer started at the same moment.
  if (error instanceof VideoRequestError || error instanceof ReelRequestError) return { problem: "busy", ms: 30 * MINUTE };
  return null;
}

async function voiceOfChannel({ workspaceId, brandId, direction, language }: AutopilotSettings) {
  const [profile] = await getDb().select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId)).limit(1);
  return {
    workspaceId, direction, language, brand: brandId ? await getBrand(workspaceId, brandId) : null,
    profile: profile ?? { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "", tone: "Friendly", preferredFormats: [] },
  };
}

/** Posting times nothing is planned for yet, by AutoPilot or by the customer. */
async function freeTimes({ settings, now }: Context, from: Date, until: Date): Promise<Date[]> {
  const { workspaceId } = settings;
  const { timeZone } = await getPublishingSettings(workspaceId);
  const taken = [
    ...await getDb().select({ at: autopilotItems.scheduledAt }).from(autopilotItems).where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, LIVE), gt(autopilotItems.scheduledAt, now))),
    ...await getDb().select({ at: calendarEntries.scheduledAt }).from(calendarEntries).where(and(eq(calendarEntries.workspaceId, workspaceId), gt(calendarEntries.scheduledAt, now))),
  ];
  const times = new Set(taken.map(({ at }) => at.getTime()));
  return postingTimes(settings, timeZone, from, until).filter((at) => !times.has(at.getTime()));
}

async function planTopics(context: Context): Promise<boolean> {
  const { settings, now } = context;
  const { workspaceId } = settings;
  if (settings.nextPlanAt > now) return false;
  const [later] = await getDb().select({ id: autopilotItems.id }).from(autopilotItems)
    .where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, [...LIVE, "scheduled"]), gt(autopilotItems.scheduledAt, after(now, PLAN_LEFT_MS)))).limit(1);
  if (later) return false;
  const times = await freeTimes(context, after(now, SHORTEST_LEAD_MS), after(now, PLAN_AHEAD_MS));
  if (!times.length) return false;
  // Taken before the paid request, so two runs at once cannot both plan.
  const [claimed] = await getDb().update(autopilotSettings).set({ nextPlanAt: after(now, HOUR) })
    .where(and(eq(autopilotSettings.workspaceId, workspaceId), eq(autopilotSettings.enabled, true), lte(autopilotSettings.nextPlanAt, now))).returning({ id: autopilotSettings.workspaceId });
  if (!claimed) return false;
  const save = (planProblem: string | null, nextPlanAt: Date) => getDb().update(autopilotSettings).set({ planProblem, nextPlanAt }).where(eq(autopilotSettings.workspaceId, workspaceId));
  try {
    const earlier = await getDb().select({ title: autopilotItems.title }).from(autopilotItems).where(eq(autopilotItems.workspaceId, workspaceId)).orderBy(desc(autopilotItems.createdAt)).limit(EARLIER_TOPICS);
    await planAutopilotTopics({
      ...await voiceOfChannel(settings), count: times.length, earlierTopics: earlier.map(({ title }) => title), ...await postLessons(workspaceId, settings.accountId!, now),
      correlationId: randomUUID(), requestKey: randomUUID(),
      deliver: async (topics) => {
        await getDb().insert(autopilotItems).values(topics.map((topic, index) => ({ ...topic, workspaceId, brandId: settings.brandId, scheduledAt: times[index] })));
      },
    });
    await save(null, now);
  } catch (error) {
    const wait = waitFor(error) ?? { problem: "provider", ms: HOUR };
    logger.warn("autopilot_plan_failed", { workspaceId, problem: wait.problem });
    await save(wait.problem, after(now, wait.ms));
  }
  return true;
}

const fail = async (item: AutopilotItem, problem: string) => {
  await getDb().update(autopilotItems).set({ status: "failed", problem }).where(and(mine(item), inArray(autopilotItems.status, LIVE)));
  logger.warn("autopilot_item_failed", { itemId: item.id, problem });
};
const postpone = (item: AutopilotItem, problem: string | null, nextAttemptAt: Date, attempts = item.attempts) =>
  getDb().update(autopilotItems).set({ problem, nextAttemptAt, attempts }).where(and(mine(item), eq(autopilotItems.status, item.status)));

/** The script becomes a story the customer can open, correct and use like any other. */
async function storeScript(item: AutopilotItem, settings: AutopilotSettings, script: AutopilotScript): Promise<void> {
  const { workspaceId } = item;
  const characters = script.characters.map((character, index) => ({ id: `c${index + 1}`, ...character }));
  const idByName = new Map(characters.map(({ id, name }) => [name.trim().toLowerCase(), id]));
  const seriesId = await createSeries(workspaceId, { title: script.title, logline: item.angle.slice(0, 500), sourceType: "original", sourceText: `${item.title}\n${item.angle}`, language: settings.language, visualStyle: settings.visualStyle, characters }, [{ title: script.title, summary: item.angle.slice(0, 800) }], item.brandId);
  const [episode] = await getDb().select({ id: storyEpisodes.id }).from(storyEpisodes).where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.seriesId, seriesId)));
  await updateEpisode(workspaceId, episode.id, {
    scenes: script.scenes.map(({ characterNames, ...scene }) => ({ ...scene, characterIds: [...new Set(characterNames.flatMap((name) => idByName.get(name.trim().toLowerCase()) ?? []))] })),
    caption: script.caption, hashtags: script.hashtags,
  });
  const [linked] = await getDb().update(autopilotItems).set({ status: "making", episodeId: episode.id, problem: null, nextAttemptAt: new Date() }).where(and(mine(item), eq(autopilotItems.status, "planned"))).returning({ id: autopilotItems.id });
  // Skipped while it was being written: leave nothing behind.
  if (!linked) await deleteSeries(workspaceId, seriesId);
}

async function writeScript(item: AutopilotItem, context: Context): Promise<void> {
  if (context.text < 1) return;
  const { settings, now } = context;
  // Taken before the paid request. If the worker dies, the item is tried again after this.
  const [claimed] = await getDb().update(autopilotItems).set({ nextAttemptAt: after(now, 15 * MINUTE) }).where(and(mine(item), eq(autopilotItems.status, "planned"), lte(autopilotItems.nextAttemptAt, now))).returning({ id: autopilotItems.id });
  if (!claimed) return;
  context.text -= 1;
  try {
    await writeAutopilotScript({ ...await voiceOfChannel(settings), topic: { title: item.title, angle: item.angle }, correlationId: randomUUID(), requestKey: randomUUID(), deliver: (script) => storeScript(item, settings, script) });
  } catch (error) {
    const wait = waitFor(error);
    if (wait) return void (await postpone(item, wait.problem, after(now, wait.ms)));
    logger.error("autopilot_script_failed", error, { itemId: item.id });
    const attempts = item.attempts + 1;
    if (attempts >= MAX_SCRIPT_ATTEMPTS) return fail(item, "script");
    await postpone(item, "provider", after(now, 10 * MINUTE * 2 ** (attempts - 1)), attempts);
  }
}

type Kind = "video_generation" | "audio_generation";
const SLOTS: { slot: "visualId" | "audioId"; kind: Kind; problem: string }[] = [{ slot: "visualId", kind: "video_generation", problem: "clip" }, { slot: "audioId", kind: "audio_generation", problem: "voice" }];

async function sceneJobs(workspaceId: string, episodeId: string) {
  const rows = await getDb().select({ sceneId: sql<string>`${generationJobs.input}->'scene'->>'sceneId'`, kind: generationJobs.kind, status: generationJobs.status, errorCategory: generationJobs.errorCategory })
    .from(generationJobs).where(and(eq(generationJobs.workspaceId, workspaceId), sql`${generationJobs.input}->'scene'->>'episodeId' = ${episodeId}`));
  return (sceneId: string | undefined, kind: Kind) => {
    const own = sceneId ? rows.filter((row) => row.sceneId === sceneId && row.kind === kind) : [];
    // A refusal by our own budget reached no provider and is no attempt.
    return { active: own.some(({ status }) => ACTIVE.includes(status)), tries: own.filter(({ status, errorCategory }) => !ACTIVE.includes(status) && !errorCategory?.startsWith("budget_")).length };
  };
}

/** Starts what is missing. True once every scene has its clip and its voice. */
async function completeScenes(item: AutopilotItem, episodeId: string, { settings, now, deps }: Context): Promise<boolean> {
  const { workspaceId } = item;
  // Read before the scenes: a job that ends in between is then found attached.
  const jobsOf = await sceneJobs(workspaceId, episodeId);
  const scenes: StoryScene[] = (await getEpisode(workspaceId, episodeId))?.episode.scenes ?? [];
  const missing = scenes.flatMap((scene, index) => SLOTS.filter(({ slot }) => !scene[slot] && (slot === "visualId" || scene.narration.trim())).map((part) => ({ ...part, scene, index })));
  if (!missing.length) return true;
  const states = missing.map((part) => ({ ...part, ...jobsOf(part.scene.id, part.kind) }));
  const hopeless = states.find(({ active, tries }) => !active && tries >= MAX_TRIES);
  if (hopeless) {
    await fail(item, hopeless.problem);
    return false;
  }
  if (await isStoryMediaFull(workspaceId) || await isVideoStorageFull(workspaceId)) {
    await postpone(item, "storage", after(now, 3 * HOUR));
    return false;
  }
  for (const { scene, index, slot, active } of states) {
    if (active) continue;
    try {
      const found = await identifyScene({ workspaceId, episodeId, index, sceneId: scene.id, slot, fileId: undefined });
      if (slot === "visualId") await startSceneClip(found, randomUUID(), deps.jobs);
      else await startSceneVoice(found, voiceOf(settings.voice), randomUUID(), deps.jobs);
    } catch (error) {
      const wait = waitFor(error);
      if (!wait) throw error;
      // As many at once as the workspace may have: the rest follows when one ends.
      if (error instanceof JobError && error.reason === "too_many_jobs") break;
      await postpone(item, wait.problem, after(now, wait.ms));
      return false;
    }
  }
  if (item.problem) await postpone(item, null, now);
  return false;
}

/** Puts the finished video into the calendar, from where it is posted like every other. */
async function schedule(item: AutopilotItem, videoId: string, context: Context): Promise<void> {
  const { workspaceId } = item;
  const { settings, now } = context;
  const found = await getEpisode(workspaceId, item.episodeId!);
  const [asset] = await findVideoAsset(workspaceId, videoId);
  if (!found || !asset || !isCompletedVideo(asset)) return fail(item, "deleted");
  const { title, caption } = found.episode;
  const hashtags = [...found.episode.hashtags];
  while (hashtags.length && composeCaption({ caption, hashtags }).length > MAX_CAPTION_LENGTH) hashtags.pop();
  // A text the customer has already written for this video is kept.
  if (!readVideoPost(asset.metadata).caption) await saveVideoPost(workspaceId, videoId, { title, caption, hashtags });
  const [ready] = await findVideoAsset(workspaceId, videoId);
  const scheduledAt = item.scheduledAt > after(now, 5 * MINUTE) ? item.scheduledAt : (await freeTimes(context, after(now, 5 * MINUTE), after(now, 30 * DAY)))[0];
  if (!scheduledAt) return fail(item, "no_time");
  await getDb().transaction(async (tx) => {
    const [current] = await tx.select({ status: autopilotItems.status }).from(autopilotItems).where(mine(item)).for("update");
    if (current?.status !== "making") return;
    const [entry] = await tx.insert(calendarEntries).values({
      workspaceId, brandId: item.brandId, title: title.slice(0, 140), scheduledAt, videoAssetId: videoId,
      approvedBy: settings.enabledBy, approvedAccountId: settings.accountId, approvedFingerprint: contentFingerprint(ready), aiLabel: true,
    }).returning({ id: calendarEntries.id });
    await tx.update(autopilotItems).set({ status: "scheduled", calendarEntryId: entry.id, scheduledAt, problem: null }).where(mine(item));
  });
  logger.info("autopilot_item_scheduled", { itemId: item.id });
}

/** Where a video stands is read from the clips, voices and Reels themselves, so a round can stop anywhere and be repeated. */
async function makeVideo(item: AutopilotItem, context: Context): Promise<void> {
  const { workspaceId, episodeId } = item;
  const { now, deps } = context;
  if (!episodeId) return fail(item, "deleted");
  const renders = await getDb().select({ id: reelRenders.id, status: reelRenders.status, errorCategory: reelRenders.errorCategory, createdAt: reelRenders.createdAt }).from(reelRenders)
    .where(and(eq(reelRenders.workspaceId, workspaceId), eq(reelRenders.episodeId, episodeId))).orderBy(desc(reelRenders.createdAt));
  const [latest] = renders;
  if (latest?.status === "succeeded") return schedule(item, latest.id, context);
  if (latest && ["queued", "running"].includes(latest.status) && latest.createdAt > after(now, -REEL_DEADLINE_MS)) return;
  // One that never reached the worker is no attempt.
  if (renders.filter(({ errorCategory }) => errorCategory !== "not_sent").length >= MAX_TRIES) return fail(item, "reel");
  if (!(await completeScenes(item, episodeId, context))) return;
  try {
    await startReel({ workspaceId, episodeId, subtitles: true }, deps.reels);
    if (item.problem) await postpone(item, null, now);
  } catch (error) {
    const wait = waitFor(error);
    if (!wait) throw error;
    await postpone(item, wait.problem, after(now, 10 * MINUTE));
  }
}

/** Videos that were ready but not posted because AutoPilot was off or the server was down get the next free time. */
async function rescheduleMissed(context: Context): Promise<void> {
  const { workspaceId } = context.settings;
  const missed = await getDb().select({ item: autopilotItems, entry: calendarEntries }).from(autopilotItems).innerJoin(calendarEntries, eq(calendarEntries.id, autopilotItems.calendarEntryId))
    .where(and(eq(autopilotItems.workspaceId, workspaceId), eq(autopilotItems.status, "scheduled"), isNotNull(calendarEntries.approvedBy), isNull(calendarEntries.publicationId), isNull(calendarEntries.doneAt), inArray(calendarEntries.problem, ["automation_off", "missed", "no_authorization", "wrong_account", "account_not_active"])))
    .orderBy(asc(autopilotItems.scheduledAt)).limit(20);
  for (const { item, entry } of missed) {
    const [scheduledAt] = await freeTimes(context, after(context.now, 5 * MINUTE), after(context.now, 30 * DAY));
    if (!scheduledAt) return;
    await getDb().transaction(async (tx) => {
      // The permission given last, and only if the customer has not touched the entry meanwhile.
      const [moved] = await tx.update(calendarEntries).set({ scheduledAt, problem: null, approvedBy: context.settings.enabledBy, approvedAccountId: context.settings.accountId })
        .where(and(eq(calendarEntries.id, entry.id), eq(calendarEntries.problem, entry.problem!), isNull(calendarEntries.publicationId), isNotNull(calendarEntries.approvedBy))).returning({ id: calendarEntries.id });
      if (moved) await tx.update(autopilotItems).set({ scheduledAt }).where(mine(item));
    });
  }
}

/** The scene files of finished videos would fill the storage. The Reel itself stays in the library. */
async function removeOldStories(workspaceId: string, now: Date): Promise<void> {
  const old = await getDb().select({ seriesId: storyEpisodes.seriesId }).from(autopilotItems).innerJoin(storyEpisodes, and(eq(storyEpisodes.workspaceId, autopilotItems.workspaceId), eq(storyEpisodes.id, autopilotItems.episodeId)))
    .where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, ["scheduled", "failed", "canceled"]), lt(autopilotItems.scheduledAt, after(now, -KEEP_STORY_MS)), lt(storyEpisodes.updatedAt, after(now, -KEEP_STORY_MS)))).limit(20);
  for (const { seriesId } of old) await deleteSeries(workspaceId, seriesId);
}

/** Switches AutoPilot off when it keeps failing. The owner sees why and can switch it on again. */
async function stopIfFailing(settings: AutopilotSettings): Promise<boolean> {
  const { workspaceId, enabledAt } = settings;
  const ended = await getDb().select({ status: autopilotItems.status }).from(autopilotItems)
    .where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, ["scheduled", "failed"]), enabledAt ? gt(autopilotItems.updatedAt, enabledAt) : undefined))
    .orderBy(desc(autopilotItems.updatedAt)).limit(FAILURES_TO_STOP);
  if (ended.length < FAILURES_TO_STOP || ended.some(({ status }) => status !== "failed")) return false;
  await getDb().update(autopilotSettings).set({ enabled: false, planProblem: "stopped" }).where(eq(autopilotSettings.workspaceId, workspaceId));
  logger.error("autopilot_stopped", undefined, { workspaceId });
  return true;
}

/**
 * One round for one workspace. Each round does what can be done now and leaves the
 * rest to the next. Safe to repeat and to run twice at once.
 */
export async function runAutopilot(workspaceId: string, deps: EngineDeps = {}): Promise<"off" | "blocked" | "done"> {
  const now = deps.now ?? new Date();
  const [settings] = await getDb().select().from(autopilotSettings).where(and(eq(autopilotSettings.workspaceId, workspaceId), eq(autopilotSettings.enabled, true))).limit(1);
  if (!settings || (await workspaceClosing(workspaceId))) return "off";
  await removeOldStories(workspaceId, now);
  if (await stopIfFailing(settings)) return "off";
  if ((await autopilotBlockers(settings)).length) return "blocked";
  const context: Context = { settings, now, deps, text: 1 };

  if (!settings.statsAt || settings.statsAt < after(now, -DAY)) {
    await getDb().update(autopilotSettings).set({ statsAt: now }).where(eq(autopilotSettings.workspaceId, workspaceId));
    await refreshPostsQuietly(workspaceId, settings.accountId!);
  }
  await rescheduleMissed(context);
  if (await planTopics(context)) context.text -= 1;

  const items = await getDb().select().from(autopilotItems)
    .where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, LIVE), lte(autopilotItems.nextAttemptAt, now), lte(autopilotItems.scheduledAt, after(now, PRODUCTION_LEAD_MS))))
    .orderBy(asc(autopilotItems.scheduledAt)).limit(20);
  let broken: unknown;
  for (const item of items) {
    try {
      if (item.scheduledAt < after(now, -GIVE_UP_MS)) await fail(item, item.problem ?? "timed_out");
      else if (item.status === "planned") await writeScript(item, context);
      else await makeVideo(item, context);
    } catch (error) {
      // One video must not hold up the others.
      logger.error("autopilot_item_error", error, { itemId: item.id });
      await postpone(item, "other", after(now, 30 * MINUTE)).catch(() => undefined);
      broken = error;
    }
  }
  if (broken) throw broken;
  return "done";
}

/** Workspaces with work to do. */
export async function listAutopilotWorkspaces(): Promise<string[]> {
  try {
    return (await getDb().select({ id: autopilotSettings.workspaceId }).from(autopilotSettings).where(eq(autopilotSettings.enabled, true))).map(({ id }) => id);
  } catch (error) {
    // Deployed before its migration.
    if (isMissingTable(error)) return [];
    throw error;
  }
}

/** Drops a video before it is in the calendar. Clips already ordered are finished and stay in the story. */
export async function skipItem(workspaceId: string, id: string): Promise<boolean> {
  const rows = await getDb().update(autopilotItems).set({ status: "canceled", problem: null }).where(and(eq(autopilotItems.workspaceId, workspaceId), eq(autopilotItems.id, id), inArray(autopilotItems.status, LIVE))).returning({ id: autopilotItems.id });
  return rows.length > 0;
}

/** The plan as the customer sees it: what is ahead and what happened in the last weeks. */
export async function listItems(workspaceId: string, now = new Date()) {
  const rows = await getDb().select({
    item: autopilotItems, seriesId: storyEpisodes.seriesId,
    // A column that is never null comes first: by it Drizzle tells whether there is an entry.
    entry: { scheduledAt: calendarEntries.scheduledAt, doneAt: calendarEntries.doneAt, problem: calendarEntries.problem, approvedBy: calendarEntries.approvedBy },
    publication: publications.status, errorCategory: publications.errorCategory, permalink: publications.permalink,
  }).from(autopilotItems)
    .leftJoin(storyEpisodes, and(eq(storyEpisodes.workspaceId, autopilotItems.workspaceId), eq(storyEpisodes.id, autopilotItems.episodeId)))
    .leftJoin(calendarEntries, eq(calendarEntries.id, autopilotItems.calendarEntryId))
    .leftJoin(publications, eq(publications.id, calendarEntries.publicationId))
    .where(and(eq(autopilotItems.workspaceId, workspaceId), gte(autopilotItems.scheduledAt, after(now, -30 * DAY)), sql`${autopilotItems.status} <> 'canceled'`))
    .orderBy(desc(autopilotItems.scheduledAt)).limit(100);
  return rows;
}
