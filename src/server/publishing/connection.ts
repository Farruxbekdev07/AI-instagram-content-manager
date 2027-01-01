import "server-only";
import { and, eq, isNotNull, lt, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { socialAccounts, workspaceMembers, type SocialAccount } from "../db/schema";
import { logger } from "../logger";
import { instagramConfigured, InstagramError, refreshToken, type InstagramIdentity } from "./instagram";
import { decryptToken, encryptToken } from "./tokens";
import type { ConnectedAccount } from "./types";

const DAY_MS = 24 * 60 * 60_000;
const ofWorkspace = (workspaceId: string) => and(eq(socialAccounts.workspaceId, workspaceId), eq(socialAccounts.platform, "instagram"));
const tokenOwner = (account: Pick<SocialAccount, "workspaceId" | "platformAccountId">) => `${account.workspaceId}:${account.platformAccountId}`;

export const readAccountToken = (account: SocialAccount) => (account.tokenCiphertext ? decryptToken(account.tokenCiphertext, tokenOwner(account)) : null);

/** What the application may know about an account: never its token. */
export const connectedAccount = (account: SocialAccount): ConnectedAccount => ({
  id: account.id,
  workspaceId: account.workspaceId,
  platform: account.platform,
  status: account.status === "active" && (!account.tokenCiphertext || !account.tokenExpiresAt || account.tokenExpiresAt <= new Date()) ? "expired" : account.status,
  grantedScopes: account.scopes,
});

export type InstagramConnection = {
  /** False while this server has no Meta app, no encryption key or no tables. */
  ready: boolean;
  account: { id: string; username: string; status: "active" | "expired" } | null;
};

export async function getInstagramConnection(workspaceId: string): Promise<InstagramConnection> {
  if (!instagramConfigured()) return { ready: false, account: null };
  try {
    const [row] = await getDb().select().from(socialAccounts).where(and(ofWorkspace(workspaceId), ne(socialAccounts.status, "revoked"))).limit(1);
    return { ready: true, account: row ? { id: row.id, username: row.username, status: connectedAccount(row).status === "active" ? "active" : "expired" } : null };
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    logger.warn("publishing_tables_missing");
    return { ready: false, account: null };
  }
}

/** Who may connect accounts and publish for a workspace. */
export async function workspaceOwnerIds(workspaceId: string): Promise<string[]> {
  const owners = await getDb().select({ userId: workspaceMembers.userId }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, "owner")));
  return owners.map(({ userId }) => userId);
}

/** Replaces the workspace's connected account. The caller has checked that the user is an owner. */
export async function saveInstagramAccount(workspaceId: string, userId: string, identity: InstagramIdentity): Promise<void> {
  const { platformAccountId, username, scopes, expiresAt } = identity;
  const values = {
    username, scopes, status: "active" as const, connectedBy: userId,
    tokenCiphertext: encryptToken(identity.token, tokenOwner({ workspaceId, platformAccountId })), tokenExpiresAt: expiresAt, tokenRefreshedAt: new Date(), updatedAt: new Date(),
  };
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`social:${workspaceId}`}))`);
    await tx.update(socialAccounts).set({ status: "revoked", tokenCiphertext: null }).where(and(ofWorkspace(workspaceId), ne(socialAccounts.platformAccountId, platformAccountId)));
    await tx.insert(socialAccounts).values({ workspaceId, platform: "instagram", platformAccountId, ...values })
      .onConflictDoUpdate({ target: [socialAccounts.workspaceId, socialAccounts.platform, socialAccounts.platformAccountId], set: values });
  });
  logger.info("instagram_connected", { workspaceId });
}

/** Forgets the token. Meta documents no way to withdraw the permission from a server; the user can do that in Instagram. */
export async function disconnectInstagram(workspaceId: string): Promise<void> {
  await getDb().update(socialAccounts).set({ status: "revoked", tokenCiphertext: null }).where(ofWorkspace(workspaceId));
  logger.info("instagram_disconnected", { workspaceId });
}

/** The platform refused this token. A token saved meanwhile by reconnecting is left alone. */
export async function expireAccount(account: SocialAccount): Promise<void> {
  if (!account.tokenCiphertext) return;
  await getDb().update(socialAccounts).set({ status: "expired" })
    .where(and(eq(socialAccounts.id, account.id), eq(socialAccounts.status, "active"), eq(socialAccounts.tokenCiphertext, account.tokenCiphertext)));
}

/** Tokens last about 60 days; renewing starts halfway, so a month of failures is survivable. */
export async function refreshInstagramTokens({ now = new Date(), limit = 200 }: { now?: Date; limit?: number } = {}) {
  const summary = { refreshed: 0, expired: 0, failed: 0 };
  let due: SocialAccount[];
  try {
    due = await getDb().select().from(socialAccounts).where(and(
      eq(socialAccounts.status, "active"), isNotNull(socialAccounts.tokenCiphertext),
      lt(socialAccounts.tokenExpiresAt, new Date(now.getTime() + 30 * DAY_MS)), lt(socialAccounts.tokenRefreshedAt, new Date(now.getTime() - DAY_MS)),
    )).orderBy(socialAccounts.tokenExpiresAt).limit(limit);
  } catch (error) {
    if (isMissingTable(error)) return summary;
    throw error;
  }
  for (const account of due) {
    try {
      if (account.tokenExpiresAt! <= now) {
        await expireAccount(account);
        summary.expired += 1;
        continue;
      }
      const { token, expiresAt } = await refreshToken(readAccountToken(account)!);
      await getDb().update(socialAccounts).set({ tokenCiphertext: encryptToken(token, tokenOwner(account)), tokenExpiresAt: expiresAt, tokenRefreshedAt: now })
        .where(and(eq(socialAccounts.id, account.id), eq(socialAccounts.tokenCiphertext, account.tokenCiphertext!)));
      summary.refreshed += 1;
    } catch (error) {
      if (error instanceof InstagramError && error.kind === "auth") {
        await expireAccount(account);
        summary.expired += 1;
      } else {
        logger.error("instagram_token_refresh_failed", error, { accountId: account.id });
        summary.failed += 1;
      }
    }
  }
  return summary;
}
