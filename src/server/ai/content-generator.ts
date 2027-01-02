import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { composeDraft, type DraftSections, type SectionId } from "@/features/drafts/sections";
import { and, count, eq, gte, ne, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { generationRuns, type Brand } from "@/server/db/schema";
import { failStaleRuns } from "@/server/generation-repository";
import { linkBrand } from "@/server/brands";
import { holdCredits, settleTextCredits } from "@/server/billing/credits";
import { ATTEMPT_WINDOW_MS, IN_FLIGHT_WINDOW_MS, MAX_ATTEMPTS_PER_DAY, MAX_ATTEMPTS_PER_WINDOW } from "./generation-limits";
import { operationalLimit } from "./operational-limits";
import { AiBudgetError, createUsageMeter } from "./spending";
import { AiProviderError } from "./core/errors";
import { contentRules } from "./content-rules";
import { evaluateOutput, toReport, type EvaluationContext, type Evaluator, type QualityRecord } from "./evaluation";
import { generateJson, type RoutingRecord } from "./orchestrator";
import { BRAND_PROMPT_VERSION, LANGUAGES, PROMPTS, type ContentFormat, type Language } from "./prompts/registry";
import { autopilotPlanSchema, autopilotScriptSchema, contentSchema, ideaSchema } from "./prompts/schemas";
import { AiRoutingError, planRoute, type RoutePlan } from "./routing";
import { modelKey } from "./model-registry";
import type { TaskType } from "./core/types";

export type GeneratedIdea = z.infer<typeof ideaSchema>;
export type GeneratedContent = z.infer<typeof contentSchema>;
export type AutopilotTopic = z.infer<typeof autopilotPlanSchema>["topics"][number];
export type AutopilotScript = z.infer<typeof autopilotScriptSchema>;
export type { ContentFormat };

type PromptProfile = { niche: string; subNiches?: string[]; targetAudience: { description: string; painPoints: string[] }; goals: string[]; language: string; tone: string; preferredFormats: string[]; constraints?: string[] };

/**
 * Callers pass whole database rows. Only these fields leave the server: no IDs or
 * timestamps, and not the profile language, which the request's language replaces.
 */
function promptProfile({ niche, subNiches, targetAudience, goals, tone, preferredFormats, constraints }: PromptProfile) {
  return { niche, subNiches, targetAudience, goals, tone, preferredFormats, constraints };
}

/**
 * Whose voice the content has. A selected brand takes the place of the creator's own
 * profile, which must not colour a client's content. Without one, nothing changes.
 */
function voice(profile: PromptProfile, brand?: Brand | null) {
  return brand ? { brand: promptBrand(brand) } : { profile: promptProfile(profile) };
}
/** Only what describes the brand: no IDs, no state. */
function promptBrand({ name, description, niche, targetAudience, tone, personality, guidelines, goals }: Brand) {
  return { name, description, niche, targetAudience, tone, personality, communicationGuidelines: guidelines, goals };
}

type SourceIdea = { title: string; description: string; hook: string; angle: string; outline: string[]; callToAction: string };
const promptIdea = (idea?: SourceIdea | null) => (idea ? { title: idea.title, description: idea.description, hook: idea.hook, angle: idea.angle, outline: idea.outline, callToAction: idea.callToAction } : null);

export class AiQuotaError extends Error {
  constructor() { super("The workspace reached its daily AI generation limit."); }
}

export class AiRateLimitError extends Error {
  constructor() { super("Too many generation attempts."); }
}

/** Too many generations in progress right now; nothing was started. */
export class AiBusyError extends Error {
  constructor(readonly scope: "workspace" | "global") { super("Too many generations are in progress."); this.name = "AiBusyError"; }
}

export class AiDuplicateRequestError extends Error {
  constructor() { super("This generation request was already submitted."); }
}

/** Semantic evaluators, see evaluation.ts. One that calls a model is paid for on every generation. */
const EVALUATORS: Evaluator[] = [contentRules];

/** The quality of content that is already stored, by the free evaluators only: pages ask for it each time they are shown. */
export async function checkQuality(output: unknown, context: EvaluationContext) {
  return toReport(await evaluateOutput(EVALUATORS.filter(({ method }) => method === "heuristic"), output, context));
}

async function startRun(workspaceId: string, taskType: TaskType, prompt: { version: string; outputSchemaVersion: string }, plan: RoutePlan, correlationId: string, requestKey: string, brand?: Brand | null) {
  const db = getDb();
  // Outside the transaction: a rejected request must not roll this cleanup back.
  await failStaleRuns(workspaceId);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ai:${workspaceId}`}, 0))`);
    const [existing] = await tx.select({ id: generationRuns.id }).from(generationRuns).where(and(
      eq(generationRuns.workspaceId, workspaceId),
      sql`${generationRuns.metadata}->>'requestKey' = ${requestKey}`,
    )).limit(1);
    if (existing) throw new AiDuplicateRequestError();
    const since = (ms: number) => and(eq(generationRuns.workspaceId, workspaceId), gte(generationRuns.createdAt, new Date(Date.now() - ms)));
    const attemptsSince = async (ms: number) => (await tx.select({ total: count() }).from(generationRuns).where(since(ms)))[0].total;
    // Only generations that delivered, or still may, use up the allowance.
    const [usage] = await tx.select({ total: count() }).from(generationRuns).where(and(since(24 * 60 * 60 * 1000), ne(generationRuns.status, "failed")));
    if (usage.total >= operationalLimit("AI_DAILY_GENERATION_LIMIT")) throw new AiQuotaError();
    if (await attemptsSince(ATTEMPT_WINDOW_MS) >= MAX_ATTEMPTS_PER_WINDOW || await attemptsSince(24 * 60 * 60 * 1000) >= MAX_ATTEMPTS_PER_DAY) throw new AiRateLimitError();
    // Only recent runs can still be calling the provider; older ones were interrupted.
    const inFlight = and(eq(generationRuns.status, "running"), gte(generationRuns.createdAt, new Date(Date.now() - IN_FLIGHT_WINDOW_MS)));
    const [own] = await tx.select({ total: count() }).from(generationRuns).where(and(eq(generationRuns.workspaceId, workspaceId), inFlight));
    if (own.total >= operationalLimit("AI_MAX_CONCURRENT_PER_WORKSPACE")) throw new AiBusyError("workspace");
    // Before the lock all workspaces share, which is held as briefly as possible.
    const id = randomUUID();
    await holdCredits(tx, { workspaceId, reference: id, kind: "text" });
    // Always taken after the workspace lock, so the two cannot deadlock.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai:concurrency', 0))`);
    const [all] = await tx.select({ total: count() }).from(generationRuns).where(inFlight);
    if (all.total >= operationalLimit("AI_MAX_CONCURRENT_GENERATIONS")) throw new AiBusyError("global");
    const [run] = await tx.insert(generationRuns).values({ id, workspaceId, taskType, provider: plan.models[0].provider, model: plan.models[0].modelId, promptVersion: brand ? `${prompt.version}+${BRAND_PROMPT_VERSION}` : prompt.version, outputSchemaVersion: prompt.outputSchemaVersion, status: "running", metadata: { correlationId, requestKey } }).returning({ id: generationRuns.id });
    await linkBrand(tx, workspaceId, brand?.id, "runId", run.id);
    return run.id;
  });
}

