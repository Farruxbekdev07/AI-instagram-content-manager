import "server-only";
import { and, count, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { getDb, type Transaction } from "../db/client";
import { isMissingTable } from "../db/errors";
import { billingEvents, creditAccounts, creditCharges, creditLedger, generationRuns, subscriptions, type CreditAccount, type Subscription } from "../db/schema";
import { logger } from "../logger";
import { billingConfig, billingEnabled, planById, PlanLimitError, storageBytes, type ChargeKind, type Plan } from "./config";
import { currentPeriod, type Period } from "./periods";

/**
 * Customer credits. What providers charge us is in `ai_usage` (ai/spending.ts);
 * the two never read each other, so neither can loosen the other's limit.
 *
 * Every change first locks the row of `credit_accounts`, so changes of one
 * workspace happen one after another. Only the locks shared by all workspaces are
 * taken after it, and whoever holds those never waits for an account.
 */

export type BillingState = { account: CreditAccount; subscription: Subscription | null; plan: Plan; period: Period };

export async function lockAccount(tx: Transaction, workspaceId: string): Promise<CreditAccount> {
  await tx.insert(creditAccounts).values({ workspaceId }).onConflictDoNothing();
  const [account] = await tx.select().from(creditAccounts).where(eq(creditAccounts.workspaceId, workspaceId)).for("update");
  return account;
}

const openSubscription = (workspaceId: string) => and(eq(subscriptions.workspaceId, workspaceId), ne(subscriptions.status, "expired"));

type Posting = { type: (typeof creditLedger.$inferInsert)["type"]; entryKey: string; allowance?: number; extra?: number };

/** The only writer of balances: the new balance and the entry that explains it belong together. */
export async function post(tx: Transaction, account: CreditAccount, { type, entryKey, allowance = account.allowance, extra = account.extra }: Posting): Promise<CreditAccount> {
  const allowanceChange = allowance - account.allowance;
  const extraChange = extra - account.extra;
  if (!allowanceChange && !extraChange) return account;
  const [updated] = await tx.update(creditAccounts).set({ allowance, extra }).where(eq(creditAccounts.workspaceId, account.workspaceId)).returning();
  await tx.insert(creditLedger).values({ workspaceId: account.workspaceId, type, entryKey, allowanceChange, extraChange, balanceAfter: allowance + extra });
  return updated;
}

/** What is left of a month's allowance. Derived from the charges, so refunds and plan changes in any order agree. */
export async function allowanceLeft(tx: Transaction, workspaceId: string, periodKey: string, total: number): Promise<number> {
  const [used] = await tx.select({ credits: sql<string>`coalesce(sum(${creditCharges.fromAllowance}), 0)` }).from(creditCharges)
    .where(and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.periodKey, periodKey), ne(creditCharges.status, "refunded")));
  return Math.max(0, total - Number(used.credits));
}

/**
 * Locks the account and brings it up to date: ends a subscription whose time is
 * over and starts a new month. Done on use, so it needs no scheduled job.
 */
export async function syncAccount(tx: Transaction, workspaceId: string, now: Date): Promise<BillingState> {
  let account = await lockAccount(tx, workspaceId);
  let [subscription = null]: (Subscription | null)[] = await tx.select().from(subscriptions).where(openSubscription(workspaceId)).limit(1);
  if (subscription && subscription.endsAt <= now) {
    await tx.update(subscriptions).set({ status: "expired" }).where(eq(subscriptions.id, subscription.id));
    await tx.insert(billingEvents).values({
      workspaceId, action: "expired", actor: "system", reason: "The paid period ended.", request: {}, idempotencyKey: `system:expired:${subscription.id}`,
      before: { planId: subscription.planId, status: subscription.status }, after: { planId: "free", status: "expired" },
    });
    subscription = null;
  }
  const plan = planById(subscription?.planId ?? "free");
  const period = currentPeriod(subscription, now);
  // Servers' clocks differ a little: one that is behind must not bring the last month back.
  const behind = account.periodStart !== null && account.subscriptionId === (subscription?.id ?? null) && period.start < account.periodStart;
  if (account.periodKey === period.key || behind) return { account, subscription, plan, period: behind ? { ...period, key: account.periodKey } : period };

  const previous = account.periodKey || "start";
  account = await post(tx, account, { type: "allowance_expired", entryKey: `allowance_expired:${previous}:before:${period.key}`, allowance: 0 });
  await tx.update(creditAccounts).set({ periodKey: period.key, periodStart: period.start, subscriptionId: subscription?.id ?? null, allowanceTotal: plan.credits }).where(eq(creditAccounts.workspaceId, workspaceId));
  // Back on Free in a month that already used some of it: only the rest returns.
  account = await post(tx, account, { type: "allowance", entryKey: `allowance:${period.key}:after:${previous}`, allowance: await allowanceLeft(tx, workspaceId, period.key, plan.credits) });
  return { account: { ...account, periodKey: period.key, periodStart: period.start, subscriptionId: subscription?.id ?? null, allowanceTotal: plan.credits }, subscription, plan, period };
}

