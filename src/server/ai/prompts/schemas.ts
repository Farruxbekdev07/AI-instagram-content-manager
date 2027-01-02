import { z } from "zod";

/** Cuts an overlong answer instead of rejecting it, without splitting a surrogate pair. */
const text = (min: number, max: number) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim() : value),
  z.string().min(min).max(max),
);
const FORMAT_ALIASES: Record<string, string> = { reels: "reel", carousels: "carousel", posts: "post", stories: "story" };

/** Version these through the prompt registry when a shape changes. */
export const ideaSchema = z.object({
  title: text(3, 140),
  description: text(5, 4000),
  targetAudience: text(3, 300),
  contentFormat: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const format = value.trim().toLowerCase();
    return FORMAT_ALIASES[format] ?? format;
  }, z.enum(["reel", "carousel", "post", "story"])),
  hook: text(3, 500),
  angle: text(3, 500),
  outline: z.preprocess(
    (value) => (Array.isArray(value) ? value.filter((item) => typeof item !== "string" || item.trim()).slice(0, 8) : value),
    z.array(text(1, 500)).min(2).max(8),
  ),
  callToAction: text(2, 300),
  rationale: text(3, 800),
});
/**
 * Unusable ideas are dropped and the usable ones kept; only an answer with none
 * fails. Surplus items are dropped later.
 */
export const ideasSchema = z.object({
  ideas: z.array(z.unknown())
    .transform((items) => items.flatMap((item) => {
      const parsed = ideaSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }))
    .refine((ideas) => ideas.length > 0, "No usable idea."),
});

/** A hashtag the model formatted badly must not throw away the whole draft. */
const hashtagsSchema = z.array(z.string()).transform((tags) => tags
  // Uzbek words such as "o'zbek" often arrive with an apostrophe, which ends a hashtag.
  .map((tag) => `#${tag.trim().replace(/^#+/, "").replace(/['\u2018\u2019`]/g, "")}`)
  .filter((tag) => /^#[\p{L}\p{M}\p{N}_]+$/u.test(tag))
  .slice(0, 20));
export const contentSchema = z.object({
  hook: z.string().trim().min(2).max(500),
  body: z.string().trim().min(5).max(12000),
  callToAction: z.string().trim().min(2).max(500),
  hashtags: hashtagsSchema,
});

/** One section of a draft, as the text that goes into it. Unlike in a whole draft, hashtags may not be empty: they are all that was asked for. */
export const contentSectionSchemas = {
  hook: contentSchema.pick({ hook: true }).transform(({ hook }) => hook),
  body: contentSchema.pick({ body: true }).transform(({ body }) => body),
  callToAction: contentSchema.pick({ callToAction: true }).transform(({ callToAction }) => callToAction),
  hashtags: contentSchema.pick({ hashtags: true }).refine(({ hashtags }) => hashtags.length > 0, "No usable hashtag.").transform(({ hashtags }) => hashtags.join(" ")),
};

export const MAX_CHARACTERS = 6;
export const MAX_SCENES = 12;

const list = <T extends z.ZodType>(item: T, max: number) => z.preprocess(
  (value) => (Array.isArray(value) ? value.slice(0, max) : value),
  z.array(item),
);
const optionalText = (max: number) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : ""),
  z.string().max(max),
);

export const storySeriesSchema = z.object({
  title: text(2, 140),
  logline: text(5, 500),
  characters: list(z.object({ name: text(1, 60), role: optionalText(200), appearance: text(10, 400) }), MAX_CHARACTERS).refine((items) => items.length >= 1, "Too few items."),
  episodes: list(z.object({ title: text(2, 140), summary: text(10, 800) }), 10).refine((items) => items.length >= 1, "Too few items."),
});

/** Unusable topics are dropped, like ideas. */
export const autopilotPlanSchema = z.object({
  topics: z.array(z.unknown())
    .transform((items) => items.flatMap((item) => {
      const parsed = z.object({ title: text(3, 140), angle: text(5, 800), reason: optionalText(400) }).safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }))
    .refine((topics) => topics.length > 0, "No usable topic."),
});

/** Every scene is a paid clip and a paid voice-over, so an automatic video stays short. */
export const AUTOPILOT_SCENES = 5;
/** Short enough that a scene with its characters always fits the prompt of a video model. */
export const autopilotScriptSchema = z.object({
  title: text(2, 140),
  characters: list(z.object({ name: text(1, 60), role: optionalText(200), appearance: text(10, 250) }), 2),
  scenes: list(z.object({
    narration: text(2, 300),
    onScreenText: optionalText(80),
    visual: text(10, 500),
    durationSeconds: z.coerce.number().transform((value) => Math.min(8, Math.max(4, Math.round(value)))),
    characterNames: z.preprocess((value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 2) : []), z.array(z.string())),
  }), AUTOPILOT_SCENES).refine((items) => items.length >= 3, "Too few scenes."),
  caption: text(2, 1500),
  hashtags: hashtagsSchema,
});

export const storyEpisodeSchema = z.object({
  scenes: list(z.object({
    narration: text(2, 600),
    onScreenText: optionalText(120),
    visual: text(10, 600),
    durationSeconds: z.coerce.number().transform((value) => Math.min(15, Math.max(2, Math.round(value)))),
    characterNames: z.preprocess((value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, MAX_CHARACTERS) : []), z.array(z.string())),
  }), MAX_SCENES).refine((items) => items.length >= 3, "Too few scenes."),
  caption: text(2, 1500),
  hashtags: hashtagsSchema,
});
