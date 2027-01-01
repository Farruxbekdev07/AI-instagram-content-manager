/**
 * Operator limits, from the server environment only. An unreadable value keeps
 * the default, which is itself a limit; 0 pauses what it limits.
 */
const DEFAULTS = {
  AI_DAILY_GENERATION_LIMIT: 20,
  AI_MAX_CONCURRENT_GENERATIONS: 10,
  AI_MAX_CONCURRENT_PER_WORKSPACE: 3,
  AI_MAX_ACTIVE_JOBS: 20,
  AI_MAX_ACTIVE_JOBS_PER_WORKSPACE: 3,
  AI_DAILY_JOB_LIMIT: 10,
  AI_DAILY_VOICE_LIMIT: 60,
  REEL_DAILY_LIMIT: 20,
  AI_CIRCUIT_FAILURES: 3,
  AI_CIRCUIT_COOLDOWN_MS: 30_000,
} as const;

export function operationalLimit(name: keyof typeof DEFAULTS): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(value) && value >= 0 ? value : DEFAULTS[name];
}
