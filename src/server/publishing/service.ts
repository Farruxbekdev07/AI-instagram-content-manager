import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { composeCaption, readVideoPost } from "@/features/videos/post-content";
import { findPendingDeletion } from "../account-deletion";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { publicationEvents, publications, socialAccounts, type Publication, type SocialAccount } from "../db/schema";
import { publicationQueue, type PublicationQueue } from "../jobs/queue";
import { logger } from "../logger";
import { consumeRateLimit } from "../rate-limit";
import { findVideoAsset, isCompletedVideo } from "../video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "../video-storage";
import { connectedAccount, expireAccount, readAccountToken, workspaceOwnerIds } from "./connection";
import { checkInstagramContent, INSTAGRAM_SCOPES, instagramConfigured, InstagramError, instagramPublisher } from "./instagram";
import { decidePublish } from "./policy";
import { publicationPermission, type Permission } from "./settings";
import type { PublicationContent, SocialPublisherAdapter } from "./types";

/** After this a publication without a result is given up, so it cannot block the account. */
const DEADLINE_MS = 60 * 60_000;
/** Instagram reads the video itself through this address. */
const MEDIA_URL_SECONDS = 60 * 60;
/** Meta asks for at most one check a minute; the first comes early for short videos. */
const PREPARE_WAITS = [20, 40, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60];
const CONFIRM_WAITS = [15, 45, 60, 60, 60];

type Asset = { id: string; storageKey: string; sizeBytes: number; contentType: string; metadata: unknown };
export class PublishRequestError extends Error {}

export const publishingReady = (queue: Pick<PublicationQueue, "isConfigured"> = publicationQueue) => instagramConfigured() && queue.isConfigured();

export function publicationContent(asset: Asset, aiLabel: boolean): PublicationContent {
  return { format: "reel", caption: composeCaption(readVideoPost(asset.metadata)), aiLabel, media: { storageKey: asset.storageKey, contentType: asset.contentType, sizeBytes: asset.sizeBytes } };
}

/** Identifies the exact video and text. Permission given for one fingerprint covers no other. */
export function contentFingerprint(asset: Asset): string {
  return createHash("sha256").update(JSON.stringify([asset.id, asset.storageKey, asset.sizeBytes, composeCaption(readVideoPost(asset.metadata))])).digest("hex");
}

/** Videos made here by a model, and trimmed copies of them. What people upload is theirs to declare. */
export function madeWithAi(asset: Pick<Asset, "metadata">): boolean {
  const metadata = (asset.metadata ?? {}) as { source?: unknown; madeWithAi?: unknown };
  return metadata.source === "generation" || metadata.source === "reel" || metadata.madeWithAi === true;
}

const owned = (workspaceId: string, id: string) => and(eq(publications.id, id), eq(publications.workspaceId, workspaceId));

type Ending = { status: "published" | "failed" | "outcome_unknown" | "canceled"; errorCategory?: string; postId?: string; permalink?: string | null };

async function finish(row: Publication, ending: Ending, { userId, unsentOnly = false }: { userId?: string; unsentOnly?: boolean } = {}): Promise<Publication | undefined> {
  const done = await getDb().transaction(async (tx) => {
    const [updated] = await tx.update(publications).set({ ...ending, finishedAt: new Date() })
      .where(and(owned(row.workspaceId, row.id), eq(publications.status, "publishing"), unsentOnly ? isNull(publications.publishRequestedAt) : undefined)).returning();
    if (updated) await tx.insert(publicationEvents).values({ publicationId: row.id, event: ending.status, userId, detail: ending.errorCategory });
    return updated;
  });
  if (done) logger.info("publication_finished", { publicationId: row.id, status: ending.status, ...(ending.errorCategory ? { errorCategory: ending.errorCategory } : {}) });
  return done;
}

/** Without a result after the one publish request, nobody knows whether it is public. */
const giveUp = (row: Publication, errorCategory: string) => (row.publishRequestedAt
  ? finish(row, { status: "outcome_unknown", errorCategory })
  // Skipped if the request went out since the row was read.
  : finish(row, { status: "failed", errorCategory }, { unsentOnly: true }));

export async function giveUpExpired(workspaceId: string) {
  const expired = await getDb().select().from(publications)
    .where(and(eq(publications.workspaceId, workspaceId), eq(publications.status, "publishing"), lt(publications.createdAt, new Date(Date.now() - DEADLINE_MS))));
  for (const row of expired) await giveUp(row, "timed_out");
}

