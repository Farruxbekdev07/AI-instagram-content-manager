import "server-only";
import { and, asc, eq, gte, inArray, isNull, lt, ne, isNotNull } from "drizzle-orm";
import { readVideoPost, composeCaption, videoTitle } from "@/features/videos/post-content";
import { brandOf, requireBrand, type BrandScope } from "./brands";
import { getDb, type Transaction } from "./db/client";
import { isMissingTable } from "./db/errors";
import { autopilotItems, brands, calendarEntries, contentDrafts, publications, videoAssets, type CalendarEntry, type Publication } from "./db/schema";
import { getInstagramConnection } from "./publishing/connection";
import { checkInstagramContent } from "./publishing/instagram";
import { checkPublishing, contentFingerprint, giveUpExpired, madeWithAi, postedBefore, publicationContent, publishingReady } from "./publishing/service";
import { approvalPermission } from "./publishing/settings";
import { findVideoAsset, isCompletedVideo, listVideoAssets } from "./video-repository";

/** The plan of a workspace. Every function takes the workspace of the signed-in user, and an ID from another one finds nothing. */

export type EntryStatus = "planned" | "overdue" | "scheduled" | "posting" | "posted" | "done" | "failed" | "unknown" | "canceled";
export type EntryErrorCode = "notFound" | "locked" | "draftMissing" | "videoMissing" | "past" | "needsVideo" | "notReady" | "changed" | "repeat" | "automationOff" | "ownerOnly" | "reconnect" | "unsupported";
/** The code is a key of the texts shown to the customer. */
export class CalendarError extends Error {
  constructor(readonly code: EntryErrorCode) { super(code); this.name = "CalendarError"; }
}

const PUBLICATION_STATUS: Record<Publication["status"], EntryStatus> = { publishing: "posting", published: "posted", failed: "failed", outcome_unknown: "unknown", canceled: "canceled" };

export function entryStatus(entry: Pick<CalendarEntry, "doneAt" | "problem" | "approvedBy" | "scheduledAt">, publication: Publication["status"] | null, now = new Date()): EntryStatus {
  if (entry.doneAt) return "done";
  if (publication) return PUBLICATION_STATUS[publication];
  if (entry.problem) return "failed";
  if (entry.approvedBy) return "scheduled";
  return entry.scheduledAt < now ? "overdue" : "planned";
}

const own = (workspaceId: string, id: string) => and(eq(calendarEntries.workspaceId, workspaceId), eq(calendarEntries.id, id));

const select = () => getDb().select({
  entry: calendarEntries, brand: brands.name,
  publication: { id: publications.id, status: publications.status, permalink: publications.permalink, errorCategory: publications.errorCategory, publishRequestedAt: publications.publishRequestedAt },
}).from(calendarEntries)
  .leftJoin(brands, and(eq(brands.workspaceId, calendarEntries.workspaceId), eq(brands.id, calendarEntries.brandId)))
  .leftJoin(publications, eq(publications.id, calendarEntries.publicationId));

type Row = Awaited<ReturnType<typeof select>>[number];
const view = ({ entry, brand, publication }: Row) => ({
  ...entry, brand, status: entryStatus(entry, publication?.status ?? null), permalink: publication?.permalink ?? null,
  /** Why it was not posted, as a category. */
  reason: publication ? publication.errorCategory : entry.problem,
  cancelable: publication?.status === "publishing" && !publication.publishRequestedAt,
});
export type EntryView = ReturnType<typeof view>;

/** Undefined lists all brands, null only entries without one. */
export async function listEntries(workspaceId: string, { from, to, scope }: { from: Date; to: Date; scope: BrandScope }): Promise<EntryView[]> {
  await giveUpExpired(workspaceId);
  const rows = await select().where(and(
    eq(calendarEntries.workspaceId, workspaceId), gte(calendarEntries.scheduledAt, from), lt(calendarEntries.scheduledAt, to),
    scope === undefined ? undefined : scope === null ? isNull(calendarEntries.brandId) : eq(calendarEntries.brandId, scope),
  )).orderBy(asc(calendarEntries.scheduledAt), calendarEntries.id).limit(1000);
  return rows.map(view);
}