type RunOutcome = {
  status: "succeeded" | "failed";
  latencyMs: number;
  provider?: string;
  model?: string;
  modelVersion?: string;
  routing?: RoutingRecord;
  quality?: QualityRecord;
  output?: unknown;
  errorCategory?: string;
  usage: ReturnType<ReturnType<typeof createUsageMeter>["summary"]>;
};

async function finishRun(run: { workspaceId: string; runId: string; correlationId: string; requestKey: string }, outcome: RunOutcome) {
  // Extra detail lives in metadata, so records written before it existed stay valid.
  const metadata = {
    correlationId: run.correlationId,
    requestKey: run.requestKey,
    ...(outcome.routing ? { routing: outcome.routing } : {}),
    ...(outcome.modelVersion ? { modelVersion: outcome.modelVersion } : {}),
    ...(outcome.quality ? { quality: outcome.quality } : {}),
    ...(outcome.output === undefined ? {} : { output: outcome.output }),
  };
  await getDb().update(generationRuns).set({ status: outcome.status, latencyMs: outcome.latencyMs, ...outcome.usage, ...(outcome.provider ? { provider: outcome.provider } : {}), ...(outcome.model ? { model: outcome.model } : {}), errorCategory: outcome.errorCategory, metadata }).where(and(
    eq(generationRuns.workspaceId, run.workspaceId),
    eq(generationRuns.id, run.runId),
    eq(generationRuns.status, "running"),
  ));
  await settleTextCredits(run.workspaceId);
}

