import "server-only";
import { and, asc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { calendarEntries, publicationEvents, publications, type CalendarEntry } from "../db/schema";
import { publicationQueue, type PublicationQueue } from "../jobs/queue";
import { logger } from "../logger";
import { checkPublishing, dispatchPublication, giveUpExpired, postedBefore } from "./service";
import { approvalPermission, isBrandArchived, SCHEDULED_EVENT } from "./settings";

/** Later than this the moment has passed, for example after an outage, and the owner decides again. */
export const LATEST_START_MS = 2 * 60 * 60_000;

const waiting = and(isNotNull(calendarEntries.approvedBy), isNull(calendarEntries.publicationId), isNull(calendarEntries.problem), isNull(calendarEntries.doneAt));

async function refuse(entry: CalendarEntry, problem: string): Promise<"refused"> {
  // Only what was read: an entry saved again meanwhile has a new time or approval.
  const [refused] = await getDb().update(calendarEntries).set({ problem }).where(and(eq(calendarEntries.id, entry.id), waiting, eq(calendarEntries.scheduledAt, entry.scheduledAt), sql`${calendarEntries.approvedFingerprint} is not distinct from ${entry.approvedFingerprint}`)).returning({ id: calendarEntries.id });
  if (refused) logger.warn("calendar_entry_refused", { entryId: entry.id, problem });
  return "refused";
}

async function start(entry: CalendarEntry, now: Date, queue: PublicationQueue): Promise<"started" | "refused" | "waiting"> {
  const { workspaceId, approvedAccountId: accountId, approvedFingerprint: fingerprint, approvedBy } = entry;
  if (now.getTime() - entry.scheduledAt.getTime() > LATEST_START_MS) return refuse(entry, "missed");
  if (await isBrandArchived(workspaceId, entry.brandId)) return refuse(entry, "brand_archived");
  if (!accountId || !fingerprint) return refuse(entry, "account_not_active");
  await giveUpExpired(workspaceId);
  const allowed = await checkPublishing({ workspaceId, accountId, videoAssetId: entry.videoAssetId, aiLabel: entry.aiLabel }, await approvalPermission(entry, workspaceId));
  if ("refused" in allowed) return refuse(entry, allowed.refused);
  if (!entry.repeat && (await postedBefore(workspaceId, accountId, fingerprint))) return refuse(entry, "already_posted");

  const row = await getDb().transaction(async (tx) => {
    const [current] = await tx.select().from(calendarEntries).where(and(eq(calendarEntries.id, entry.id), waiting)).for("update");
    // Edited since it was read: the next round looks at it again.
    if (!current || current.updatedAt.getTime() !== entry.updatedAt.getTime()) return null;
    // One unfinished publication per account; the others wait for the next round.
    const [created] = await tx.insert(publications).values({ workspaceId, accountId, videoAssetId: entry.videoAssetId, caption: allowed.content.caption, aiLabel: entry.aiLabel, fingerprint, authorizedBy: approvedBy }).onConflictDoNothing().returning();
    if (!created) return null;
    await tx.insert(publicationEvents).values({ publicationId: created.id, event: "authorized", userId: approvedBy, detail: SCHEDULED_EVENT });
    await tx.update(calendarEntries).set({ publicationId: created.id }).where(eq(calendarEntries.id, entry.id));
    return created;
  });
  if (!row) return "waiting";
  // If this fails the next round sends it again.
  await dispatchPublication(row, queue);
  return "started";
}

/** Starts every approved entry whose time has come. Safe to repeat and to run twice at once. */
export async function publishDueEntries({ now = new Date(), limit = 100 }: { now?: Date; limit?: number } = {}, queue: PublicationQueue = publicationQueue) {
  const summary = { started: 0, refused: 0, waiting: 0, failed: 0 };
  let due: CalendarEntry[];
  let unsent: { id: string; workspaceId: string }[];
  try {
    unsent = await getDb().select({ id: publications.id, workspaceId: publications.workspaceId }).from(calendarEntries).innerJoin(publications, eq(publications.id, calendarEntries.publicationId))
      .where(and(eq(publications.status, "publishing"), isNull(publications.triggerRunId), isNull(publications.publishRequestedAt))).limit(limit);
    due = await getDb().select().from(calendarEntries).where(and(waiting, lte(calendarEntries.scheduledAt, now))).orderBy(asc(calendarEntries.scheduledAt), calendarEntries.id).limit(limit);
  } catch (error) {
    // Deployed before its migration.
    if (isMissingTable(error)) return summary;
    throw error;
  }
  const attempt = async (id: string, work: () => Promise<keyof typeof summary>) => {
    try {
      summary[await work()] += 1;
    } catch (error) {
      summary.failed += 1;
      logger.error("calendar_entry_start_failed", error, { id });
    }
  };
  for (const row of unsent) await attempt(row.id, async () => { await dispatchPublication(row, queue); return "started"; });
  for (const entry of due) await attempt(entry.id, () => start(entry, now, queue));
  return summary;
}