export async function getEntry(workspaceId: string, id: string): Promise<EntryView | null> {
  const [row] = await select().where(own(workspaceId, id)).limit(1);
  return row ? view(row) : null;
}

/** Which of these entries AutoPilot made and still looks after. */
export async function autopilotEntries(workspaceId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  try {
    const rows = await getDb().select({ id: autopilotItems.calendarEntryId }).from(autopilotItems).where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.calendarEntryId, ids)));
    return new Set(rows.map(({ id }) => id!));
  } catch (error) {
    if (isMissingTable(error)) return new Set();
    throw error;
  }
}

/** A video as the form shows it. Approving covers exactly this text and file. */
export type VideoOption = { id: string; title: string; caption: string; fingerprint: string; madeWithAi: boolean; supported: boolean };

export async function listVideoOptions(workspaceId: string, includeId?: string | null): Promise<VideoOption[]> {
  const videos = (await listVideoAssets(workspaceId)).filter(isCompletedVideo);
  if (includeId && !videos.some(({ id }) => id === includeId)) videos.push(...(await findVideoAsset(workspaceId, includeId)).filter(isCompletedVideo));
  return videos.map((asset) => ({
    id: asset.id, title: videoTitle(asset), caption: composeCaption(readVideoPost(asset.metadata)), fingerprint: contentFingerprint(asset), madeWithAi: madeWithAi(asset),
    supported: checkInstagramContent(publicationContent(asset, false)).length === 0,
  }));
}

export type EntryInput = {
  title: string; note: string; scheduledAt: Date; draftId: string | null; videoAssetId: string | null;
  /** Permission to post the video at that time, for exactly what the form showed. */
  approval: { accountId: string; fingerprint: string; aiLabel: boolean; repeat: boolean } | null;
};

/** An entry being posted cannot change under the worker, and a posted one is history. */
async function lockEntry(tx: Transaction, workspaceId: string, id: string) {
  const [entry] = await tx.select().from(calendarEntries).where(own(workspaceId, id)).for("update");
  if (!entry) throw new CalendarError("notFound");
  // Read after the lock, so a publication started meanwhile is seen.
  const [publication] = entry.publicationId ? await tx.select({ status: publications.status }).from(publications).where(eq(publications.id, entry.publicationId)) : [];
  return { entry, status: entryStatus(entry, publication?.status ?? null) };
}

async function checkApproval(workspaceId: string, userId: string, id: string | null, brandId: string | null, input: EntryInput) {
  const { approval, videoAssetId } = input;
  if (!approval) return;
  if (!publishingReady()) throw new CalendarError("notReady");
  if (!videoAssetId) throw new CalendarError("needsVideo");
  if (input.scheduledAt <= new Date()) throw new CalendarError("past");
  const permission = await approvalPermission({ workspaceId, brandId, approvedBy: userId, approvedAccountId: approval.accountId, approvedFingerprint: approval.fingerprint }, workspaceId);
  const allowed = await checkPublishing({ workspaceId, accountId: approval.accountId, videoAssetId, aiLabel: approval.aiLabel }, permission);
  if ("refused" in allowed) {
    const codes: Record<string, EntryErrorCode> = { content_changed: "changed", video_missing: "videoMissing", automation_off: "automationOff", not_authorized_by_owner: "ownerOnly" };
    throw new CalendarError(codes[allowed.refused] ?? "reconnect");
  }
  if (checkInstagramContent(allowed.content).length) throw new CalendarError("unsupported");
  if (approval.repeat) return;
  const [planned] = await getDb().select({ id: calendarEntries.id }).from(calendarEntries).where(and(
    eq(calendarEntries.workspaceId, workspaceId), eq(calendarEntries.approvedFingerprint, approval.fingerprint), isNotNull(calendarEntries.approvedBy),
    isNull(calendarEntries.publicationId), isNull(calendarEntries.problem), isNull(calendarEntries.doneAt), id ? ne(calendarEntries.id, id) : undefined,
  )).limit(1);
  if (planned || (await postedBefore(workspaceId, approval.accountId, approval.fingerprint))) throw new CalendarError("repeat");
}

