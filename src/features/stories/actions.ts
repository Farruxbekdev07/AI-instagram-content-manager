"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { AiBusyError, AiDuplicateRequestError, AiQuotaError, AiRateLimitError, generateStoryEpisode, generateStorySeries } from "@/server/ai/content-generator";
import { MAX_CHARACTERS, MAX_SCENES } from "@/server/ai/prompts/schemas";
import { AiProviderError } from "@/server/ai/core/errors";
import { AiBudgetError } from "@/server/ai/spending";
import { PlanLimitError } from "@/server/billing/config";
import { brandOf, BrandUnavailableError, requireBrand } from "@/server/brands";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { episodeBrief } from "@/server/quality";
import { consumeRateLimit, RATE_LIMITED_MESSAGE } from "@/server/rate-limit";
import { cancelSeriesClips } from "@/server/scene-clips";
import { ownsSceneMedia } from "@/server/story-media";
import { countSeries, createSeries, deleteSeries, getEpisode, listEpisodes, MAX_SERIES_PER_WORKSPACE, updateEpisode, updateSeries } from "@/server/story-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { SOURCE_TYPES, STORY_LANGUAGES, VISUAL_STYLES } from "./story-format";

const keys = <T extends object>(value: T) => Object.keys(value) as [keyof T & string, ...(keyof T & string)[]];
const uuid = z.string().uuid();
const error = (message: string): FormActionState => ({ status: "error", message });
const NOT_FOUND = "That story is not available in this workspace.";
const NOT_READY = "Story studio is not ready on this server yet (database update pending). Nothing was charged.";

/** Never includes provider responses; `AiProviderError` messages are written by the adapter. */
function generationFailure(failure: unknown, correlationId: string, workspaceId: string): FormActionState {
  if (failure instanceof BrandUnavailableError) return error(failure.message);
  if (failure instanceof AiQuotaError) return error("Your workspace reached its daily AI limit. Try again later.");
  if (failure instanceof PlanLimitError) return error(failure.message);
  if (failure instanceof AiRateLimitError) return error("Too many attempts. Wait a few minutes and try again.");
  if (failure instanceof AiBusyError) return error(failure.scope === "workspace" ? "Your earlier generations are still running. Wait for one to finish." : "AI is busy right now. Try again in a few seconds.");
  if (failure instanceof AiBudgetError) return error(failure.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "AI generation is temporarily unavailable. You were not charged.");
  if (failure instanceof AiDuplicateRequestError) return error("This request was already submitted. Reload the page to see the result.");
  if (failure instanceof AiProviderError) {
    logger.warn("story_generation_failed", { correlationId, workspaceId, stage: failure.stage, ...(failure.httpStatus ? { httpStatus: failure.httpStatus } : {}) });
    return error(`${failure.message} Reference: ${correlationId}.`);
  }
  if (isMissingTable(failure)) return error(NOT_READY);
  logger.error("story_generation_failed", failure, { correlationId, workspaceId });
  return error(`The story could not be generated. Try again. Reference: ${correlationId}.`);
}

const newSeriesSchema = z.object({
  sourceType: z.enum(keys(SOURCE_TYPES)),
  sourceText: z.string().trim().min(10, "Describe the story in at least 10 characters.").max(6000, "Keep the source under 6,000 characters."),
  language: z.enum(keys(STORY_LANGUAGES)),
  visualStyle: z.enum(keys(VISUAL_STYLES)),
  episodeCount: z.coerce.number().int().min(2).max(10),
  rights: z.literal("on").optional(),
  requestKey: uuid,
  mode: z.enum(["ai", "manual"]).default("ai"),
  title: z.string().trim().max(140).default(""),
  brandId: z.union([z.literal(""), uuid]).optional(),
});

const EPISODE_TITLES: Record<keyof typeof STORY_LANGUAGES, (number: number) => string> = { uz: (number) => `${number}-qism`, ru: (number) => `Эпизод ${number}`, en: (number) => `Episode ${number}` };

export async function createSeriesAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = newSeriesSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return error(parsed.error.issues[0]?.message ?? "Check the form.");
  const { rights, mode, title, brandId, ...input } = parsed.data;
  if (input.sourceType === "literary" && !rights) return error("Confirm that the work is in the public domain or that you have permission to adapt it.");
  if (mode === "manual" && title.length < 2) return error("Give the series a title.");
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  let seriesId: string;
  try {
    // Also proves the table exists, before anything is paid for.
    if ((await countSeries(workspace.id)) >= MAX_SERIES_PER_WORKSPACE) return error("Your workspace has too many series. Delete one you no longer need.");
    if (mode === "manual" && !(await consumeRateLimit("storyWrites", workspace.id))) return error(RATE_LIMITED_MESSAGE);
    const brand = await requireBrand(workspace.id, brandId);
    // Written by hand: no AI request, so it works while the provider does not.
    const story = mode === "manual"
      ? { title, logline: "", characters: [], episodes: Array.from({ length: input.episodeCount }, (_, index) => ({ title: EPISODE_TITLES[input.language](index + 1), summary: "" })) }
      : await generateStorySeries({ ...input, brand, visualStyle: VISUAL_STYLES[input.visualStyle].label, workspaceId: workspace.id, correlationId });
    seriesId = await createSeries(workspace.id, {
      title: story.title,
      logline: story.logline,
      sourceType: input.sourceType,
      sourceText: input.sourceText,
      language: input.language,
      visualStyle: input.visualStyle,
      characters: story.characters.map((character, index) => ({ id: `c${index + 1}`, ...character })),
    }, story.episodes, brand?.id);
  } catch (failure) {
    return generationFailure(failure, correlationId, workspace.id);
  }
  revalidatePath("/stories");
  redirect(`/stories/${seriesId}`);
}