/** Whether this exact video and caption is, or may be, on the account already. */
export async function postedBefore(workspaceId: string, accountId: string, fingerprint: string): Promise<boolean> {
  const rows = await getDb().select({ id: publications.id }).from(publications)
    .where(and(eq(publications.workspaceId, workspaceId), eq(publications.accountId, accountId), eq(publications.fingerprint, fingerprint), inArray(publications.status, ["published", "outcome_unknown"]))).limit(1);
  return rows.length > 0;
}

/** Repeating this starts no second run. */
export async function dispatchPublication(row: Pick<Publication, "id" | "workspaceId">, queue: PublicationQueue) {
  const triggerRunId = await queue.dispatch(row);
  await getDb().update(publications).set({ triggerRunId }).where(owned(row.workspaceId, row.id));
  logger.info("publication_dispatched", { publicationId: row.id, triggerRunId });
}

export type PublishInput = { workspaceId: string; userId: string; assetId: string; accountId: string; fingerprint: string; aiLabel: boolean; repeat: boolean };

/**
 * Records the user's permission and starts publishing. `accountId` and
 * `fingerprint` are what the page showed, so nothing else can be published.
 */
export async function startPublication({ workspaceId, userId, assetId, accountId, fingerprint, aiLabel, repeat }: PublishInput, queue: PublicationQueue = publicationQueue): Promise<string> {
  if (!publishingReady(queue)) throw new PublishRequestError("Publishing is not set up on this server yet.");
  const [asset] = await findVideoAsset(workspaceId, assetId);
  if (!asset || !isCompletedVideo(asset)) throw new PublishRequestError("Video not found.");
  const [account] = await getDb().select().from(socialAccounts).where(and(eq(socialAccounts.id, accountId), eq(socialAccounts.workspaceId, workspaceId))).limit(1);
  if (!account) throw new PublishRequestError("Connect an Instagram account first.");
  const decision = decidePublish({
    workspaceId, ownerIds: await workspaceOwnerIds(workspaceId), mode: "manual", trigger: "publish_now", account: connectedAccount(account), requiredScopes: INSTAGRAM_SCOPES,
    fingerprint: contentFingerprint(asset), authorization: { kind: "publish_now", userId, accountId, fingerprint },
  });
  if (!decision.allowed) throw new PublishRequestError(failureMessage(decision.reason));
  const content = publicationContent(asset, aiLabel);
  const [problem] = checkInstagramContent(content);
  if (problem) throw new PublishRequestError(problem);

  await giveUpExpired(workspaceId);
  const earlier = await postedBefore(workspaceId, accountId, fingerprint);
  if (earlier && !repeat) throw new PublishRequestError("This video with this caption may already be on Instagram. Check there, then confirm that you want to post it again.");
  if (!(await consumeRateLimit("publications", workspaceId))) throw new PublishRequestError("Too many attempts. Wait a few minutes and try again.");

  const row = await getDb().transaction(async (tx) => {
    // The unique index allows one unfinished publication per account.
    const [created] = await tx.insert(publications).values({ workspaceId, accountId, videoAssetId: assetId, caption: content.caption, aiLabel, fingerprint, authorizedBy: userId }).onConflictDoNothing().returning();
    if (created) await tx.insert(publicationEvents).values({ publicationId: created.id, event: "authorized", userId, detail: earlier ? "publish_now_again" : "publish_now" });
    return created;
  });
  if (!row) throw new PublishRequestError("Another video is being published. Wait for it to finish.");
  try {
    await dispatchPublication(row, queue);
  } catch (error) {
    logger.error("publication_dispatch_failed", error, { publicationId: row.id });
    // Should the run exist after all, it finds the publication finished and does nothing.
    await finish(row, { status: "failed", errorCategory: "not_sent" });
    throw new PublishRequestError("Publishing could not be started. Nothing was posted. Try again in a few minutes.");
  }
  return row.id;
}

/** Possible only until the publish request is sent. */
export async function cancelPublication(workspaceId: string, userId: string, id: string, queue: PublicationQueue = publicationQueue): Promise<boolean> {
  const [row] = await getDb().select().from(publications).where(owned(workspaceId, id)).limit(1);
  const canceled = row && (await finish(row, { status: "canceled" }, { userId, unsentOnly: true }));
  if (canceled?.triggerRunId) await queue.cancel(canceled.triggerRunId).catch((error) => logger.error("publication_run_cancel_failed", error, { publicationId: id }));
  return Boolean(canceled);
}

