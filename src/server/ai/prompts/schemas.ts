import { z } from "zod";

/** Version these through the prompt registry when a shape changes. */
export const ideaSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5).max(4000),
  targetAudience: z.string().trim().min(3).max(300),
  contentFormat: z.preprocess((value) => (typeof value === "string" ? value.trim().toLowerCase() : value), z.enum(["reel", "carousel", "post", "story"])),
  hook: z.string().trim().min(3).max(500),
  angle: z.string().trim().min(3).max(500),
  outline: z.array(z.string().trim().min(1).max(500)).min(2).max(8),
  callToAction: z.string().trim().min(2).max(300),
  rationale: z.string().trim().min(3).max(800),
});
// Surplus items are dropped later instead of failing an otherwise usable answer.
export const ideasSchema = z.object({ ideas: z.array(ideaSchema).min(1) });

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
