import { z } from "zod";

/** Bounds what one edit costs to make; also Instagram's shortest and our Reels' longest video. */
export const MIN_TRIM_SECONDS = 1;
export const MAX_TRIM_SECONDS = 180;

export const trimSchema = z.object({ start: z.number().min(0).max(24 * 3600), end: z.number().max(24 * 3600) })
  .refine(({ start, end }) => end - start >= MIN_TRIM_SECONDS, `Keep at least ${MIN_TRIM_SECONDS} second.`)
  .refine(({ start, end }) => end - start <= MAX_TRIM_SECONDS, `Keep at most ${MAX_TRIM_SECONDS} seconds.`);
export type Trim = z.infer<typeof trimSchema>;
