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