/** The one path every generation takes: plan, admit, call, record. */
async function runGeneration<T, O>(input: {
  workspaceId: string;
  taskType: TaskType;
  language: Language;
  correlationId: string;
  requestKey: string;
  prompt: { version: string; outputSchemaVersion: string; system: string; schema: z.ZodType<T> };
  userPrompt: string;
  brand?: Brand | null;
  /** What the content is for, so that its quality can be judged. */
  brief?: EvaluationContext["brief"];
  maxOutputTokens: number;
  /** What is kept with the run, taken from the validated answer. */
  toOutput: (data: T) => O;
  /** Puts the result where it belongs. If that fails, so does the generation, and the customer is not charged. */
  deliver?: (output: O) => Promise<void>;
}) {
  const startedAt = Date.now();
  let plan: RoutePlan;
  try {
    plan = planRoute(input.taskType);
  } catch (error) {
    if (!(error instanceof AiRoutingError)) throw error;
    throw new AiProviderError({ message: "AI generation is not configured for this task.", correlationId: input.correlationId, stage: "configuration" });
  }
  const runId = await startRun(input.workspaceId, input.taskType, input.prompt, plan, input.correlationId, input.requestKey, input.brand);
  const run = { workspaceId: input.workspaceId, runId, correlationId: input.correlationId, requestKey: input.requestKey };
  const usage = createUsageMeter({ workspaceId: input.workspaceId, runId });
  let routing: RoutingRecord | undefined;
  try {
    const result = await generateJson({ system: input.prompt.system, prompt: input.userPrompt, schema: input.prompt.schema, correlationId: input.correlationId, plan, meter: usage.meter, maxOutputTokens: input.maxOutputTokens, onRouting: (record) => { routing = record; } });
    const output = input.toOutput(result.data);
    const quality = await evaluateOutput(EVALUATORS, output, { taskType: input.taskType, language: input.language, brief: input.brief });
    await input.deliver?.(output);
    await finishRun(run, { status: "succeeded", usage: usage.summary(), latencyMs: result.latencyMs, provider: result.provider, model: result.model, modelVersion: result.modelVersion, routing, quality, output });
    return { output, runId, quality };
  } catch (error) {
    const errorCategory = error instanceof AiBudgetError ? `budget_${error.reason}` : error instanceof AiProviderError ? `${error.stage}${error.httpStatus ? `_${error.httpStatus}` : ""}` : error instanceof Error ? error.name : "unknown";
    const attempted = plan.models.find((model) => modelKey(model) === routing?.selected);
    await finishRun(run, { status: "failed", usage: usage.summary(), latencyMs: Date.now() - startedAt, provider: attempted?.provider, model: attempted?.modelId, routing, errorCategory }).catch(() => console.error("[ai-generation]", JSON.stringify({ event: "run_status_update_failed", correlationId: input.correlationId })));
    throw error;
  }
}

export async function generateIdeas(input: {
  workspaceId: string;
  brand?: Brand | null;
  profile: { niche: string; targetAudience: { description: string; painPoints: string[] }; goals: string[]; language: string; tone: string; preferredFormats: string[] };
  topic: string;
  language: Language;
  count: number;
  correlationId: string;
  requestKey: string;
}) {
  const context = { ...(input.brand ? voice(input.profile, input.brand) : promptProfile(input.profile)), language: LANGUAGES[input.language], topic: input.topic || `choose relevant topics from the ${input.brand ? "brand" : "profile"}`, count: input.count };
  const prompt = PROMPTS.ideas;
  const { output, runId } = await runGeneration({
    ...input,
    taskType: "idea_generation",
    prompt,
    userPrompt: prompt.build({ count: input.count, language: input.language, context }),
    maxOutputTokens: prompt.maxOutputTokens(input.count),
    toOutput: (data) => ({ ideas: [...new Map(data.ideas.map((idea) => [idea.title.toLocaleLowerCase(input.language), idea])).values()].slice(0, input.count) }),
  });
  return { ideas: output.ideas, runId };
}

export async function generateContent(input: {
  workspaceId: string;
  brand?: Brand | null;
  profile: { niche: string; targetAudience: { description: string; painPoints: string[] }; goals: string[]; language: string; tone: string; preferredFormats: string[]; constraints: string[] };
  format: ContentFormat;
  topic: string;
  language: Language;
  correlationId: string;
  requestKey: string;
  sourceIdea?: SourceIdea;
}) {
  const prompt = PROMPTS.content;
  const { output, runId, quality } = await runGeneration({
    ...input,
    taskType: `content_${input.format}`,
    prompt,
    brief: { topic: input.topic, audience: input.brand ? input.brand.targetAudience : input.profile.targetAudience.description },
    userPrompt: prompt.build({ format: input.format, language: input.language, context: { ...voice(input.profile, input.brand), topic: input.topic, sourceIdea: promptIdea(input.sourceIdea) } }),
    maxOutputTokens: prompt.maxOutputTokens(),
    toOutput: (data) => data,
  });
  return { text: composeDraft({ ...output, hashtags: output.hashtags.join(" ") }), runId, quality: toReport(quality) };
}

