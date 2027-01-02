import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));

import { changeBillingAction, findBillingWorkspaceAction } from "@/features/billing/actions";
import { generateContentAction } from "@/features/drafts/actions";
import { idleActionState } from "@/features/forms/action-state";
import { generateContent } from "@/server/ai/content-generator";
import { AiProviderError } from "@/server/ai/core/errors";
import { TASK_CAPABILITIES, type AsyncOperations, type OperationState, type ProviderAdapter } from "@/server/ai/core/types";
import type { ModelDefinition } from "@/server/ai/model-registry";
import { holdCredits, settleCredits, settleTextCredits, storageLimit } from "@/server/billing/credits";
import { PAYMENT_PROVIDERS, receivePaymentEvent, type PaymentEvent, type PaymentProvider } from "@/server/billing/provider";
import { changeBilling, getBillingAdminView, getBillingOverview, type BillingChange } from "@/server/billing/subscriptions";
import { getDb } from "@/server/db/client";
import { aiUsage, billingEvents, creditAccounts, creditCharges, creditLedger, generationJobs, generationRuns, subscriptions, users, workspaceMembers, workspaces } from "@/server/db/schema";
import { listGenerationRuns } from "@/server/generation-repository";
import { reconcileJobs, runJob } from "@/server/jobs/runner";
import { cancelGeneration, enqueueGeneration, type JobKind } from "@/server/jobs/service";
import { isVideoStorageFull, reserveVideoUpload } from "@/server/video-repository";

const ADMIN = { id: randomUUID(), authSubject: "user_billing_admin" };
const plan = (credits: number, text: number, voice: number, video: number, gb: number) => ({ credits, text, voice, video, videoStorageGb: gb, sceneStorageGb: gb });
const CONFIG = { plans: { free: plan(5, 4, 1, 0, 1), starter: plan(50, 20, 5, 2, 2), pro: plan(200, 100, 50, 20, 10) }, costs: { text: 1, voice: 3, videoSecond: 2 } };
const START = new Date("2027-01-10T10:00:00Z");
const day = (days: number) => new Date(START.getTime() + days * 24 * 60 * 60_000);

const content = { hook: "Hook", body: "Body text", callToAction: "Save it", hashtags: [] };
const answer = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }] }));
const profile = { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [] };
const generate = (workspaceId: string, requestKey: string = randomUUID()) => generateContent({ workspaceId, profile, format: "caption", topic: "meal prep", language: "en", correlationId: randomUUID(), requestKey });

async function createWorkspace() {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "billing", slug: `billing-${id}` });
  return id;
}
const change = (workspaceId: string, value: BillingChange, { key = randomUUID() as string, now = new Date() } = {}) => changeBilling({ workspaceId, change: value, actor: { type: "admin", user: ADMIN }, reason: "test", idempotencyKey: key, now });
const activate = (workspaceId: string, planId: "starter" | "pro" = "starter", months = 1, now = new Date()) => change(workspaceId, { action: "activate", planId, months }, { now });
const hold = (workspaceId: string, { reference = randomUUID() as string, kind = "text" as "text" | "voice" | "video", videoSeconds = 0, now = new Date() } = {}) =>
  getDb().transaction((tx) => holdCredits(tx, { workspaceId, reference, kind, videoSeconds, now })).then(() => reference);
const balance = async (workspaceId: string, now = new Date()) => { const { allowance, extra } = await getBillingOverview(workspaceId, now); return { allowance, extra }; };
const ledger = (workspaceId: string) => getDb().select().from(creditLedger).where(eq(creditLedger.workspaceId, workspaceId)).orderBy(creditLedger.createdAt);
const charges = (workspaceId: string) => getDb().select().from(creditCharges).where(eq(creditCharges.workspaceId, workspaceId));
const events = (workspaceId: string) => getDb().select().from(billingEvents).where(eq(billingEvents.workspaceId, workspaceId)).orderBy(billingEvents.createdAt);