function failureMessage(category: string | null): string {
  switch (category) {
    case "account_not_active":
    case "reconnect": return "The Instagram connection no longer works. Connect the account again.";
    case "missing_permission": return "Instagram did not grant permission to post. Connect the account again and allow it.";
    case "not_authorized_by_owner": return "Only the workspace owner can publish.";
    case "wrong_account": return "The connected Instagram account changed. Check it and publish again.";
    case "automation_off": return "Automatic posting was turned off before this video was posted.";
    case "no_authorization": return "The permission to post this video was withdrawn.";
    case "content_changed": return "The video or caption changed. Check it and publish again.";
    case "video_missing": return "The video was deleted before it was posted.";
    case "quota_reached": return "This Instagram account reached its posting limit for 24 hours. Try again later.";
    case "media_unreachable": return "Instagram could not download the video. Try again.";
    case "unsupported_video": return "Instagram does not accept this video's format.";
    case "account_restricted": return "Instagram has restricted this account. Open the Instagram app to see why.";
    case "restricted_by_instagram": return "Instagram refused this post to protect its community. Try again later.";
    case "caption_rejected": return "Instagram did not accept the caption. Shorten it or use fewer mentions.";
    case "processing_timeout":
    case "timed_out": return "Instagram took too long to process the video. Nothing was posted. Try again.";
    case "platform_unavailable": return "Instagram is not answering. Nothing was posted. Try again later.";
    default: return "The video could not be posted. Try again.";
  }
}

export type PublicationView = { id: string; status: Publication["status"]; message: string | null; permalink: string | null; cancelable: boolean; createdAt: string };

