import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { and, count, eq, inArray, lte, ne } from "drizzle-orm";
import { getDb } from "./db/client";
import { isMissingTable } from "./db/errors";
import { accountDeletions, users, videoAssets, workspaceMembers, workspaces } from "./db/schema";
import { logger } from "./logger";
import { cleanupExpiredVideoUploads } from "./video-cleanup";
import { cleanupStoryMedia, countStoryMedia } from "./story-media";
import { removeWorkspaceInputImages } from "./video-inputs";
import { markAllVideoAssetsForDeletion } from "./video-repository";

const openStatuses: Array<"scheduled" | "purging"> = ["scheduled", "purging"];

/** Removes the sign-in identity. An identity that is already gone counts as removed. */
async function deleteIdentity(authSubject: string) {
  const client = await clerkClient();
  try {
    await client.users.deleteUser(authSubject);
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
}

/** Workspaces in which this user is the only owner. */
async function soleOwnedWorkspaces(userId: string) {
  const owned = await getDb().select({ id: workspaceMembers.workspaceId }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, "owner")));
  const sole: string[] = [];
  for (const { id } of owned) {
    const [others] = await getDb().select({ total: count() }).from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, id), eq(workspaceMembers.role, "owner"), ne(workspaceMembers.userId, userId)));
    if (!others.total) sole.push(id);
  }
  return sole;
}

const videoCount = async (workspaceId: string) =>
  (await getDb().select({ total: count() }).from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId)))[0].total;

/**
 * Order matters: media first (rows are the only record of the objects), then the
 * identity, then the database. Every step is safe to repeat.
 */
async function purgeAccount(deletionId: string, userId: string): Promise<boolean> {
  const [user] = await getDb().select({ authSubject: users.authSubject }).from(users).where(eq(users.id, userId)).limit(1);
  const sole = user ? await soleOwnedWorkspaces(userId) : [];
  for (const workspaceId of sole) {
    await removeWorkspaceInputImages(workspaceId).catch((error: unknown) => { if (!isMissingTable(error)) throw error; });
    const tolerant = (error: unknown) => { if (!isMissingTable(error)) throw error; return 0; };
    if (await countStoryMedia(workspaceId).catch(tolerant)) {
      await cleanupStoryMedia({ workspaceId, everything: true });
      if (await countStoryMedia(workspaceId)) return false; // the next run continues
    }
    if (!(await videoCount(workspaceId))) continue;
    await markAllVideoAssetsForDeletion(workspaceId);
    await cleanupExpiredVideoUploads({ workspaceId });
    if (await videoCount(workspaceId)) return false; // the next run continues
  }
  if (user) await deleteIdentity(user.authSubject);
  await getDb().transaction(async (tx) => {
    // Cascades remove the profile, ideas, drafts, revisions, runs and memberships.
    if (sole.length) await tx.delete(workspaces).where(inArray(workspaces.id, sole));
    await tx.delete(users).where(eq(users.id, userId));
    await tx.update(accountDeletions).set({ status: "purged", purgedAt: new Date() }).where(eq(accountDeletions.id, deletionId));
  });
  logger.info("account_purged", { userId });
  return true;
}

/** Purges accounts whose recovery period has ended. */
export async function purgeDueAccounts({ now = new Date(), batchSize = 10 }: { now?: Date; batchSize?: number } = {}) {
  const summary = { due: 0, purged: 0, pending: 0, failed: 0 };
  const due = and(inArray(accountDeletions.status, openStatuses), lte(accountDeletions.purgeAfter, now));
  let rows: Array<{ id: string }>;
  try {
    rows = await getDb().select({ id: accountDeletions.id }).from(accountDeletions).where(due).orderBy(accountDeletions.updatedAt).limit(batchSize);
  } catch (error) {
    if (isMissingTable(error)) return summary;
    throw error;
  }
  for (const { id } of rows) {
    // Claiming ends the chance to restore; restoring requires the date to be in the future.
    const [claimed] = await getDb().update(accountDeletions).set({ status: "purging" }).where(and(eq(accountDeletions.id, id), due))
      .returning({ userId: accountDeletions.userId });
    if (!claimed) continue;
    summary.due += 1;
    try {
      if (await purgeAccount(id, claimed.userId)) summary.purged += 1;
      else summary.pending += 1;
    } catch (error) {
      summary.failed += 1;
      logger.error("account_purge_failed", error, { userId: claimed.userId });
    }
  }
  return summary;
}