/** Writes one section of an existing draft again, with the others as context. */
export async function generateContentSection(input: {
  workspaceId: string;
  brand?: Brand | null;
  profile: PromptProfile;
  format: ContentFormat;
  title: string;
  sections: DraftSections;
  section: SectionId;
  language: Language;
  correlationId: string;
  requestKey: string;
  sourceIdea?: SourceIdea | null;
  deliver: (content: string) => Promise<void>;
}) {
  const prompt = PROMPTS.contentSection;
  const { [input.section]: currentVersion, ...otherSections } = input.sections;
  return runGeneration({
    ...input,
    taskType: "content_section",
    prompt: { ...prompt, schema: prompt.schemas[input.section] },
    userPrompt: prompt.build({ section: input.section, format: input.format, language: input.language, context: { ...voice(input.profile, input.brand), title: input.title, sourceIdea: promptIdea(input.sourceIdea), otherSections, currentVersion } }),
    maxOutputTokens: prompt.maxOutputTokens(),
    toOutput: (content) => content,
  });
}

export async function generateStorySeries(input: {
  workspaceId: string;
  brand?: Brand | null;
  sourceType: string;
  sourceText: string;
  visualStyle: string;
  episodeCount: number;
  language: Language;
  correlationId: string;
  requestKey: string;
}) {
  const prompt = PROMPTS.storySeries;
  const { output, runId } = await runGeneration({
    ...input,
    taskType: "story_series",
    prompt,
    brief: { topic: input.sourceText },
    userPrompt: prompt.build({ episodeCount: input.episodeCount, language: input.language, context: { sourceType: input.sourceType, source: input.sourceText, visualStyle: input.visualStyle, ...(input.brand ? { brand: promptBrand(input.brand) } : {}) } }),
    maxOutputTokens: prompt.maxOutputTokens(),
    toOutput: (data) => ({ ...data, episodes: data.episodes.slice(0, input.episodeCount) }),
  });
  return { ...output, runId };
}

export async function generateStoryEpisode(input: {
  workspaceId: string;
  brand?: Brand | null;
  language: Language;
  /** Only story material: no IDs or timestamps. */
  context: Record<string, unknown>;
  brief?: EvaluationContext["brief"];
  correlationId: string;
  requestKey: string;
}) {
  const prompt = PROMPTS.storyEpisode;
  const { output, runId } = await runGeneration({
    ...input,
    taskType: "story_episode",
    prompt,
    userPrompt: prompt.build({ language: input.language, context: { ...input.context, ...(input.brand ? { brand: promptBrand(input.brand) } : {}) } }),
    maxOutputTokens: prompt.maxOutputTokens(),
    toOutput: (data) => data,
  });
  return { ...output, runId };
}

/** What a post reached, as far as Instagram reports it. */
export type PostResult = { title: string; views?: number; reach?: number; likes?: number; comments?: number; saved?: number; shares?: number };
type AutopilotInput = { workspaceId: string; brand?: Brand | null; profile: PromptProfile; direction: string; language: Language; correlationId: string; requestKey: string };

/** Chooses the topics of the next videos. `deliver` stores them, so a plan that was not stored is not charged. */
export async function planAutopilotTopics(input: AutopilotInput & { count: number; earlierTopics: string[]; strongPosts: PostResult[]; weakPosts: PostResult[]; deliver: (topics: AutopilotTopic[]) => Promise<void> }) {
  const prompt = PROMPTS.autopilotPlan;
  const { direction, earlierTopics, strongPosts, weakPosts, deliver } = input;
  return runGeneration({
    ...input,
    taskType: "autopilot_plan",
    prompt,
    userPrompt: prompt.build({ count: input.count, language: input.language, context: { ...voice(input.profile, input.brand), ...(direction ? { direction } : {}), earlierTopics, ...(strongPosts.length ? { strongPosts, weakPosts } : {}) } }),
    maxOutputTokens: prompt.maxOutputTokens(input.count),
    toOutput: (data) => ({ topics: data.topics.slice(0, input.count) }),
    deliver: ({ topics }) => deliver(topics),
  });
}

/** Writes one whole video: scenes, voice-over, caption and hashtags. */
export async function writeAutopilotScript(input: AutopilotInput & { topic: { title: string; angle: string }; deliver: (script: AutopilotScript) => Promise<void> }) {
  const prompt = PROMPTS.autopilotScript;
  const { direction, topic, deliver } = input;
  return runGeneration({
    ...input,
    taskType: "autopilot_script",
    prompt,
    brief: { topic: topic.title, audience: input.brand ? input.brand.targetAudience : input.profile.targetAudience.description },
    userPrompt: prompt.build({ language: input.language, context: { ...voice(input.profile, input.brand), ...(direction ? { direction } : {}), topic } }),
    maxOutputTokens: prompt.maxOutputTokens(),
    toOutput: (data) => data,
    deliver,
  });
}
