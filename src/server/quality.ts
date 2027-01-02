import "server-only";
import { guessLanguage, readSections } from "@/features/drafts/sections";
import { checkQuality } from "./ai/content-generator";
import type { Content, Episode, Series } from "./ai/content-rules";
import type { EvaluationContext } from "./ai/evaluation";
import type { ContentDraft, StoryEpisode, StorySeries } from "./db/schema";

/** Turns what is stored into what the evaluators read, so the customer sees the quality of the current text, not of the first version. */

/** A draft as sections. One written by hand has no headings: its first sentence opens it and its last line closes it. */
export function draftContent(text: string): Content {
  const sections = readSections(text);
  const tags = /(?<![\p{L}\p{N}#&])#[\p{L}\p{M}\p{N}_]+/gu;
  const hashtags = (sections.hashtags || sections.body).match(tags) ?? [];
  let { hook, callToAction } = sections;
  let body = (sections.hashtags ? sections.body : sections.body.replace(tags, "")).trim();
  if (!hook) {
    hook = /^.*?(?:[.!?…](?=\s)|$)/m.exec(body)?.[0] ?? "";
    body = body.slice(hook.length).trim();
  }
  if (!callToAction) {
    const lastLine = body.slice(body.lastIndexOf("\n") + 1);
    callToAction = lastLine.split(/(?<=[.!?…])\s+/).slice(-2).join(" ");
    body = body.slice(0, body.length - lastLine.length) + lastLine.slice(0, lastLine.lastIndexOf(callToAction));
  }
  return { hook, body: body.trim(), callToAction, hashtags };
}

/** Null if there is no text yet. The language is a guess, because drafts do not store theirs. */
export async function draftQuality(draft: Pick<ContentDraft, "body" | "draftType">, idea?: { title: string } | null, audience?: string) {
  const { text } = draft.body;
  if (!text.trim()) return null;
  const language = guessLanguage(text);
  const report = await checkQuality(draftContent(text), { taskType: `content_${draft.draftType}`, language, brief: { topic: idea?.title ?? "", audience } });
  return report && { report, language };
}

type PlannedSeries = Pick<StorySeries, "title" | "logline" | "sourceText" | "language" | "characters">;
type PlannedEpisode = Pick<StoryEpisode, "number" | "title" | "summary">;

/** Null until the episodes have a plan. */
export async function seriesQuality(series: PlannedSeries, episodes: PlannedEpisode[]) {
  if (!episodes.some(({ summary }) => summary.trim())) return null;
  const output: Series = { title: series.title, logline: series.logline, characters: series.characters, episodes };
  return checkQuality(output, { taskType: "story_series", language: series.language, brief: { topic: series.sourceText } });
}

/** What an episode has to fit: its own plan, the cast, and what was told before it. */
export function episodeBrief(series: PlannedSeries, episode: PlannedEpisode, episodes: PlannedEpisode[]): NonNullable<EvaluationContext["brief"]> {
  const earlier = episodes.filter(({ number }) => number < episode.number).map(({ title, summary }) => `${title} ${summary}`);
  return {
    topic: `${episode.title} ${episode.summary}`,
    story: { characters: series.characters.map(({ name }) => name), about: [series.title, series.logline, ...earlier].join(" ") },
  };
}

/** Null until the episode has scenes. */
export async function episodeQuality(series: PlannedSeries, episode: PlannedEpisode & Pick<StoryEpisode, "scenes" | "caption" | "hashtags">, episodes: PlannedEpisode[]) {
  const nameOf = new Map(series.characters.map(({ id, name }) => [id, name]));
  const output: Episode = {
    scenes: episode.scenes.map((scene) => ({ ...scene, characterNames: scene.characterIds.flatMap((id) => nameOf.get(id) ?? []) })),
    caption: episode.caption,
    hashtags: episode.hashtags,
  };
  return checkQuality(output, { taskType: "story_episode", language: series.language, brief: episodeBrief(series, episode, episodes) });
}
