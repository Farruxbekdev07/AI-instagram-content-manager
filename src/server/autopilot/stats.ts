import "server-only";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import type { PostResult } from "../ai/content-generator";
import { getDb } from "../db/client";
import { instagramPosts, publications, socialAccounts, videoAssets, type InstagramPost } from "../db/schema";
import { logger } from "../logger";
import { expireAccount, readAccountToken } from "../publishing/connection";
import { InstagramError, INSIGHTS_SCOPE, listOwnMedia, readMediaInsights } from "../publishing/instagram";
import { videoTitle } from "@/features/videos/post-content";

const POSTS = 30;
/** Instagram's numbers can be two days late, so a younger post would look weak. */
const SETTLED_MS = 48 * 60 * 60_000;
const firstLine = (caption: string) => caption.trim().split("\n")[0].slice(0, 140).replace(/[\uD800-\uDBFF]$/, "");

/** Reads the numbers of the account's latest posts. Nothing on Instagram is changed. */
export async function refreshPosts(workspaceId: string, accountId: string): Promise<number> {
  const [account] = await getDb().select().from(socialAccounts).where(and(eq(socialAccounts.workspaceId, workspaceId), eq(socialAccounts.id, accountId), eq(socialAccounts.status, "active"))).limit(1);
  const token = account && readAccountToken(account);
  if (!token) return 0;
  try {
    const media = await listOwnMedia({ platformAccountId: account.platformAccountId, token }, POSTS);
    if (!media.length) return 0;
    // Our own record of what a post was, should Instagram not return its caption.
    const ours = await getDb().select({ postId: publications.postId, caption: publications.caption, metadata: videoAssets.metadata }).from(publications)
      .leftJoin(videoAssets, eq(videoAssets.id, publications.videoAssetId))
      .where(and(eq(publications.workspaceId, workspaceId), inArray(publications.postId, media.map(({ mediaId }) => mediaId))));
    const known = new Map(ours.map(({ postId, caption, metadata }) => [postId, videoTitle({ originalFileName: "", metadata }) || firstLine(caption)]));
    let insights = account.scopes.includes(INSIGHTS_SCOPE);
    for (const { mediaId, caption, ...post } of media) {
      const numbers = insights ? await readMediaInsights(token, mediaId).catch((error: unknown) => {
        if (!(error instanceof InstagramError) || error.kind === "auth") throw error;
        // Withdrawn by the customer: the others would be refused as well.
        if (error.category === "missing_permission") insights = false;
        return null;
      }) : null;
      const values = { ...post, title: known.get(mediaId) || firstLine(caption), ...numbers, fetchedAt: new Date() };
      await getDb().insert(instagramPosts).values({ accountId, mediaId, workspaceId, ...values }).onConflictDoUpdate({ target: [instagramPosts.accountId, instagramPosts.mediaId], set: values });
    }
    return media.length;
  } catch (error) {
    if (error instanceof InstagramError && error.kind === "auth") await expireAccount(account);
    throw error;
  }
}

export const listPosts = (workspaceId: string, accountId: string, limit = POSTS) =>
  getDb().select().from(instagramPosts).where(and(eq(instagramPosts.workspaceId, workspaceId), eq(instagramPosts.accountId, accountId))).orderBy(desc(instagramPosts.postedAt)).limit(limit);

/**
 * Best first. All posts are compared by the same number: views if every one has
 * them, otherwise likes and comments. Posts without any are left out.
 */
export function rankPosts<T extends Pick<InstagramPost, "views" | "likes" | "comments">>(posts: T[]): { by: "views" | "reactions"; ranked: T[] } {
  const by = posts.length > 0 && posts.every(({ views }) => views !== null) ? "views" : "reactions";
  const score = (post: T) => (by === "views" ? post.views : post.likes === null && post.comments === null ? null : (post.likes ?? 0) + (post.comments ?? 0));
  return { by, ranked: posts.filter((post) => score(post) !== null).sort((a, b) => score(b)! - score(a)!) };
}

const result = ({ title, views, reach, likes, comments, saved, shares }: InstagramPost): PostResult =>
  ({ title, ...Object.fromEntries(Object.entries({ views, reach, likes, comments, saved, shares }).filter(([, value]) => value !== null)) });

/** What worked on this account and what did not. Empty until there is enough to compare. */
export async function postLessons(workspaceId: string, accountId: string, now = new Date()): Promise<{ strongPosts: PostResult[]; weakPosts: PostResult[] }> {
  const settled = await getDb().select().from(instagramPosts)
    .where(and(eq(instagramPosts.workspaceId, workspaceId), eq(instagramPosts.accountId, accountId), lt(instagramPosts.postedAt, new Date(now.getTime() - SETTLED_MS))))
    .orderBy(desc(instagramPosts.postedAt)).limit(POSTS);
  const { ranked } = rankPosts(settled.filter(({ title }) => title));
  if (ranked.length < 4) return { strongPosts: [], weakPosts: [] };
  const group = Math.min(5, Math.floor(ranked.length / 2));
  return { strongPosts: ranked.slice(0, group).map(result), weakPosts: ranked.slice(-group).map(result) };
}

/** Statistics are a help, never a reason to stop. */
export async function refreshPostsQuietly(workspaceId: string, accountId: string): Promise<void> {
  try {
    await refreshPosts(workspaceId, accountId);
  } catch (error) {
    logger.warn("instagram_stats_failed", { workspaceId, errorCategory: error instanceof InstagramError ? error.category : "unknown" });
  }
}
