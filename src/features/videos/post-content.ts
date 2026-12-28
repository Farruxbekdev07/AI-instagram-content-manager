import { z } from "zod";

/** Instagram's limits for one post. */
export const MAX_CAPTION_LENGTH = 2200;
export const MAX_HASHTAGS = 30;
export const MAX_TITLE_LENGTH = 140;

export type VideoPost = { title: string; caption: string; hashtags: string[] };

const HASHTAG = /^#[\p{L}\p{M}\p{N}_]+$/u;

/** Splits what a person typed into tags. Apostrophes are dropped: they would end an Uzbek tag early. */
export function parseHashtags(value: string): { hashtags: string[]; invalid: string[] } {
  const tags = value.split(/[\s,]+/).map((tag) => tag.replace(/^#+/, "").replace(/['\u2018\u2019`]/g, "")).filter(Boolean).map((tag) => `#${tag}`);
  return { hashtags: [...new Set(tags.filter((tag) => HASHTAG.test(tag)))], invalid: tags.filter((tag) => !HASHTAG.test(tag)) };
}

/** Exactly the text that would be posted under the video. */
export function composeCaption({ caption, hashtags }: Pick<VideoPost, "caption" | "hashtags">): string {
  return [caption.trim(), hashtags.join(" ")].filter(Boolean).join("\n\n");
}

export const videoPostSchema = z.object({
  title: z.string().trim().max(MAX_TITLE_LENGTH, `Use at most ${MAX_TITLE_LENGTH} characters.`),
  caption: z.string().trim().max(MAX_CAPTION_LENGTH, `Use at most ${MAX_CAPTION_LENGTH} characters.`),
  hashtags: z.string().max(3000),
}).transform(({ title, caption, hashtags }, context) => {
  const parsed = parseHashtags(hashtags);
  const fail = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
  if (parsed.invalid.length) fail("hashtags", `These are not valid hashtags: ${parsed.invalid.slice(0, 5).join(" ")}`);
  if (parsed.hashtags.length > MAX_HASHTAGS) fail("hashtags", `Use at most ${MAX_HASHTAGS} hashtags.`);
  if (composeCaption({ caption, hashtags: parsed.hashtags }).length > MAX_CAPTION_LENGTH) fail("caption", `Caption and hashtags together must stay within ${MAX_CAPTION_LENGTH} characters.`);
  return { title, caption, hashtags: parsed.hashtags };
});

const storedSchema = z.object({ post: z.object({ title: z.string(), caption: z.string(), hashtags: z.array(z.string()) }) });

/** The saved post details of a video; empty when nothing was saved. */
export function readVideoPost(metadata: unknown): VideoPost {
  const stored = storedSchema.safeParse(metadata);
  return stored.success ? stored.data.post : { title: "", caption: "", hashtags: [] };
}

export function videoTitle(asset: { originalFileName: string; metadata: unknown }): string {
  return readVideoPost(asset.metadata).title || asset.originalFileName;
}