/** The ledger must explain the balance exactly, whatever happened. */
async function expectLedgerAgrees(workspaceId: string) {
  const [account] = await getDb().select().from(creditAccounts).where(eq(creditAccounts.workspaceId, workspaceId));
  const [sums] = await getDb().select({ allowance: sql<string>`coalesce(sum(${creditLedger.allowanceChange}), 0)`, extra: sql<string>`coalesce(sum(${creditLedger.extraChange}), 0)` }).from(creditLedger).where(eq(creditLedger.workspaceId, workspaceId));
  expect({ allowance: Number(sums.allowance), extra: Number(sums.extra) }).toEqual({ allowance: account.allowance, extra: account.extra });
}

const MODELS: Partial<Record<JobKind, string>> = { video_generation: "test-video", audio_generation: "test-voice", image_generation: "test-image" };
function jobs(overrides: Partial<AsyncOperations> = {}) {
  const operations: AsyncOperations = {
    inputSchema: z.object({ seconds: z.number() }), maxUnits: (_model, input) => ({ videoSeconds: (input as { seconds: number }).seconds }), idempotentStart: false,
    start: async () => ({ operationId: "op" }), check: async (): Promise<OperationState<unknown>> => ({ status: "succeeded", output: {}, units: { videoSeconds: 1 } }), cancel: async () => ({ billed: false }), ...overrides,
  };
  const adapters: Record<string, ProviderAdapter> = { test: { id: "test", capabilities: Object.keys(MODELS).map((kind) => TASK_CAPABILITIES[kind as JobKind]), operations } };
  const catalog = Object.entries(MODELS).map(([kind, modelId]) => ({ provider: "test", modelId, capabilities: [TASK_CAPABILITIES[kind as JobKind]], inputs: ["text"], outputs: ["video"], limits: {}, qualityRank: 1, status: "available" })) as unknown as ModelDefinition[];
  const queue = { isConfigured: () => true, dispatch: async () => `run_${randomUUID()}`, cancel: async () => undefined };
  return {
    enqueue: (workspaceId: string, { kind = "video_generation" as JobKind, seconds = 5, key = randomUUID() as string } = {}) => enqueueGeneration({ workspaceId, kind, input: { seconds }, idempotencyKey: key, correlationId: randomUUID() }, { adapters, catalog, queue }),
    run: (workspaceId: string, jobId: string, sleep = async () => undefined as void) => runJob(jobId, workspaceId, { token: "t", sleep, adapters }),
    cancel: (workspaceId: string, jobId: string) => cancelGeneration(workspaceId, jobId, { queue }),
    queue, adapters,
  };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("plans and credits", () => {
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  const clear = async () => {
    await getDb().update(generationRuns).set({ status: "failed" }).where(eq(generationRuns.status, "running"));
    await getDb().delete(generationJobs);
    await getDb().delete(aiUsage);
  };
  beforeEach(async () => {
    vi.stubEnv("BILLING_ENABLED", "true");
    vi.stubEnv("BILLING_CONFIG", JSON.stringify(CONFIG));
    vi.stubEnv("BILLING_ADMIN_USER_IDS", ADMIN.authSubject);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL_PRICES", JSON.stringify({ "gemini-3.8-flash": { input: 1, output: 2 }, "gemini-3.6-flash": { input: 1, output: 2 }, "test-video": { videoSecond: 0.01 }, "test-voice": { videoSecond: 0.01 }, "test-image": { videoSecond: 0.01 } }));
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    await clear();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await clear();
  });

  describe("credit ledger", () => {
    it("never spends more than there is, however many requests arrive at once", async () => {
      vi.stubEnv("BILLING_CONFIG", JSON.stringify({ ...CONFIG, plans: { free: plan(5, 100, 0, 0, 1) } }));
      const workspaceId = await createWorkspace();
      const results = await Promise.allSettled(Array.from({ length: 20 }, () => hold(workspaceId)));
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(5);
      for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject({ reason: "insufficient_credits" });
      expect(await balance(workspaceId)).toEqual({ allowance: 0, extra: 0 });
      expect(await charges(workspaceId)).toHaveLength(5);
      await expectLedgerAgrees(workspaceId);
    });

    it("takes the credits of one generation once, and settles it once", async () => {
      const workspaceId = await createWorkspace();
      const reference = randomUUID();
      await Promise.all(Array.from({ length: 5 }, () => hold(workspaceId, { reference })));
      expect(await balance(workspaceId)).toEqual({ allowance: 4, extra: 0 });
      await Promise.all(Array.from({ length: 5 }, () => settleCredits({ workspaceId, reference, charge: false })));
      // A late success report cannot take back a refund.
      await settleCredits({ workspaceId, reference, charge: true });
      expect(await balance(workspaceId)).toEqual({ allowance: 5, extra: 0 });
      expect((await charges(workspaceId))[0]).toMatchObject({ status: "refunded" });
      expect((await ledger(workspaceId)).map(({ type }) => type)).toEqual(["allowance", "hold", "refund"]);
      await expectLedgerAgrees(workspaceId);
    });

    it("spends monthly credits before extra ones and returns each to where it came from", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      await change(workspaceId, { action: "adjust_credits", credits: 10 });
      const reference = await hold(workspaceId, { kind: "video", videoSeconds: 26 }); // 52 credits
      expect(await balance(workspaceId)).toEqual({ allowance: 0, extra: 8 });
      await settleCredits({ workspaceId, reference, charge: false });
      expect(await balance(workspaceId)).toEqual({ allowance: 50, extra: 10 });
      await expectLedgerAgrees(workspaceId);
    });

    it("leaves nothing behind when the transaction around it fails", async () => {
      const workspaceId = await createWorkspace();
      await getBillingOverview(workspaceId);
      await expect(getDb().transaction(async (tx) => {
        await holdCredits(tx, { workspaceId, reference: randomUUID(), kind: "text" });
        throw new Error("later step");
      })).rejects.toThrow("later step");
      expect(await balance(workspaceId)).toEqual({ allowance: 5, extra: 0 });
      expect(await charges(workspaceId)).toHaveLength(0);
    });

    it("cannot be made negative even by a direct write", async () => {
      const workspaceId = await createWorkspace();
      await getBillingOverview(workspaceId);
      await expect(getDb().update(creditAccounts).set({ extra: -1 }).where(eq(creditAccounts.workspaceId, workspaceId))).rejects.toThrow();
    });
  });

  describe("months", () => {
    it("starts each month with the plan's credits and keeps extra ones", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId, "starter", 2, START);
      await change(workspaceId, { action: "adjust_credits", credits: 7 }, { now: START });
      const old = await hold(workspaceId, { kind: "voice", now: day(1) });
      expect(await balance(workspaceId, day(30))).toEqual({ allowance: 47, extra: 7 });
      expect(await balance(workspaceId, day(32))).toEqual({ allowance: 50, extra: 7 });
      // Last month's credits have expired, so a late refund does not raise this month's.
      await settleCredits({ workspaceId, reference: old, charge: false });
      expect(await balance(workspaceId, day(32))).toEqual({ allowance: 50, extra: 7 });
      // A server whose clock is behind does not bring the last month back.
      expect(await balance(workspaceId, day(30))).toEqual({ allowance: 50, extra: 7 });
      await expectLedgerAgrees(workspaceId);
    });

    it("grants a new month once for simultaneous requests", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId, "starter", 2, START);
      await Promise.all(Array.from({ length: 6 }, () => getBillingOverview(workspaceId, day(40))));
      expect((await ledger(workspaceId)).filter(({ type, entryKey }) => type === "allowance" && !entryKey.startsWith("allowance:free:"))).toHaveLength(2);
      await expectLedgerAgrees(workspaceId);
    });
  });

  describe("subscriptions", () => {
    it("ends an expired one on use: Free limits, unused credits gone, and a record of it", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId, "starter", 1, START);
      await hold(workspaceId, { kind: "video", videoSeconds: 1, now: day(30) });
      await expect(hold(workspaceId, { kind: "video", videoSeconds: 1, now: day(31) })).rejects.toMatchObject({ reason: "not_in_plan" });
      expect(await getBillingOverview(workspaceId, day(31))).toMatchObject({ plan: { id: "free" }, status: null, allowance: 5 });
      expect((await getDb().select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId)))[0].status).toBe("expired");
      expect((await events(workspaceId)).map(({ action, actor }) => [action, actor])).toEqual([["activate", `user:${ADMIN.id}`], ["expired", "system"]]);
      await activate(workspaceId, "pro", 1, day(33));
      expect(await balance(workspaceId, day(33))).toEqual({ allowance: 200, extra: 0 });
      await expectLedgerAgrees(workspaceId);
    });

    it("keeps what was used when the plan changes in either direction", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      const reference = await hold(workspaceId, { kind: "voice" });
      await change(workspaceId, { action: "change_plan", planId: "pro" });
      expect(await balance(workspaceId)).toEqual({ allowance: 197, extra: 0 });
      await hold(workspaceId, { kind: "video", videoSeconds: 40 }); // 80 credits
      await change(workspaceId, { action: "change_plan", planId: "starter" });
      // 83 used is more than the smaller plan has; a refund of 3 does not change that.
      expect(await balance(workspaceId)).toEqual({ allowance: 0, extra: 0 });
      await settleCredits({ workspaceId, reference, charge: false });
      expect(await balance(workspaceId)).toEqual({ allowance: 0, extra: 0 });
      await change(workspaceId, { action: "change_plan", planId: "pro" });
      expect(await balance(workspaceId)).toEqual({ allowance: 120, extra: 0 });
      await expectLedgerAgrees(workspaceId);
    });

    it("does not give Free credits twice in a month by way of a paid plan", async () => {
      const workspaceId = await createWorkspace();
      await Promise.all([hold(workspaceId), hold(workspaceId)]);
      await activate(workspaceId);
      await change(workspaceId, { action: "end" });
      expect(await balance(workspaceId)).toEqual({ allowance: 3, extra: 0 });
      await expectLedgerAgrees(workspaceId);
    });

    it("moves through its states and refuses changes that make no sense", async () => {
      const workspaceId = await createWorkspace();
      const status = async () => (await getBillingOverview(workspaceId, START)).status;
      const now = { now: START };
      for (const value of [{ action: "extend", months: 1 }, { action: "cancel" }, { action: "end" }, { action: "change_plan", planId: "pro" }] as BillingChange[]) await expect(change(workspaceId, value, now)).rejects.toMatchObject({ reason: "no_subscription" });
      await activate(workspaceId, "starter", 1, START);
      await expect(activate(workspaceId, "pro", 1, START)).rejects.toMatchObject({ reason: "already_subscribed" });
      await expect(change(workspaceId, { action: "change_plan", planId: "starter" }, now)).rejects.toMatchObject({ reason: "same_plan" });
      await expect(change(workspaceId, { action: "resume" }, now)).rejects.toMatchObject({ reason: "not_canceled" });
      await change(workspaceId, { action: "cancel" }, now);
      expect(await status()).toBe("canceled");
      await hold(workspaceId, { kind: "video", videoSeconds: 1, now: START });
      await change(workspaceId, { action: "resume" }, now);
      await change(workspaceId, { action: "past_due" }, now);
      expect(await status()).toBe("past_due");
      await change(workspaceId, { action: "extend", months: 2 }, now);
      expect(await getBillingOverview(workspaceId, START)).toMatchObject({ status: "active", endsAt: new Date("2027-04-10T10:00:00Z") });
      await expect(change(workspaceId, { action: "adjust_credits", credits: -1 }, now)).rejects.toMatchObject({ reason: "not_enough_credits" });
      await expect(change(randomUUID(), { action: "cancel" })).rejects.toMatchObject({ reason: "workspace_not_found" });
    });

    it("applies a repeated request once, and one of two simultaneous activations", async () => {
      const workspaceId = await createWorkspace();
      const key = randomUUID();
      const outcomes = await Promise.all(Array.from({ length: 4 }, () => change(workspaceId, { action: "adjust_credits", credits: 10 }, { key })));
      expect(outcomes.sort()).toEqual(["applied", "repeated", "repeated", "repeated"]);
      expect((await balance(workspaceId)).extra).toBe(10);
      await expect(change(workspaceId, { action: "adjust_credits", credits: 11 }, { key })).rejects.toMatchObject({ reason: "key_conflict" });
      const both = await Promise.allSettled([activate(workspaceId), activate(workspaceId, "pro")]);
      expect(both.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(await getDb().select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId))).toHaveLength(1);
      expect(await events(workspaceId)).toHaveLength(2);
    });
  });

  describe("administration", () => {
    const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data; };

    it("lets only listed administrators change plans, whatever the form says", async () => {
      const workspaceId = await createWorkspace();
      const owner = { id: randomUUID(), authSubject: `user_${randomUUID()}`, email: `${randomUUID()}@example.com` };
      await getDb().insert(users).values({ id: owner.id, authSubject: owner.authSubject, email: owner.email });
      await getDb().insert(workspaceMembers).values({ workspaceId, userId: owner.id, role: "owner" });
      const request = () => form({ workspaceId, requestKey: randomUUID(), action: "activate", planId: "pro", months: "3", reason: "Paid in cash", actor: ADMIN.id });

      session.current = { user: owner, workspace: { id: workspaceId } };
      expect(await changeBillingAction(idleActionState, request())).toMatchObject({ status: "error", message: "You are not allowed to change plans." });
      expect(await findBillingWorkspaceAction(idleActionState, form({ query: owner.email }))).toMatchObject({ status: "error" });
      await expect(getBillingAdminView(owner, workspaceId)).rejects.toMatchObject({ reason: "forbidden" });
      expect(await events(workspaceId)).toHaveLength(0);

      session.current = { user: ADMIN, workspace: { id: randomUUID() } };
      await expect(findBillingWorkspaceAction(idleActionState, form({ query: owner.email.toUpperCase() }))).rejects.toThrow(`redirect:/admin/billing?workspace=${workspaceId}`);
      expect(await changeBillingAction(idleActionState, request())).toMatchObject({ status: "success" });
      const view = await getBillingAdminView(ADMIN, workspaceId);
      expect(view?.overview).toMatchObject({ plan: { id: "pro" }, status: "active" });
      expect(view?.events[0]).toMatchObject({ actor: `user:${ADMIN.id}`, reason: "Paid in cash", request: { action: "activate", planId: "pro", months: 3 }, before: { planId: "free" }, after: { planId: "pro", allowance: 200 } });
      for (const values of [{ months: "0" }, { planId: "free" }, { planId: "gold" }, { action: "give_all" }, { reason: "" }]) {
        const bad = request();
        for (const [key, value] of Object.entries(values)) bad.set(key, value);
        expect(await changeBillingAction(idleActionState, bad)).toMatchObject({ status: "error" });
      }
    });

    it("takes events of a payment provider once and keeps its plans apart from manual ones", async () => {
      expect(PAYMENT_PROVIDERS).toEqual({});
      const workspaceId = await createWorkspace();
      const provider = (event: PaymentEvent | null, id = "testpay"): PaymentProvider => ({ id, isConfigured: () => true, createCheckout: async () => ({ url: "https://pay.test" }), readEvent: async () => event });
      const send = (event: PaymentEvent | null, id?: string) => receivePaymentEvent(provider(event, id), new Request("https://app.test/webhook", { method: "POST" }));
      const paid: PaymentEvent = { eventId: "evt_1", workspaceId, reference: "sub_9", change: { action: "activate", planId: "starter", months: 1 } };
      expect((await Promise.all([send(paid), send(paid)])).sort()).toEqual(["applied", "repeated"]);
      expect(await send(null)).toBe("ignored");
      expect((await getDb().select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId)))[0]).toMatchObject({ provider: "testpay", providerReference: "sub_9" });
      await expect(change(workspaceId, { action: "end" })).rejects.toMatchObject({ reason: "other_provider" });
      await expect(send({ ...paid, eventId: "evt_2", change: { action: "cancel" } }, "otherpay")).rejects.toMatchObject({ reason: "other_provider" });
      await expect(send(paid, "manual")).rejects.toThrow();
    });
  });

  describe("text generations", () => {
    it("charges a delivered one, refunds a failed one and refuses without credits before calling the provider", async () => {
      vi.stubEnv("BILLING_CONFIG", JSON.stringify({ ...CONFIG, plans: { free: plan(2, 10, 0, 0, 1) } }));
      const workspaceId = await createWorkspace();
      await generate(workspaceId);
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
      await expect(generate(workspaceId)).rejects.toBeInstanceOf(AiProviderError);
      expect(await balance(workspaceId)).toEqual({ allowance: 1, extra: 0 });
      expect((await charges(workspaceId)).map(({ status }) => status).sort()).toEqual(["charged", "refunded"]);

      vi.stubGlobal("fetch", vi.fn(async () => answer()));
      await generate(workspaceId);
      await expect(generate(workspaceId)).rejects.toMatchObject({ reason: "insufficient_credits" });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId))).toHaveLength(3);
      await expectLedgerAgrees(workspaceId);
    });

    it("counts only the plan's generations that delivered, and charges a repeated request once", async () => {
      vi.stubEnv("AI_MAX_CONCURRENT_PER_WORKSPACE", "50");
      vi.stubEnv("BILLING_CONFIG", JSON.stringify({ ...CONFIG, plans: { free: plan(50, 3, 0, 0, 1) } }));
      const workspaceId = await createWorkspace();
      const requestKey = randomUUID();
      const repeated = await Promise.allSettled([generate(workspaceId, requestKey), generate(workspaceId, requestKey), generate(workspaceId, requestKey)]);
      expect(repeated.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      const more = await Promise.allSettled(Array.from({ length: 5 }, () => generate(workspaceId)));
      expect(more.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
      for (const result of more) if (result.status === "rejected") expect(result.reason).toMatchObject({ reason: "limit_reached" });
      expect(await balance(workspaceId)).toEqual({ allowance: 47, extra: 0 });
    });

    it("returns the credits of a request that was killed", async () => {
      const workspaceId = await createWorkspace();
      const id = await hold(workspaceId);
      await getDb().insert(generationRuns).values({ id, workspaceId, taskType: "content_caption", provider: "gemini", model: "m", promptVersion: "p", outputSchemaVersion: "o", status: "running", createdAt: new Date(Date.now() - 60 * 60_000) });
      await settleTextCredits(workspaceId);
      expect(await balance(workspaceId)).toEqual({ allowance: 4, extra: 0 });
      await listGenerationRuns(workspaceId);
      expect(await balance(workspaceId)).toEqual({ allowance: 5, extra: 0 });
    });

    it("tells the user why, and ignores a balance or plan sent by the browser", async () => {
      vi.stubEnv("BILLING_CONFIG", JSON.stringify({ ...CONFIG, plans: { free: plan(0, 10, 0, 0, 1) } }));
      const workspaceId = await createWorkspace();
      session.current = { user: { id: randomUUID() }, workspace: { id: workspaceId } };
      const data = new FormData();
      for (const [key, value] of Object.entries({ format: "caption", topic: "meal prep", language: "en", sourceIdeaId: "", requestKey: randomUUID(), planId: "agency", credits: "9999", workspaceId: randomUUID() })) data.set(key, value);
      expect(await generateContentAction(idleActionState, data)).toMatchObject({ status: "error", message: "You do not have enough credits for this. Nothing was charged." });
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe("video and voice jobs", () => {
    it("charges by the second when it is ready and once for a repeated request", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      const { enqueue, run } = jobs();
      const key = randomUUID();
      const made = await Promise.all(Array.from({ length: 3 }, () => enqueue(workspaceId, { key })));
      expect(new Set(made.map(({ id }) => id)).size).toBe(1);
      expect(await balance(workspaceId)).toEqual({ allowance: 40, extra: 0 });
      await run(workspaceId, made[0].id);
      await run(workspaceId, made[0].id);
      expect(await balance(workspaceId)).toEqual({ allowance: 40, extra: 0 });
      expect((await charges(workspaceId))[0]).toMatchObject({ reference: made[0].id, kind: "video", status: "charged" });
      await expectLedgerAgrees(workspaceId);
    });

    it("refunds a failure even if the provider bills us, and keeps our own cost", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      const { enqueue, run } = jobs({ check: async () => ({ status: "failed", errorCategory: "broken", billed: true }) });
      const job = await enqueue(workspaceId);
      await run(workspaceId, job.id);
      expect(await balance(workspaceId)).toEqual({ allowance: 50, extra: 0 });
      const [cost] = await getDb().select().from(aiUsage).where(eq(aiUsage.workspaceId, workspaceId));
      expect(cost.outcome).not.toBe("released");
      expect(cost.costMicros).toBeGreaterThan(0);
    });

    it("refunds when our own budget refuses the job", async () => {
      vi.stubEnv("AI_WORKSPACE_DAILY_BUDGET_USD", "0.001");
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      await expect(jobs().enqueue(workspaceId)).rejects.toMatchObject({ name: "AiBudgetError" });
      expect(await balance(workspaceId)).toEqual({ allowance: 50, extra: 0 });
    });

    it.each([["nothing was billed", false, 50], ["the provider bills it", true, 40]])("handles a canceled job when %s", async (_label, billed, left) => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      const { enqueue, run, cancel } = jobs({ check: async () => ({ status: "running" }) as OperationState<unknown>, cancel: async () => ({ billed }) });
      const unsent = await enqueue(workspaceId);
      await cancel(workspaceId, unsent.id);
      expect(await balance(workspaceId)).toEqual({ allowance: 50, extra: 0 });
      const job = await enqueue(workspaceId);
      await run(workspaceId, job.id, async () => { await cancel(workspaceId, job.id); });
      expect(await balance(workspaceId)).toEqual({ allowance: left, extra: 0 });
    });

    it("settles after a crash between finishing and settling", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      const { enqueue, queue, adapters } = jobs();
      const job = await enqueue(workspaceId);
      await getDb().update(generationJobs).set({ status: "failed", finishedAt: new Date(), finalUsage: { kind: "none" } }).where(eq(generationJobs.id, job.id));
      await reconcileJobs({ queue, adapters });
      expect(await balance(workspaceId)).toEqual({ allowance: 50, extra: 0 });
    });

    it("applies each plan's monthly limits and refuses kinds without a price", async () => {
      vi.stubEnv("AI_MAX_ACTIVE_JOBS_PER_WORKSPACE", "20");
      const free = await createWorkspace();
      const { enqueue } = jobs();
      await expect(enqueue(free)).rejects.toMatchObject({ reason: "not_in_plan", message: "Your plan does not include videos. Nothing was charged." });
      await enqueue(free, { kind: "audio_generation" });
      await expect(enqueue(free, { kind: "audio_generation" })).rejects.toMatchObject({ reason: "limit_reached" });
      await expect(enqueue(free, { kind: "image_generation" })).rejects.toMatchObject({ reason: "unavailable" });
      expect(await getDb().select().from(generationJobs).where(eq(generationJobs.workspaceId, free))).toHaveLength(1);
      await activate(free);
      const videos = await Promise.allSettled(Array.from({ length: 5 }, () => enqueue(free, { seconds: 1 })));
      expect(videos.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
    });
  });

  describe("workspace isolation", () => {
    it("never spends, settles or shows the credits of another workspace", async () => {
      const [mine, other] = [await createWorkspace(), await createWorkspace()];
      await activate(other, "pro");
      const reference = await hold(mine);
      await settleCredits({ workspaceId: other, reference, charge: false });
      expect(await balance(mine)).toEqual({ allowance: 4, extra: 0 });
      // The same ID in another workspace is another charge.
      await hold(other, { reference });
      expect(await balance(other)).toEqual({ allowance: 199, extra: 0 });
      await expect(hold(mine, { kind: "video", videoSeconds: 1 })).rejects.toMatchObject({ reason: "not_in_plan" });
      await settleCredits({ workspaceId: mine, reference, charge: false });
      expect(await balance(mine)).toEqual({ allowance: 5, extra: 0 });
      expect(await balance(other)).toEqual({ allowance: 199, extra: 0 });
    });

    it("removes billing records with the workspace", async () => {
      const workspaceId = await createWorkspace();
      await activate(workspaceId);
      await hold(workspaceId);
      await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
      expect([await charges(workspaceId), await ledger(workspaceId), await events(workspaceId)]).toEqual([[], [], []]);
    });
  });

  describe("storage", () => {
    it("follows the plan, keeps files after a downgrade and refuses new ones", async () => {
      const workspaceId = await createWorkspace();
      const GB = 1024 ** 3;
      const upload = (sizeBytes: number) => { const id = randomUUID(); return reserveVideoUpload({ id, workspaceId, storageKey: `k/${id}`, originalFileName: "a.mp4", contentType: "video/mp4", sizeBytes }); };
      expect(await upload(1.5 * GB)).toBe("storage_full");
      await activate(workspaceId);
      expect(await upload(1.5 * GB)).toBe("reserved");
      expect(await isVideoStorageFull(workspaceId)).toBe(false);
      await change(workspaceId, { action: "end" });
      expect(await isVideoStorageFull(workspaceId)).toBe(true);
      expect(await upload(1)).toBe("storage_full");
      expect(await storageLimit(workspaceId, "sceneFiles", 123)).toBe(GB);
    });
  });

  describe("while billing is off", () => {
    beforeEach(() => { vi.stubEnv("BILLING_ENABLED", ""); });

    it("works as before plans existed", async () => {
      const workspaceId = await createWorkspace();
      for (let index = 0; index < 6; index += 1) await generate(workspaceId);
      const { enqueue, run } = jobs();
      const job = await enqueue(workspaceId);
      await run(workspaceId, job.id);
      expect(await storageLimit(workspaceId, "videos", 123)).toBe(123);
      expect(await charges(workspaceId)).toHaveLength(0);
      expect(await getDb().select().from(creditAccounts).where(eq(creditAccounts.workspaceId, workspaceId))).toHaveLength(0);
    });

    it("still returns credits held before it was switched off", async () => {
      const workspaceId = await createWorkspace();
      vi.stubEnv("BILLING_ENABLED", "true");
      const reference = await hold(workspaceId);
      vi.stubEnv("BILLING_ENABLED", "");
      await settleCredits({ workspaceId, reference, charge: false });
      expect((await getDb().select().from(creditCharges).where(and(eq(creditCharges.workspaceId, workspaceId), eq(creditCharges.reference, reference))))[0].status).toBe("refunded");
    });

    it("needs no billing tables, so it can be deployed before migration 0009", async () => {
      const workspaceId = await createWorkspace();
      const rename = (from: string, to: string) => getDb().execute(sql.raw(`alter table ${from} rename to ${to}`));
      const tables = ["credit_charges", "credit_ledger", "credit_accounts", "subscriptions", "billing_events"];
      for (const table of tables) await rename(table, `hidden_${table}`);
      try {
        await generate(workspaceId);
        await listGenerationRuns(workspaceId);
        const { enqueue, run } = jobs();
        const job = await enqueue(workspaceId);
        expect(await run(workspaceId, job.id)).toBe("finished");
        const [stored] = await getDb().select().from(generationJobs).where(eq(generationJobs.id, job.id));
        expect(stored.settledAt).not.toBeNull();
        expect(await isVideoStorageFull(workspaceId)).toBe(false);
      } finally {
        for (const table of tables) await rename(`hidden_${table}`, table);
      }
    });
  });
});
