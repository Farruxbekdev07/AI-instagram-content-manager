import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gte, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { isMissingTable } from "@/server/db/errors";
import { aiUsage, aiUsageUnits } from "@/server/db/schema";
import { logger } from "@/server/logger";
import { USAGE_UNITS, type CallUsage, type UsageMeter, type UsageUnit, type UsageUnits } from "./core/types";
import { formatPriceMicros, parsePriceMicros, toFixedInteger, toQuantity, totalMicros } from "./money";
import { MODEL_CATALOG, PRICE_FIELDS, type ModelDefinition, type PriceSheet } from "./model-registry";
import { planRoute } from "./routing";

export type { CallUsage, UsageMeter };

const TOKEN_UNITS: readonly UsageUnit[] = ["inputTokens", "outputTokens"];

/** Thrown before a paid provider call when it must not be made. */
export class AiBudgetError extends Error {
  constructor(readonly reason: "exhausted" | "workspace_exhausted" | "misconfigured") {
    super("AI generation is temporarily unavailable.");
    this.name = "AiBudgetError";
  }
}

/** The same call was reserved before; it must not be billed twice. */
export class AiDuplicateUsageError extends Error {
  constructor() {
    super("This provider call was already reserved.");
    this.name = "AiDuplicateUsageError";
  }
}

// A zero price would make every call look free and never reach a limit.
const price = z.number().finite().positive().optional();
const pricesSchema = z.record(z.string(), z.object({ input: price, output: price, image: price, audioSecond: price, videoSecond: price, character: price }).strict());
const budgetSchema = z.coerce.number().nonnegative().finite();
const day = 24 * 60 * 60 * 1000;
const windows = [
  { env: "AI_GLOBAL_DAILY_BUDGET_USD", scope: "global", ms: day },
  { env: "AI_GLOBAL_MONTHLY_BUDGET_USD", scope: "global", ms: 30 * day },
  { env: "AI_WORKSPACE_DAILY_BUDGET_USD", scope: "workspace", ms: day },
  { env: "AI_WORKSPACE_MONTHLY_BUDGET_USD", scope: "workspace", ms: 30 * day },
] as const;

/**
 * Everywhere but local development and tests, all four limits must be set. An
 * environment that does not say what it is counts as production.
 */
const budgetsRequired = () => !["development", "test"].includes(process.env.NODE_ENV ?? "");

/** Server environment only; there is intentionally no runtime endpoint to change it. */
function readBudgets() {
  const required = budgetsRequired();
  const limits: Array<{ scope: "global" | "workspace"; ms: number; micros: number }> = [];
  const problems: string[] = [];
  for (const { env, scope, ms } of windows) {
    const raw = process.env[env]?.trim();
    if (!raw) {
      if (required) problems.push(env);
      continue;
    }
    const usd = budgetSchema.safeParse(raw);
    // An unreadable limit must not silently mean "no limit".
    if (!usd.success) problems.push(env);
    // Rounded down: a limit is never read as larger than written. 0 stops generation.
    else limits.push({ scope, ms, micros: Number(toFixedInteger(usd.data, 6, "down")) });
  }
  return { limits, problems, enforced: required || limits.length > 0 || problems.length > 0 };
}

/** Prices come from AI_MODEL_PRICES; one bad entry rejects the whole value. */
function readPrices(): { prices: z.infer<typeof pricesSchema>; invalid: boolean } {
  const raw = process.env.AI_MODEL_PRICES?.trim();
  if (!raw) return { prices: {}, invalid: false };
  try {
    return { prices: pricesSchema.parse(JSON.parse(raw)), invalid: false };
  } catch {
    logger.warn("ai_prices_invalid");
    return { prices: {}, invalid: true };
  }
}

/** The primary and, unless disabled, the fallback text model. */
function enabledTextModels(): ModelDefinition[] {
  try {
    return planRoute("structured_text").models;
  } catch {
    return [];
  }
}

const priceSetting = (model: string) => `AI_MODEL_PRICES:${model.slice(0, 60)}`;

/**
 * Every enabled text model needs both token prices, so a missing fallback price
 * is found now and not in the middle of an outage.
 */
function checkConfig() {
  const budgets = readBudgets();
  const { prices, invalid } = readPrices();
  const models = enabledTextModels();
  const unpriced = !budgets.enforced ? [] : models
    .filter(({ provider, modelId }) => {
      const sheet = priceSheet(prices, provider, modelId);
      return sheet?.input === undefined || sheet.output === undefined;
    })
    .map(({ modelId }) => priceSetting(modelId));
  const general = [...budgets.problems, ...(invalid && budgets.enforced ? ["AI_MODEL_PRICES"] : [])];
  return { ...budgets, prices, models, unpriced, general };
}

