import "server-only";
import { lt, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import { isMissingTable } from "./db/errors";
import { rateLimitCounters } from "./db/schema";
import { logger } from "./logger";

const tenMinutes = 10 * 60_000;
export const RATE_LIMITS = {
  ideaWrites: { max: 30, windowMs: tenMinutes },
  draftWrites: { max: 60, windowMs: tenMinutes },
  videoGenerations: { max: 10, windowMs: tenMinutes },
  voiceGenerations: { max: 30, windowMs: tenMinutes },
  brandWrites: { max: 30, windowMs: tenMinutes },
  calendarWrites: { max: 60, windowMs: tenMinutes },
  autopilotWrites: { max: 30, windowMs: tenMinutes },
  storyWrites: { max: 60, windowMs: tenMinutes },
  videoEdits: { max: 10, windowMs: tenMinutes },
  checkouts: { max: 20, windowMs: tenMinutes },
  publications: { max: 10, windowMs: tenMinutes },
  storyUploads: { max: 60, windowMs: tenMinutes },
} as const;

export const RATE_LIMITED_MESSAGE = "You are saving too quickly. Wait a few minutes and try again.";

/** Counts one use in a fixed window; false once the workspace is over the limit. Atomic across instances. */
export async function consumeRateLimit(name: keyof typeof RATE_LIMITS, workspaceId: string, now = Date.now()): Promise<boolean> {
  const { max, windowMs } = RATE_LIMITS[name];
  try {
    const [row] = await getDb()
      .insert(rateLimitCounters)
      .values({ key: `${name}:${workspaceId}`, windowStart: new Date(now - (now % windowMs)) })
      .onConflictDoUpdate({ target: [rateLimitCounters.key, rateLimitCounters.windowStart], set: { count: sql`${rateLimitCounters.count} + 1` } })
      .returning({ count: rateLimitCounters.count });
    return row.count <= max;
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    logger.warn("rate_limit_table_missing");
    return true;
  }
}

export async function pruneRateLimits(now = Date.now()) {
  await getDb().delete(rateLimitCounters).where(lt(rateLimitCounters.windowStart, new Date(now - 24 * 60 * 60_000)));
}
