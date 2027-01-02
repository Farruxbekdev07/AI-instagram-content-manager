import "server-only";
import { and, eq } from "drizzle-orm";
import { DEFAULT_TIME_ZONE } from "@/features/calendar/time";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { autopilotItems, autopilotSettings, brands, calendarEntries, publicationEvents, publishingSettings, type CalendarEntry, type Publication } from "../db/schema";
import type { PublishAuthorization, PublishRequest } from "./policy";

export type PublishingSettings = { /** False before the migration. */ ready: boolean; timeZone: string; mode: "manual" | "approval" };

export async function getPublishingSettings(workspaceId: string): Promise<PublishingSettings> {
  try {
    const [row] = await getDb().select().from(publishingSettings).where(eq(publishingSettings.workspaceId, workspaceId)).limit(1);
    return { ready: true, timeZone: row?.timeZone ?? DEFAULT_TIME_ZONE, mode: row?.mode ?? "manual" };
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    return { ready: false, timeZone: DEFAULT_TIME_ZONE, mode: "manual" };
  }
}

export async function savePublishingSettings(workspaceId: string, change: { timeZone: string } | { mode: "manual" | "approval" }): Promise<void> {
  await getDb().insert(publishingSettings).values({ workspaceId, ...change }).onConflictDoUpdate({ target: publishingSettings.workspaceId, set: { ...change, updatedAt: new Date() } });
}

export type Permission = Pick<PublishRequest, "mode" | "trigger" | "authorization">;
export type Approval = Pick<CalendarEntry, "workspaceId" | "brandId" | "approvedBy" | "approvedAccountId" | "approvedFingerprint">;

export async function isBrandArchived(workspaceId: string, brandId: string | null): Promise<boolean> {
  if (!brandId) return false;
  const [brand] = await getDb().select({ archivedAt: brands.archivedAt }).from(brands).where(and(eq(brands.workspaceId, workspaceId), eq(brands.id, brandId))).limit(1);
  return !brand || Boolean(brand.archivedAt);
}

/** What the owner allowed for an entry of the calendar, as it stands now. */
export async function approvalPermission(entry: Approval | undefined, workspaceId: string): Promise<Permission> {
  const { mode } = await getPublishingSettings(workspaceId);
  const authorization: PublishAuthorization | null = entry?.approvedBy && entry.approvedAccountId && entry.approvedFingerprint
    ? { kind: "approval", userId: entry.approvedBy, accountId: entry.approvedAccountId, fingerprint: entry.approvedFingerprint, revoked: await isBrandArchived(workspaceId, entry.brandId) }
    : null;
  return { mode, trigger: "scheduled", authorization };
}

/**
 * A video AutoPilot placed in the calendar rests on the owner's rule, not on a review.
 * Null for every other entry, also for one the customer has changed since.
 */
async function rulePermission(entry: Pick<CalendarEntry, "id" | "workspaceId">): Promise<Permission | null> {
  try {
    const [rule] = await getDb().select({ enabled: autopilotSettings.enabled, userId: autopilotSettings.enabledBy, accountId: autopilotSettings.accountId, brandId: autopilotItems.brandId })
      .from(autopilotItems).innerJoin(autopilotSettings, eq(autopilotSettings.workspaceId, autopilotItems.workspaceId))
      .where(and(eq(autopilotItems.workspaceId, entry.workspaceId), eq(autopilotItems.calendarEntryId, entry.id))).limit(1);
    if (!rule) return null;
    const { enabled, userId, accountId } = rule;
    return {
      mode: enabled ? "automatic" : "manual", trigger: "scheduled",
      authorization: userId && accountId ? { kind: "rule", userId, accountId, enabled: enabled && !(await isBrandArchived(entry.workspaceId, rule.brandId)) } : null,
    };
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

export const entryPermission = async (entry: CalendarEntry): Promise<Permission> => (await rulePermission(entry)) ?? approvalPermission(entry, entry.workspaceId);

/** The first event of a publication that came from the calendar. */
export const SCHEDULED_EVENT = "scheduled";

/** A scheduled publication rests on its calendar entry; without the entry there is no permission. */
export async function publicationPermission(row: Publication): Promise<Permission> {
  const [scheduled] = await getDb().select({ id: publicationEvents.id }).from(publicationEvents)
    .where(and(eq(publicationEvents.publicationId, row.id), eq(publicationEvents.event, "authorized"), eq(publicationEvents.detail, SCHEDULED_EVENT))).limit(1);
  if (scheduled) {
    const [entry] = await getDb().select().from(calendarEntries).where(and(eq(calendarEntries.workspaceId, row.workspaceId), eq(calendarEntries.publicationId, row.id))).limit(1);
    return entry ? entryPermission(entry) : approvalPermission(undefined, row.workspaceId);
  }
  return {
    mode: "manual", trigger: "publish_now",
    authorization: row.authorizedBy ? { kind: "publish_now", userId: row.authorizedBy, accountId: row.accountId, fingerprint: row.fingerprint } : null,
  };
}