export async function listPublications(workspaceId: string, assetId: string, limit = 5): Promise<PublicationView[]> {
  try {
    await giveUpExpired(workspaceId);
    const rows = await getDb().select().from(publications).where(and(eq(publications.workspaceId, workspaceId), eq(publications.videoAssetId, assetId))).orderBy(desc(publications.createdAt)).limit(limit);
    return rows.map((row) => ({
      id: row.id, status: row.status, permalink: row.permalink, createdAt: row.createdAt.toISOString(),
      cancelable: row.status === "publishing" && !row.publishRequestedAt,
      message: row.status === "failed" ? failureMessage(row.errorCategory)
        : row.status === "outcome_unknown" ? "Instagram did not confirm the result, so the video may already be public. Check your profile before posting again." : null,
    }));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

type Ready = { account: SocialAccount; publisher: SocialPublisherAdapter; content: PublicationContent };
type CreatePublisher = (account: { platformAccountId: string; token: string }) => SocialPublisherAdapter;

type Subject = Pick<Publication, "workspaceId" | "accountId" | "videoAssetId" | "aiLabel">;

/** Whether this video may become public now, with current data. */
export async function checkPublishing(row: Subject, permission: Permission): Promise<Omit<Ready, "publisher"> | { refused: string }> {
  const [account] = await getDb().select().from(socialAccounts).where(and(eq(socialAccounts.id, row.accountId), eq(socialAccounts.workspaceId, row.workspaceId))).limit(1);
  const [asset] = row.videoAssetId ? await findVideoAsset(row.workspaceId, row.videoAssetId) : [];
  if (!account) return { refused: "account_not_active" };
  if (!asset || !isCompletedVideo(asset)) return { refused: "video_missing" };
  const ownerIds = await workspaceOwnerIds(row.workspaceId);
  for (const ownerId of ownerIds) if (await findPendingDeletion(ownerId)) return { refused: "account_deletion" };
  const decision = decidePublish({
    workspaceId: row.workspaceId, ownerIds, account: connectedAccount(account), requiredScopes: INSTAGRAM_SCOPES, fingerprint: contentFingerprint(asset), ...permission,
  });
  if (!decision.allowed) return { refused: decision.reason };
  return { account, content: publicationContent(asset, row.aiLabel) };
}

/** Asked before preparing and again right before publishing. */
async function gate(row: Publication, createPublisher: CreatePublisher): Promise<Ready | { refused: string }> {
  const allowed = await checkPublishing(row, await publicationPermission(row));
  if ("refused" in allowed) return allowed;
  const { account } = allowed;
  return { ...allowed, publisher: createPublisher({ platformAccountId: account.platformAccountId, token: readAccountToken(account)! }) };
}

async function publishedEnding(publisher: SocialPublisherAdapter, postId?: string): Promise<Ending> {
  // The link is a convenience: failing to read it must not hide that the post is public.
  const permalink = postId ? await publisher.permalink(postId).catch(() => null) : null;
  return { status: "published", postId, permalink };
}

/** The publish request had no clear answer, so Instagram is asked what became of it. It is never sent again. */
async function confirmOutcome(row: Publication, sleep: (seconds: number) => Promise<void>, createPublisher: CreatePublisher): Promise<void> {
  const [account] = await getDb().select().from(socialAccounts).where(eq(socialAccounts.id, row.accountId)).limit(1);
  const token = account && readAccountToken(account);
  if (token && row.containerId) {
    const publisher = createPublisher({ platformAccountId: account.platformAccountId, token });
    for (const seconds of CONFIRM_WAITS) {
      await sleep(seconds);
      try {
        const current = await publisher.checkPrepared(row.containerId);
        if (current.state === "published") return void (await finish(row, await publishedEnding(publisher)));
        if (current.state === "failed") return void (await finish(row, { status: "failed", errorCategory: current.reason }));
      } catch (error) {
        logger.warn("publication_confirm_failed", { publicationId: row.id, errorCategory: error instanceof InstagramError ? error.category : "unknown" });
      }
    }
  }
  await finish(row, { status: "outcome_unknown", errorCategory: "unconfirmed" });
}

/**
 * One run in the worker. Everything before the publish request may be repeated;
 * that request is claimed in the database first and is sent once. Throws only
 * what another attempt may fix.
 */
export async function runPublication(id: string, workspaceId: string, { sleep, createPublisher = instagramPublisher }: { sleep: (seconds: number) => Promise<void>; createPublisher?: CreatePublisher }): Promise<"finished" | "gone"> {
  const current = async () => (await getDb().select().from(publications).where(and(owned(workspaceId, id), eq(publications.status, "publishing"))).limit(1))[0];
  const row = await current();
  if (!row) return "gone";
  const fail = async (errorCategory: string) => { await finish(row, { status: "failed", errorCategory }); return "finished" as const; };
  // An earlier attempt stopped after sending the request.
  if (row.publishRequestedAt) {
    await confirmOutcome(row, sleep, createPublisher);
    return "finished";
  }

  let account: SocialAccount | undefined;
  let requested: Publication | undefined;
  try {
    const allowed = await gate(row, createPublisher);
    if ("refused" in allowed) return await fail(allowed.refused);
    account = allowed.account;
    const { publisher, content } = allowed;

    let containerId = row.containerId;
    if (!containerId) {
      if ((await publisher.remainingQuota()) < 1) return await fail("quota_reached");
      const mediaUrl = createPresignedObjectUrl(getObjectStorageConfig(), { key: content.media.storageKey, method: "GET", expiresSeconds: MEDIA_URL_SECONDS });
      ({ containerId } = await publisher.prepare(content, mediaUrl));
      await getDb().update(publications).set({ containerId }).where(owned(workspaceId, id));
      await getDb().insert(publicationEvents).values({ publicationId: id, event: "prepared" });
    }
    let ready = false;
    for (const seconds of PREPARE_WAITS) {
      await sleep(seconds);
      if (!(await current())) return "gone";
      const prepared = await publisher.checkPrepared(containerId);
      if (prepared.state === "failed") return await fail(prepared.reason);
      if (prepared.state === "expired") return await fail("container_expired");
      if (prepared.state === "ready") { ready = true; break; }
    }
    if (!ready) return await fail("processing_timeout");

    const still = await gate(row, createPublisher);
    if ("refused" in still) return await fail(still.refused);
    account = still.account;
    requested = await getDb().transaction(async (tx) => {
      const [claimed] = await tx.update(publications).set({ publishRequestedAt: new Date() })
        .where(and(owned(workspaceId, id), eq(publications.status, "publishing"), isNull(publications.publishRequestedAt))).returning();
      if (claimed) await tx.insert(publicationEvents).values({ publicationId: id, event: "publish_requested" });
      return claimed;
    });
    if (!requested) return "gone";
    const { postId } = await still.publisher.publish(containerId);
    await finish(requested, await publishedEnding(still.publisher, postId));
    return "finished";
  } catch (error) {
    if (error instanceof InstagramError && error.kind !== "unclear") {
      if (error.kind === "auth" && account) await expireAccount(account);
      return fail(error.category);
    }
    if (requested) {
      logger.error("publication_answer_unclear", error, { publicationId: id });
      await confirmOutcome(requested, sleep, createPublisher);
      return "finished";
    }
    logger.error("publication_attempt_failed", error, { publicationId: id });
    throw error;
  }
}

/** For a run that will not come back. */
export async function abandonPublication(id: string, workspaceId: string): Promise<void> {
  const [row] = await getDb().select().from(publications).where(owned(workspaceId, id)).limit(1);
  if (row) await giveUp(row, "platform_unavailable");
}
