import "server-only";
import { z } from "zod";
import { logger } from "../logger";

export const PLAN_IDS = ["free", "starter", "creator", "pro", "agency"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type ChargeKind = "text" | "voice" | "video";

const GB = 1024 ** 3;
const amount = z.number().int().nonnegative().max(1_000_000);
const planSchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** Credits per month. */
  credits: amount,
  /** Generations per month; 0 means the plan does not include them. */
  text: amount, voice: amount, video: amount,
  videoStorageGb: z.number().positive().max(10_000),
  sceneStorageGb: z.number().positive().max(10_000),
  /** Active brands. No built-in plan sets it, which means no limit. */
  brands: amount.optional(),
}).strict();
const costsSchema = z.object({ text: amount, voice: amount, videoSecond: amount }).strict();
export type Plan = z.infer<typeof planSchema> & { id: PlanId };

/**
 * Starting values, not a commercial decision: change them with BILLING_CONFIG.
 * They contain no prices in money; those belong to the payment integration.
 */
const DEFAULT_PLANS: Record<PlanId, z.infer<typeof planSchema>> = {
  free: { name: "Free", credits: 30, text: 30, voice: 5, video: 0, videoStorageGb: 1, sceneStorageGb: 0.25 },
  starter: { name: "Starter", credits: 300, text: 200, voice: 60, video: 5, videoStorageGb: 5, sceneStorageGb: 1 },
  creator: { name: "Creator", credits: 1_000, text: 600, voice: 200, video: 20, videoStorageGb: 20, sceneStorageGb: 5 },
  pro: { name: "Pro", credits: 3_000, text: 2_000, voice: 600, video: 60, videoStorageGb: 50, sceneStorageGb: 10 },
  agency: { name: "Agency", credits: 10_000, text: 6_000, voice: 2_000, video: 200, videoStorageGb: 200, sceneStorageGb: 50 },
};
const DEFAULT_COSTS: z.infer<typeof costsSchema> = { text: 1, voice: 3, videoSecond: 10 };

const overrideSchema = z.object({
  plans: z.partialRecord(z.enum(PLAN_IDS), planSchema.partial()).optional(),
  costs: costsSchema.partial().optional(),
}).strict();

const LIMIT_NAMES: Record<ChargeKind, string> = { text: "text generations", voice: "voice-overs", video: "videos" };
const MESSAGES = {
  insufficient_credits: () => "You do not have enough credits for this. Nothing was charged.",
  not_in_plan: (kind: ChargeKind) => `Your plan does not include ${LIMIT_NAMES[kind]}. Nothing was charged.`,
  limit_reached: (kind: ChargeKind) => `You used all ${LIMIT_NAMES[kind]} of your plan for this month. Nothing was charged.`,
  misconfigured: () => "Generation is temporarily unavailable. Nothing was charged.",
};

/** A generation the customer's plan does not allow. The message is for the customer. */
export class PlanLimitError extends Error {
  constructor(readonly reason: keyof typeof MESSAGES, kind: ChargeKind = "text") {
    super(MESSAGES[reason](kind));
    this.name = "PlanLimitError";
  }
}

/** Off by default: then nothing is charged and only the operator's limits apply, as before plans existed. */
export const billingEnabled = () => process.env.BILLING_ENABLED?.trim() === "true";

/** The defaults with BILLING_CONFIG on top. An unreadable value must not silently mean other limits. */
export function billingConfig(): { plans: Record<PlanId, Plan>; costs: z.infer<typeof costsSchema> } {
  const raw = process.env.BILLING_CONFIG?.trim();
  let override: z.infer<typeof overrideSchema> = {};
  if (raw) {
    try {
      override = overrideSchema.parse(JSON.parse(raw));
    } catch {
      logger.error("billing_config_invalid");
      throw new PlanLimitError("misconfigured");
    }
  }
  const plans = Object.fromEntries(PLAN_IDS.map((id) => [id, { ...DEFAULT_PLANS[id], ...override.plans?.[id], id }])) as Record<PlanId, Plan>;
  return { plans, costs: { ...DEFAULT_COSTS, ...override.costs } };
}

const price = z.number().int().positive().max(100_000_000);
const pricesSchema = z.object({
  /** So'm per month. */
  plans: z.partialRecord(z.enum(PLAN_IDS).exclude(["free"]), price).default({}),
  packs: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), credits: amount.positive(), price }).strict()).max(10)
    .refine((packs) => new Set(packs.map(({ id }) => id)).size === packs.length).default([]),
}).strict();
export type Prices = z.infer<typeof pricesSchema>;

/** What is for sale, from BILLING_PRICES. There are no built-in prices: what has none cannot be bought. */
export function billingPrices(): Prices {
  const raw = process.env.BILLING_PRICES?.trim();
  if (!raw) return { plans: {}, packs: [] };
  try {
    return pricesSchema.parse(JSON.parse(raw));
  } catch {
    logger.error("billing_prices_invalid");
    return { plans: {}, packs: [] };
  }
}

export const isPlanId = (value: string): value is PlanId => (PLAN_IDS as readonly string[]).includes(value);

export function planById(id: string): Plan {
  if (!isPlanId(id)) throw new PlanLimitError("misconfigured");
  return billingConfig().plans[id];
}

export const storageBytes = (plan: Plan) => ({ videos: Math.floor(plan.videoStorageGb * GB), sceneFiles: Math.floor(plan.sceneStorageGb * GB) });

/** Who may change plans and balances: sign-in IDs from the server environment. Nobody when unset. */
export function isBillingAdmin(user: { authSubject: string }): boolean {
  const admins = (process.env.BILLING_ADMIN_USER_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  return admins.includes(user.authSubject);
}
