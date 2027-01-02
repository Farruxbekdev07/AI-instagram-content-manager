import "server-only";
import { and, eq } from "drizzle-orm";
import { DEFAULT_TIME_ZONE } from "@/features/calendar/time";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { brands, calendarEntries, publicationEvents, publishingSettings, type CalendarEntry, type Publication } from "../db/schema";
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

/** The first event of a publication that came from the calendar. */
export const SCHEDULED_EVENT = "scheduled";

/** A scheduled publication rests on its calendar entry; without the entry there is no permission. */
export async function publicationPermission(row: Publication): Promise<Permission> {
  const [scheduled] = await getDb().select({ id: publicationEvents.id }).from(publicationEvents)
    .where(and(eq(publicationEvents.publicationId, row.id), eq(publicationEvents.event, "authorized"), eq(publicationEvents.detail, SCHEDULED_EVENT))).limit(1);
  if (scheduled) {
    const [entry] = await getDb().select().from(calendarEntries).where(and(eq(calendarEntries.workspaceId, row.workspaceId), eq(calendarEntries.publicationId, row.id))).limit(1);
    return approvalPermission(entry, row.workspaceId);
  }
  return {
    mode: "manual", trigger: "publish_now",
    authorization: row.authorizedBy ? { kind: "publish_now", userId: row.authorizedBy, accountId: row.accountId, fingerprint: row.fingerprint } : null,
  };
}
