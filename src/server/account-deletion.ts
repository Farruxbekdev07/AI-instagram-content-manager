import "server-only";
import { and, eq, gt, inArray } from "drizzle-orm";
import { getDb } from "./db/client";
import { isMissingTable } from "./db/errors";
import { accountDeletions } from "./db/schema";
import { logger } from "./logger";

export const RECOVERY_PERIOD_DAYS = 30;
const openStatuses: Array<"scheduled" | "purging"> = ["scheduled", "purging"];

export type PendingDeletion = { purgeAfter: Date; restorable: boolean };

/** The account's scheduled or running deletion, if any. */
export async function findPendingDeletion(userId: string): Promise<PendingDeletion | null> {
  try {
    const [row] = await getDb().select().from(accountDeletions)
      .where(and(eq(accountDeletions.userId, userId), inArray(accountDeletions.status, openStatuses))).limit(1);
    return row ? { purgeAfter: row.purgeAfter, restorable: row.status === "scheduled" && row.purgeAfter > new Date() } : null;
  } catch (error) {
    // No table means nobody has been able to ask for deletion yet.
    if (isMissingTable(error)) return null;
    throw error;
  }
}

/** Schedules deletion after the recovery period. Repeating the request keeps the first date. */
export async function requestAccountDeletion(userId: string, now = Date.now()) {
  const created = await getDb().insert(accountDeletions)
    .values({ userId, requestedAt: new Date(now), purgeAfter: new Date(now + RECOVERY_PERIOD_DAYS * 24 * 60 * 60 * 1000) })
    .onConflictDoNothing()
    .returning({ id: accountDeletions.id });
  if (created.length) logger.info("account_deletion_requested", { userId });
}

/** Restores the account. Not possible once the recovery period has ended. */
export async function cancelAccountDeletion(userId: string): Promise<boolean> {
  const cancelled = await getDb().update(accountDeletions)
    .set({ status: "cancelled", cancelledAt: new Date() })
    .where(and(eq(accountDeletions.userId, userId), eq(accountDeletions.status, "scheduled"), gt(accountDeletions.purgeAfter, new Date())))
    .returning({ id: accountDeletions.id });
  if (cancelled.length) logger.info("account_deletion_cancelled", { userId });
  return cancelled.length > 0;
}
