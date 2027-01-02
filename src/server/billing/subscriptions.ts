import "server-only";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Transaction } from "../db/client";
import { billingEvents, creditAccounts, subscriptions, users, workspaceMembers, workspaces } from "../db/schema";
import { logger } from "../logger";
import { isBillingAdmin, PLAN_IDS, planById, storageBytes } from "./config";
import { allowanceLeft, post, syncAccount, usageOf, type BillingState } from "./credits";
import { addMonths } from "./periods";

const paidPlan = z.enum(PLAN_IDS).exclude(["free"]);
const months = z.number().int().min(1).max(24);
export const billingChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("activate"), planId: paidPlan, months }),
  /** At once; what was used this month still counts. */
  z.object({ action: z.literal("change_plan"), planId: paidPlan }),
  /** Adds time to the current period, for example after a payment. */
  z.object({ action: z.literal("extend"), months }),
  /** Keeps the plan until the period ends. */
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("resume") }),
  /** A renewal payment failed. The plan stays until the period ends. */
  z.object({ action: z.literal("past_due") }),
  /** Back to Free immediately. */
  z.object({ action: z.literal("end") }),
  z.object({ action: z.literal("adjust_credits"), credits: z.number().int().min(-1_000_000).max(1_000_000).refine((value) => value !== 0, "Enter an amount other than zero.") }),
]);
export type BillingChange = z.infer<typeof billingChangeSchema>;

const CHANGE_ERRORS = {
  forbidden: "You are not allowed to change plans.",
  workspace_not_found: "That workspace does not exist.",
  key_conflict: "This request was already used for a different change.",
  already_subscribed: "This workspace already has a plan. Change or extend it instead.",
  no_subscription: "This workspace has no paid plan.",
  same_plan: "The workspace is already on this plan.",
  not_canceled: "Only a canceled plan can be resumed.",
  not_enough_credits: "The workspace does not have that many extra credits.",
} as const;

export class BillingChangeError extends Error {
  constructor(readonly reason: keyof typeof CHANGE_ERRORS) {
    super(CHANGE_ERRORS[reason]);
    this.name = "BillingChangeError";
  }
}

/** Who decides. `user` comes from the session; a provider only from a payment it confirmed. */
export type BillingActor = { type: "admin"; user: { id: string; authSubject: string } } | { type: "provider"; provider: string; reference?: string };

const snapshot = ({ account, subscription, plan }: BillingState) => ({
  planId: plan.id, status: subscription?.status ?? null, endsAt: subscription?.endsAt.toISOString() ?? null, allowance: account.allowance, extra: account.extra,
});

async function apply(tx: Transaction, state: BillingState, change: BillingChange, source: { provider: string; reference?: string }, key: string, now: Date): Promise<void> {
  const { account, subscription } = state;
  if (change.action === "adjust_credits") {
    if (account.extra + change.credits < 0) throw new BillingChangeError("not_enough_credits");
    await post(tx, account, { type: "adjustment", entryKey: `adjustment:${key}`, extra: account.extra + change.credits });
    return;
  }
  if (change.action === "activate") {
    if (subscription) throw new BillingChangeError("already_subscribed");
    planById(change.planId);
    await tx.insert(subscriptions).values({ workspaceId: account.workspaceId, planId: change.planId, startedAt: now, months: change.months, endsAt: addMonths(now, change.months), provider: source.provider, providerReference: source.reference });
    return;
  }
  if (!subscription) throw new BillingChangeError("no_subscription");
  const update = (values: Partial<typeof subscriptions.$inferInsert>) => tx.update(subscriptions).set(values).where(eq(subscriptions.id, subscription.id));
  switch (change.action) {
    case "change_plan": {
      if (subscription.planId === change.planId) throw new BillingChangeError("same_plan");
      const { credits } = planById(change.planId);
      await update({ planId: change.planId });
      await tx.update(creditAccounts).set({ allowanceTotal: credits }).where(eq(creditAccounts.workspaceId, account.workspaceId));
      await post(tx, account, { type: "plan_change", entryKey: `plan_change:${key}`, allowance: await allowanceLeft(tx, account.workspaceId, account.periodKey, credits) });
      return;
    }
    case "extend": {
      const total = subscription.months + change.months;
      await update({ months: total, endsAt: addMonths(subscription.startedAt, total), status: "active" });
      return;
    }
    case "cancel": await update({ status: "canceled" }); return;
    case "resume":
      if (subscription.status !== "canceled") throw new BillingChangeError("not_canceled");
      await update({ status: "active" });
      return;
    case "past_due": await update({ status: "past_due" }); return;
    case "end": await update({ status: "expired", endsAt: now }); return;
  }
}