/**
 * Saving replaces any earlier approval and result, so a failed or canceled entry
 * can be planned again. A new entry belongs to `brandId`; an existing one keeps its brand.
 */
export async function saveEntry(workspaceId: string, userId: string, id: string | null, brandId: string | null, input: EntryInput): Promise<string> {
  const existing = id ? await getEntry(workspaceId, id) : null;
  if (id && !existing) throw new CalendarError("notFound");
  const brand = existing ? existing.brandId : (await requireBrand(workspaceId, brandId))?.id ?? null;
  // What is linked already may stay, also after the draft went to an archived brand.
  if (input.draftId && input.draftId !== existing?.draftId) {
    const [draft] = await getDb().select({ id: contentDrafts.id }).from(contentDrafts).where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, input.draftId))).limit(1);
    if (!draft || ((await brandOf(workspaceId, "draftId", draft.id))?.id ?? null) !== brand) throw new CalendarError("draftMissing");
  }
  if (input.videoAssetId) {
    const [video] = await getDb().select({ status: videoAssets.status }).from(videoAssets).where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, input.videoAssetId))).limit(1);
    if (!video || !isCompletedVideo(video)) throw new CalendarError("videoMissing");
  }
  await checkApproval(workspaceId, userId, id, brand, input);
  const byAutopilot = id ? (await autopilotEntries(workspaceId, [id])).size > 0 : false;

  const { approval, ...plan } = input;
  const values = {
    ...plan, approvedBy: approval ? userId : null, approvedAccountId: approval?.accountId ?? null, approvedFingerprint: approval?.fingerprint ?? null,
    aiLabel: approval?.aiLabel ?? false, repeat: approval?.repeat ?? false, publicationId: null, problem: null,
  };
  return getDb().transaction(async (tx) => {
    if (!id) return (await tx.insert(calendarEntries).values({ ...values, workspaceId, brandId: brand }).returning({ id: calendarEntries.id }))[0].id;
    const { status } = await lockEntry(tx, workspaceId, id);
    if (["posting", "posted", "done"].includes(status)) throw new CalendarError("locked");
    await tx.update(calendarEntries).set(values).where(own(workspaceId, id));
    // From here on the entry rests on what the customer just allowed, not on AutoPilot's rule.
    if (byAutopilot) await tx.update(autopilotItems).set({ calendarEntryId: null }).where(and(eq(autopilotItems.workspaceId, workspaceId), eq(autopilotItems.calendarEntryId, id)));
    return id;
  });
}

/** Removes the plan only. A post that is public stays on Instagram. */
export async function deleteEntry(workspaceId: string, id: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { status } = await lockEntry(tx, workspaceId, id);
    if (status === "posting") throw new CalendarError("locked");
    await tx.delete(calendarEntries).where(own(workspaceId, id));
  });
}

/** "I posted it myself." This also withdraws the permission to post it automatically. */
export async function setEntryDone(workspaceId: string, id: string, done: boolean): Promise<void> {
  await getDb().transaction(async (tx) => {
    const { status } = await lockEntry(tx, workspaceId, id);
    if (status === "posting" || status === "posted") throw new CalendarError("locked");
    await tx.update(calendarEntries).set({ doneAt: done ? new Date() : null, approvedBy: null, approvedAccountId: null, approvedFingerprint: null }).where(own(workspaceId, id));
  });
}

export const getCalendarAccount = async (workspaceId: string) => {
  const connection = await getInstagramConnection(workspaceId);
  return publishingReady() && connection.account?.status === "active" ? connection.account : null;
};