export async function generateEpisodeAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = z.object({ episodeId: uuid, requestKey: uuid }).safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return error(NOT_FOUND);
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  try {
    const found = await getEpisode(workspace.id, parsed.data.episodeId);
    if (!found) return error(NOT_FOUND);
    const { series, episode } = found;
    const episodes = await listEpisodes(workspace.id, series.id);
    const story = await generateStoryEpisode({
      workspaceId: workspace.id,
      brand: await brandOf(workspace.id, "seriesId", series.id),
      language: series.language as keyof typeof STORY_LANGUAGES,
      requestKey: parsed.data.requestKey,
      correlationId,
      brief: episodeBrief(series, episode, episodes),
      context: {
        series: { title: series.title, logline: series.logline, sourceType: series.sourceType, source: series.sourceText },
        characters: series.characters.map(({ name, role, appearance }) => ({ name, role, appearance })),
        episodes: episodes.map((item) => ({ number: item.number, title: item.title, summary: item.summary })),
        storyboardEpisode: episode.number,
      },
    });
    const idByName = new Map(series.characters.map((character) => [character.name.trim().toLowerCase(), character.id]));
    await updateEpisode(workspace.id, episode.id, {
      scenes: story.scenes.map(({ characterNames, ...scene }) => ({ ...scene, characterIds: [...new Set(characterNames.flatMap((name) => idByName.get(name.trim().toLowerCase()) ?? []))] })),
      caption: story.caption,
      hashtags: story.hashtags,
    });
    revalidatePath(`/stories/${series.id}`);
    revalidatePath(`/stories/${series.id}/${episode.id}`);
    return { status: "success", message: "Storyboard ready." };
  } catch (failure) {
    return generationFailure(failure, correlationId, workspace.id);
  }
}

const characterSchema = z.object({
  id: z.string().regex(/^c\d{1,2}$/),
  name: z.string().trim().min(1, "Every character needs a name.").max(60),
  role: z.string().trim().max(200),
  appearance: z.string().trim().min(10, "Describe each character's appearance.").max(400),
});
const seriesSchema = z.object({
  seriesId: uuid,
  title: z.string().trim().min(2).max(140),
  visualStyle: z.enum(keys(VISUAL_STYLES)),
  characters: z.array(characterSchema).max(MAX_CHARACTERS),
});
const sceneSchema = z.object({
  id: uuid.optional(),
  narration: z.string().trim().max(600),
  onScreenText: z.string().trim().max(120),
  visual: z.string().trim().min(3, "Every scene needs a visual description.").max(600),
  durationSeconds: z.number().int().min(2).max(15),
  characterIds: z.array(z.string().regex(/^c\d{1,2}$/)).max(MAX_CHARACTERS),
  visualId: uuid.optional(),
  audioId: uuid.optional(),
});
const episodeSchema = z.object({
  episodeId: uuid,
  title: z.string().trim().min(2).max(140),
  summary: z.string().trim().max(800),
  scenes: z.array(sceneSchema).max(MAX_SCENES),
  caption: z.string().trim().max(1500),
  hashtags: z.array(z.string().trim().regex(/^#[\p{L}\p{M}\p{N}_]+$/u, "Hashtags start with # and contain no spaces or punctuation.")).max(20),
});

export async function saveSeriesAction(input: z.input<typeof seriesSchema>): Promise<FormActionState> {
  const parsed = seriesSchema.safeParse(input);
  if (!parsed.success) return error(parsed.error.issues[0]?.message ?? "Check the form.");
  const { workspace } = await resolveWorkspaceContext();
  if (!(await consumeRateLimit("storyWrites", workspace.id))) return error(RATE_LIMITED_MESSAGE);
  const { seriesId, ...values } = parsed.data;
  if (!(await updateSeries(workspace.id, seriesId, values))) return error(NOT_FOUND);
  revalidatePath("/stories");
  revalidatePath(`/stories/${seriesId}`);
  return { status: "success", message: "Saved. Scene prompts now use these descriptions." };
}

export async function saveEpisodeAction(input: z.input<typeof episodeSchema>): Promise<FormActionState> {
  const parsed = episodeSchema.safeParse(input);
  if (!parsed.success) return error(parsed.error.issues[0]?.message ?? "Check the form.");
  const { workspace } = await resolveWorkspaceContext();
  if (!(await consumeRateLimit("storyWrites", workspace.id))) return error(RATE_LIMITED_MESSAGE);
  const { episodeId, ...values } = parsed.data;
  // Also keeps another workspace's file IDs out of the storyboard.
  if (!(await ownsSceneMedia(workspace.id, episodeId, values.scenes))) return error("A file attached to a scene is no longer available. Remove it and attach it again.");
  if (!(await updateEpisode(workspace.id, episodeId, values))) return error(NOT_FOUND);
  // So that going back to a page never shows, and re-saves, the old version.
  revalidatePath("/stories", "layout");
  return { status: "success", message: "Saved." };
}

export async function deleteSeriesAction(formData: FormData): Promise<void> {
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return;
  const { workspace } = await resolveWorkspaceContext();
  // Nobody could use these any more, and the provider bills what it finishes.
  await cancelSeriesClips(workspace.id, id.data).catch((failure: unknown) => logger.error("scene_clip_cancel_failed", failure, { workspaceId: workspace.id }));
  await deleteSeries(workspace.id, id.data);
  revalidatePath("/stories");
  redirect("/stories");
}