type BillingRequest = { workspaceId: string; change: BillingChange; actor: BillingActor; reason: string; idempotencyKey: string; now?: Date };

/**
 * The only way to change a plan or give credits. The change and its audit record
 * are saved together. Repeating `idempotencyKey` changes nothing and is not an error.
 */
export async function changeBilling(request: BillingRequest): Promise<"applied" | "repeated"> {
  const outcome = await getDb().transaction((tx) => changeBillingIn(tx, request));
  logger.info("billing_changed", { workspaceId: request.workspaceId, action: request.change.action, outcome });
  return outcome;
}

/** `changeBilling` as part of a larger transaction. */
export async function changeBillingIn(tx: Transaction, { workspaceId, change, actor, reason, idempotencyKey, now = new Date() }: BillingRequest): Promise<"applied" | "repeated"> {
  if (actor.type === "admin" && !isBillingAdmin(actor.user)) throw new BillingChangeError("forbidden");
  const request = billingChangeSchema.parse(change);
  const source = actor.type === "admin" ? { provider: "manual" } : { provider: actor.provider, reference: actor.reference };
  // Two sources can never use each other's keys.
  const key = `${source.provider}:${idempotencyKey}`;
  const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!workspace) throw new BillingChangeError("workspace_not_found");
  const before = await syncAccount(tx, workspaceId, now);
  const [earlier] = await tx.select({ request: billingEvents.request }).from(billingEvents).where(and(eq(billingEvents.workspaceId, workspaceId), eq(billingEvents.idempotencyKey, key)));
  if (earlier) {
    if (!isDeepStrictEqual(earlier.request, request)) throw new BillingChangeError("key_conflict");
    return "repeated" as const;
  }
  await apply(tx, before, request, source, key, now);
  const after = await syncAccount(tx, workspaceId, now);
  await tx.insert(billingEvents).values({
    workspaceId, action: request.action, actor: actor.type === "admin" ? `user:${actor.user.id}` : `provider:${actor.provider}`, reason: reason.slice(0, 500),
    request, before: snapshot(before), after: snapshot(after), idempotencyKey: key,
  });
  return "applied" as const;
}

/** Plan, balance and this month's usage, for showing. */
export async function getBillingOverview(workspaceId: string, now = new Date()) {
  return getDb().transaction(async (tx) => {
    const { account, subscription, plan, period } = await syncAccount(tx, workspaceId, now);
    return {
      plan, storage: storageBytes(plan), status: subscription?.status ?? null, endsAt: subscription?.endsAt ?? null, periodEnd: period.end,
      allowance: account.allowance, allowanceTotal: account.allowanceTotal, extra: account.extra, used: await usageOf(tx, workspaceId, account.periodKey),
    };
  });
}
export type BillingOverview = Awaited<ReturnType<typeof getBillingOverview>>;

/** For administrators only: the workspace with this ID or whose owner has this email address. */
export async function findBillingWorkspaceId(admin: { authSubject: string }, query: string): Promise<string | null> {
  if (!isBillingAdmin(admin)) throw new BillingChangeError("forbidden");
  const byId = z.uuid().safeParse(query);
  const [found] = byId.success
    ? await getDb().select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, byId.data))
    : await getDb().select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.role, "owner"), sql`lower(${users.email}) = ${query.toLowerCase()}`)).orderBy(workspaceMembers.createdAt).limit(1);
  return found?.id ?? null;
}

/** For administrators only: plan, balance and the latest changes of one workspace. */
export async function getBillingAdminView(admin: { authSubject: string }, workspaceId: string) {
  if (!isBillingAdmin(admin)) throw new BillingChangeError("forbidden");
  const [workspace] = await getDb().select({ id: workspaces.id, name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!workspace) return null;
  const overview = await getBillingOverview(workspaceId);
  const events = await getDb().select().from(billingEvents).where(eq(billingEvents.workspaceId, workspaceId)).orderBy(desc(billingEvents.createdAt)).limit(20);
  return { workspace, overview, events };
}