/** Whether a price is configured for this unit of a model. */
export function hasUnitPrice(model: string, unit: UsageUnit): boolean {
  return readPrices().prices[model]?.[PRICE_FIELDS[unit]] !== undefined;
}

/** Run at server start, so a bad deployment is visible before the first request. */
export function reportAiConfig(): string[] {
  const { general, unpriced, models } = checkConfig();
  const problems = [...general, ...unpriced, ...(models.length ? [] : ["AI_MODEL"])];
  if (problems.length) logger.error("ai_config_invalid", undefined, { settings: problems.join(",") });
  return problems;
}

function misconfigured(setting: string) {
  logger.error("ai_budget_misconfigured", undefined, { setting });
  return new AiBudgetError("misconfigured");
}

function priceSheet(prices: Record<string, PriceSheet>, provider: string, model: string): PriceSheet | undefined {
  return prices[model] ?? MODEL_CATALOG.find((entry) => entry.provider === provider && entry.modelId === model)?.pricing;
}

/**
 * Micro-dollars for one unit, in millionths. Token prices are configured per
 * million, so their USD figure already is micro-dollars per token.
 */
function unitPrice(sheet: PriceSheet | undefined, unit: UsageUnit): bigint | undefined {
  const value = sheet?.[PRICE_FIELDS[unit]];
  if (value === undefined) return undefined;
  return toFixedInteger(value, TOKEN_UNITS.includes(unit) ? 6 : 12);
}

const used = (units: UsageUnits) => USAGE_UNITS.filter((unit) => (units[unit] ?? 0) > 0);

/** Null when any used unit has no price: a partial sum would understate the cost. */
function costOf(units: UsageUnits, priceOf: (unit: UsageUnit) => bigint | undefined): number | null {
  const lines = [];
  for (const unit of used(units)) {
    const price = priceOf(unit);
    if (price === undefined) return null;
    lines.push({ quantity: toQuantity(units[unit]!), price });
  }
  return totalMicros(lines);
}

/** Stored form of a unit price: exact decimal text, or null when unpriced. */
const storedPrice = (price: bigint | undefined) => (price === undefined ? null : formatPriceMicros(price));

