/** `maxDuration` of the pages that run generation actions is 120s; keep headroom for auth and database work. */
export const MAX_GENERATION_DEADLINE_MS = 110_000;
export const MIN_GENERATION_DEADLINE_MS = 5_000;
export const DEFAULT_GENERATION_DEADLINE_MS = 100_000;

/** Far beyond any live request, so an older unfinished run was interrupted. */
export const STALE_RUN_AFTER_MS = 5 * 60_000;
export const ABANDONED_RUN_CATEGORY = "abandoned";

/** A run younger than this may still be calling the provider: the longest deadline, plus margin. */
export const IN_FLIGHT_WINDOW_MS = MAX_GENERATION_DEADLINE_MS + 40_000;
/** Abuse limits on attempts, failed ones included. */
export const ATTEMPT_WINDOW_MS = 5 * 60_000;
export const MAX_ATTEMPTS_PER_WINDOW = 10;
export const MAX_ATTEMPTS_PER_DAY = 60;

export function generationDeadlineMs(value = process.env.AI_GENERATION_DEADLINE_MS): number {
  const parsed = Number(value?.trim() || Number.NaN);
  if (!Number.isFinite(parsed)) return DEFAULT_GENERATION_DEADLINE_MS;
  return Math.min(MAX_GENERATION_DEADLINE_MS, Math.max(MIN_GENERATION_DEADLINE_MS, Math.floor(parsed)));
}