/** Generations of this month that were delivered or still may be. */
export async function usageOf(tx: Transaction, workspaceId: string, periodKey: string): Promise<Record<ChargeKind, number>> {
  const rows = await tx.select({ kind: creditCharges.kind, total: count() }).from(creditCharges)
    .where(and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.periodKey, periodKey), ne(creditCharges.status, "refunded"))).groupBy(creditCharges.kind);
  return { text: 0, voice: 0, video: 0, ...Object.fromEntries(rows.map(({ kind, total }) => [kind, total])) };
}

/**
 * Takes the credits of one generation, in the transaction that creates it: both
 * happen or neither. `reference` is its ID; repeating it takes nothing more.
 */
export async function holdCredits(tx: Transaction, { workspaceId, reference, kind, videoSeconds = 0, now = new Date() }: { workspaceId: string; reference: string; kind: ChargeKind; videoSeconds?: number; now?: Date }): Promise<void> {
  if (!billingEnabled()) return;
  const { costs } = billingConfig();
  const cost = kind === "video" ? Math.ceil(videoSeconds) * costs.videoSecond : costs[kind];
  const { account, plan } = await syncAccount(tx, workspaceId, now);
  const [existing] = await tx.select({ status: creditCharges.status }).from(creditCharges).where(and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.reference, reference)));
  if (existing) return;
  if (!plan[kind]) throw new PlanLimitError("not_in_plan", kind);
  if ((await usageOf(tx, workspaceId, account.periodKey))[kind] >= plan[kind]) throw new PlanLimitError("limit_reached", kind);
  if (account.allowance + account.extra < cost) throw new PlanLimitError("insufficient_credits", kind);
  // The allowance first, because it expires.
  const fromAllowance = Math.min(account.allowance, cost);
  const fromExtra = cost - fromAllowance;
  await tx.insert(creditCharges).values({ workspaceId, reference, kind, fromAllowance, fromExtra, periodKey: account.periodKey });
  await post(tx, account, { type: "hold", entryKey: `hold:${reference}`, allowance: account.allowance - fromAllowance, extra: account.extra - fromExtra });
}

/**
 * Keeps or returns the credits of a finished generation. Only the first call
 * counts. Works without plan settings, so the worker needs none, and also after
 * billing was switched off. Generations without a charge are left alone.
 */
export async function settleCredits({ workspaceId, reference, charge }: { workspaceId: string; reference: string; charge: boolean }): Promise<void> {
  const held = and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.reference, reference), eq(creditCharges.status, "held"));
  try {
    // Most generations of a server without billing have nothing to settle; do not open an account for them.
    if (!(await getDb().select({ reference: creditCharges.reference }).from(creditCharges).where(held)).length) return;
    await getDb().transaction(async (tx) => {
      const account = await lockAccount(tx, workspaceId);
      const [settled] = await tx.update(creditCharges).set({ status: charge ? "charged" : "refunded", settledAt: new Date() }).where(held).returning();
      if (!settled || charge) return;
      await post(tx, account, {
        type: "refund", entryKey: `refund:${reference}`, extra: account.extra + settled.fromExtra,
        // The allowance of an earlier month has expired and does not come back.
        ...(settled.periodKey === account.periodKey ? { allowance: await allowanceLeft(tx, workspaceId, account.periodKey, account.allowanceTotal) } : {}),
      });
    });
  } catch (error) {
    // Deployed before its migration: nothing can be held yet.
    if (!isMissingTable(error)) throw error;
  }
}

/**
 * Settles the text generations of a workspace by their recorded result, including
 * ones whose request was killed. Never throws: the next generation tries again.
 */
export async function settleTextCredits(workspaceId: string): Promise<void> {
  try {
    const runs = await getDb().select({ id: generationRuns.id, status: generationRuns.status }).from(creditCharges)
      .innerJoin(generationRuns, and(eq(generationRuns.workspaceId, creditCharges.workspaceId), eq(generationRuns.id, creditCharges.reference)))
      .where(and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.status, "held"), inArray(generationRuns.status, ["succeeded", "failed"])));
    for (const { id, status } of runs) await settleCredits({ workspaceId, reference: id, charge: status === "succeeded" });
  } catch (error) {
    if (!isMissingTable(error)) logger.error("credit_settlement_failed", error, { workspaceId });
  }
}

/** Storage the plan allows, or the fixed limits while billing is off. Over the limit, files stay and new ones are refused. */
export async function storageLimit(workspaceId: string, kind: "videos" | "sceneFiles", fixedBytes: number, now = new Date()): Promise<number> {
  if (!billingEnabled()) return fixedBytes;
  const [subscription] = await getDb().select({ planId: subscriptions.planId }).from(subscriptions).where(and(openSubscription(workspaceId), gt(subscriptions.endsAt, now))).limit(1);
  return storageBytes(planById(subscription?.planId ?? "free"))[kind];
}