/** A stable ID for one provider call, so the primary key refuses a second reservation. */
export function reservationId(workspaceId: string, runId: string, operationKey: string): string {
  const hex = createHash("sha256").update(JSON.stringify([workspaceId, runId, operationKey])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const errorCode = (error: unknown) => (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;

async function storedUnits(usageId: string) {
  try {
    return await getDb().select().from(aiUsageUnits).where(eq(aiUsageUnits.usageId, usageId));
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    return [];
  }
}

/**
 * Turns a reservation into its final cost: the reported usage, zero (release), or
 * the reservation itself when the outcome is unknown. Only the first call for a
 * reservation has any effect, so repeated callbacks cannot bill twice.
 */
export async function settleUsage({ workspaceId, id, usage }: { workspaceId: string; id: string; usage: CallUsage }): Promise<{ applied: boolean; costMicros: number | null }> {
  const [row] = await getDb().select().from(aiUsage).where(and(eq(aiUsage.workspaceId, workspaceId), eq(aiUsage.id, id))).limit(1);
  if (!row) return { applied: false, costMicros: null };
  const units = usage.kind === "actual" ? usage.units : {};
  const reservedUnits = usage.kind === "unknown" ? [] : await storedUnits(id);
  // Releasing and keeping a reservation must work even if the price settings have since broken.
  const sheet = usage.kind === "actual" ? priceSheet(readPrices().prices, row.provider, row.model) : undefined;
  // Unit prices fixed at reservation time win over today's configuration.
  const priceOf = (unit: UsageUnit) => {
    const reserved = reservedUnits.find((item) => item.unit === unit)?.unitPriceMicros;
    return reserved == null ? unitPrice(sheet, unit) : parsePriceMicros(reserved);
  };
  const computed = usage.kind === "actual" ? costOf(units, priceOf) : usage.kind === "none" ? 0 : row.costMicros;
  // The reservation is meant to be an upper bound; say so if a provider broke it.
  if (usage.kind === "actual" && row.costMicros !== null && computed !== null && computed > row.costMicros) {
    logger.warn("ai_usage_exceeded_reservation", { workspaceId, provider: row.provider, model: row.model, reservedMicros: row.costMicros, costMicros: computed });
  }
  // Usage that cannot be priced keeps the reservation counted.
  const costMicros = computed ?? row.costMicros;
  const applied = await getDb().update(aiUsage)
    .set({
      ...(usage.kind === "actual" ? { inputTokens: units.inputTokens ?? 0, outputTokens: units.outputTokens ?? 0 } : {}),
      costMicros,
      outcome: usage.kind === "actual" ? "billed" : usage.kind === "none" ? "not_billed" : "assumed_billed",
    })
    .where(and(eq(aiUsage.workspaceId, workspaceId), eq(aiUsage.id, id), eq(aiUsage.outcome, "reserved")))
    .returning({ id: aiUsage.id });
  // Unit rows follow the outcome: actual quantities, or zero after a release.
  const changed = [...new Set([...reservedUnits.map((item) => item.unit as UsageUnit), ...used(units).filter((unit) => !TOKEN_UNITS.includes(unit))])];
  if (applied.length && changed.length) {
    try {
      for (const unit of changed) {
        const quantity = units[unit] ?? 0;
        await getDb().insert(aiUsageUnits).values({ usageId: id, unit, quantity, unitPriceMicros: storedPrice(priceOf(unit)) })
          .onConflictDoUpdate({ target: [aiUsageUnits.usageId, aiUsageUnits.unit], set: { quantity } });
      }
    } catch (error) {
      if (!isMissingTable(error)) throw error;
      logger.warn("ai_usage_units_table_missing");
    }
  }
  return { applied: applied.length > 0, costMicros };
}

/** Records what each provider call costs and enforces the spending limits. */
export function createUsageMeter({ workspaceId, runId }: { workspaceId: string; runId: string }) {
  const totals = { inputTokens: 0, outputTokens: 0, costMicros: 0, priced: false };

  const meter: UsageMeter = {
    async reserve({ provider, model, bound, operationKey }) {
      const { limits, prices, enforced, general, unpriced, models } = checkConfig();
      if (general.length) throw misconfigured(general[0]);
      if (unpriced.length && models.some((entry) => entry.provider === provider)) throw misconfigured(unpriced[0]);
      const sheet = priceSheet(prices, provider, model);
      const reserved = costOf(bound, (unit) => unitPrice(sheet, unit));
      if (enforced && (reserved === null || !used(bound).length)) throw misconfigured(priceSetting(model));
      const id = operationKey ? reservationId(workspaceId, runId, operationKey) : randomUUID();
      const row = { id, workspaceId, runId, provider, model, costMicros: reserved };
      const extra = used(bound).filter((unit) => !TOKEN_UNITS.includes(unit))
        .map((unit) => ({ usageId: id, unit, quantity: bound[unit]!, unitPriceMicros: storedPrice(unitPrice(sheet, unit)) }));

      try {
        await getDb().transaction(async (tx) => {
          if (limits.length) {
            // One lock for the whole installation: check and reservation are atomic for every limit.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai:global-budget', 0))`);
            for (const limit of limits) {
              const [spent] = await tx.select({ micros: sum(aiUsage.costMicros) }).from(aiUsage)
                .where(and(gte(aiUsage.createdAt, new Date(Date.now() - limit.ms)), limit.scope === "workspace" ? eq(aiUsage.workspaceId, workspaceId) : undefined));
              if (Number(spent.micros ?? 0) + (reserved ?? 0) > limit.micros) {
                logger.error("ai_budget_exhausted", undefined, { windowHours: limit.ms / 3_600_000, scope: limit.scope, workspaceId });
                throw new AiBudgetError(limit.scope === "workspace" ? "workspace_exhausted" : "exhausted");
              }
            }
          }
          await tx.insert(aiUsage).values(row);
          if (extra.length) await tx.insert(aiUsageUnits).values(extra);
        });
      } catch (error) {
        if (errorCode(error) === "23505") throw new AiDuplicateUsageError();
        if (!isMissingTable(error)) throw error;
        if (limits.length) throw misconfigured("ai_usage_table_missing");
        logger.warn("ai_usage_table_missing");
        return async () => undefined;
      }

      return async (usage) => {
        try {
          const { applied, costMicros } = await settleUsage({ workspaceId, id, usage });
          if (!applied) return;
          if (usage.kind === "actual") {
            totals.inputTokens += usage.units.inputTokens ?? 0;
            totals.outputTokens += usage.units.outputTokens ?? 0;
          }
          if (costMicros !== null) { totals.costMicros += costMicros; totals.priced = true; }
        } catch (error) {
          // The reservation stays counted, which errs on the side of the limit.
          logger.error("ai_usage_settle_failed", error, { runId });
        }
      };
    },
  };

  return {
    meter,
    /** Values for the run's own record. */
    summary: () => ({ inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, estimatedCost: totals.priced ? (totals.costMicros / 1_000_000).toFixed(6) : null }),
  };
}
