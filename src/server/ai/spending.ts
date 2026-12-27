import "server-only";
import { and, eq, gte, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { isMissingTable } from "@/server/db/errors";
import { aiUsage } from "@/server/db/schema";
import { logger } from "@/server/logger";

/** Thrown before a paid provider call when it must not be made. */
export class AiBudgetError extends Error {
  constructor(readonly reason: "exhausted" | "misconfigured") {
    super("AI generation is temporarily unavailable.");
    this.name = "AiBudgetError";
  }
}

export type CallUsage =
  /** The provider reported token counts. */
  | { kind: "actual"; inputTokens: number; outputTokens: number }
  /** The provider rejected the request, which is not billed. */
  | { kind: "none" }
  /** Timeout or unreadable answer: it may have been billed, so the reservation stands. */
  | { kind: "unknown" };

export type UsageMeter = {
  reserve(call: { model: string; inputTokenBound: number; maxOutputTokens: number }): Promise<(usage: CallUsage) => Promise<void>>;
};

const pricesSchema = z.record(z.string(), z.object({ input: z.number().nonnegative(), output: z.number().nonnegative() }));
const budgetSchema = z.coerce.number().nonnegative().finite();
const windows = [
  { env: "AI_GLOBAL_DAILY_BUDGET_USD", ms: 24 * 60 * 60 * 1000 },
  { env: "AI_GLOBAL_MONTHLY_BUDGET_USD", ms: 30 * 24 * 60 * 60 * 1000 },
] as const;

/** Server environment only; there is intentionally no runtime endpoint to change it. */
function spendingConfig() {
  const limits = windows.flatMap(({ env, ms }) => {
    const raw = process.env[env]?.trim();
    if (!raw) return [];
    const usd = budgetSchema.safeParse(raw);
    // An unreadable limit must not silently mean "no limit".
    if (!usd.success) throw misconfigured(env);
    return [{ ms, micros: Math.floor(usd.data * 1_000_000) }];
  });
  const raw = process.env.AI_MODEL_PRICES?.trim();
  let prices: z.infer<typeof pricesSchema> = {};
  if (raw) {
    try {
      prices = pricesSchema.parse(JSON.parse(raw));
    } catch {
      if (limits.length) throw misconfigured("AI_MODEL_PRICES");
      logger.warn("ai_prices_invalid");
    }
  }
  return { limits, prices };
}

function misconfigured(setting: string) {
  logger.error("ai_budget_misconfigured", undefined, { setting });
  return new AiBudgetError("misconfigured");
}

/** Records what each provider call costs and enforces the global limits. */
export function createUsageMeter({ workspaceId, runId }: { workspaceId: string; runId: string }) {
  const totals = { inputTokens: 0, outputTokens: 0, costMicros: 0, priced: false };

  const meter: UsageMeter = {
    async reserve({ model, inputTokenBound, maxOutputTokens }) {
      const { limits, prices } = spendingConfig();
      const price = prices[model];
      if (limits.length && !price) throw misconfigured(`AI_MODEL_PRICES:${model.slice(0, 60)}`);
      // Prices are USD per million tokens, so tokens x price is already in micro-dollars.
      const costOf = (input: number, output: number) => (price ? Math.ceil(input * price.input + output * price.output) : null);
      const reserved = costOf(inputTokenBound, maxOutputTokens);
      const row = { workspaceId, runId, provider: "gemini", model, costMicros: reserved };

      let id: string;
      try {
        if (!limits.length) {
          [{ id }] = await getDb().insert(aiUsage).values(row).returning({ id: aiUsage.id });
        } else {
          id = await getDb().transaction(async (tx) => {
            // One lock for the whole installation: check and reservation are atomic.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai:global-budget', 0))`);
            for (const limit of limits) {
              const [spent] = await tx.select({ micros: sum(aiUsage.costMicros) }).from(aiUsage).where(gte(aiUsage.createdAt, new Date(Date.now() - limit.ms)));
              if (Number(spent.micros ?? 0) + (reserved ?? 0) > limit.micros) {
                logger.error("ai_budget_exhausted", undefined, { windowHours: limit.ms / 3_600_000 });
                throw new AiBudgetError("exhausted");
              }
            }
            const [inserted] = await tx.insert(aiUsage).values(row).returning({ id: aiUsage.id });
            return inserted.id;
          });
        }
      } catch (error) {
        if (!isMissingTable(error)) throw error;
        if (limits.length) throw misconfigured("ai_usage_table_missing");
        logger.warn("ai_usage_table_missing");
        return async () => undefined;
      }

      return async (usage) => {
        const cost = usage.kind === "none" ? 0 : usage.kind === "actual" ? costOf(usage.inputTokens, usage.outputTokens) : reserved;
        const tokens = usage.kind === "actual" ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : {};
        totals.inputTokens += tokens.inputTokens ?? 0;
        totals.outputTokens += tokens.outputTokens ?? 0;
        if (cost !== null) { totals.costMicros += cost; totals.priced = true; }
        try {
          await getDb().update(aiUsage).set({ ...tokens, costMicros: cost, outcome: usage.kind === "actual" ? "billed" : usage.kind === "none" ? "not_billed" : "assumed_billed" })
            .where(and(eq(aiUsage.workspaceId, workspaceId), eq(aiUsage.id, id)));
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
