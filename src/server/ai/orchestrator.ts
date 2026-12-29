import "server-only";
import type { z } from "zod";
import { logger } from "@/server/logger";
import { allowCall, recordFailure, recordSuccess } from "./circuit-breaker";
import { logSafeDiagnostic } from "./core/diagnostics";
import { AiProviderError } from "./core/errors";
import type { ProviderAdapter, StructuredResult, TaskType, UsageMeter } from "./core/types";
import { generationDeadlineMs } from "./generation-limits";
import { modelKey, type ModelDefinition } from "./model-registry";
import { ADAPTERS } from "./providers";
import { planRoute, type ModelSelection, type RoutePlan } from "./routing";

const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
/** Share of the deadline the primary model may use, leaving the rest for the fallback. */
const PRIMARY_SHARE = 0.65;

/** What was decided, filled in as it happens so failed requests keep it too. Stored with the run. */
export type RoutingRecord = {
  mode: RoutePlan["mode"];
  reason: string;
  candidates: string[];
  selected: string;
  fallback: null | { from: string; to: string; errorStage: string; httpStatus?: number; downgrade: boolean | "unknown" };
};
export type OrchestratedResult<T> = StructuredResult<T> & { provider: string; routing: RoutingRecord };

const isDowngrade = (from: ModelDefinition, to: ModelDefinition) =>
  from.qualityRank === null || to.qualityRank === null ? "unknown" as const : to.qualityRank < from.qualityRank;

export async function generateJson<T>(input: {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  correlationId: string;
  task?: TaskType;
  selection?: ModelSelection;
  /** Pass the plan already recorded on the run; otherwise one is made here. */
  plan?: RoutePlan;
  maxOutputTokens?: number;
  meter?: UsageMeter;
  onRouting?: (record: RoutingRecord) => void;
  adapters?: Record<string, ProviderAdapter>;
}): Promise<OrchestratedResult<T>> {
  const adapters = input.adapters ?? ADAPTERS;
  const unsupported = () => new AiProviderError({ message: "The configured AI provider is not supported by this installation.", correlationId: input.correlationId, stage: "configuration" });
  if (!input.adapters && process.env.AI_PROVIDER && !adapters[process.env.AI_PROVIDER]) throw unsupported();
  const plan = input.plan ?? planRoute(input.task ?? "structured_text", { selection: input.selection });
  const { models } = plan;
  const record: RoutingRecord = { mode: plan.mode, reason: plan.reason, candidates: models.map(modelKey), selected: modelKey(models[0]), fallback: null };
  input.onRouting?.(record);
  logger.info("ai_route_planned", { correlationId: input.correlationId, mode: record.mode, reason: record.reason, selected: record.selected });

  const startedAt = Date.now();
  const budgetMs = generationDeadlineMs();
  let previousError: unknown;
  for (let index = 0; ; index += 1) {
    const model = models[index];
    const last = index === models.length - 1;
    const adapter = adapters[model.provider];
    if (!adapter?.generateStructured) throw unsupported();
    record.selected = modelKey(model);
    input.onRouting?.(record);
    if (!allowCall(modelKey(model))) {
      logger.warn("ai_circuit_open", { correlationId: input.correlationId, selected: modelKey(model) });
      if (last) throw previousError ?? new AiProviderError({ message: "AI is temporarily unavailable after repeated provider errors. Try again in a minute. Nothing was charged.", correlationId: input.correlationId, stage: "circuit_open", retryable: true, modelId: model.modelId });
      record.fallback = { from: modelKey(model), to: modelKey(models[index + 1]), errorStage: "circuit_open", downgrade: isDowngrade(model, models[index + 1]) };
      continue;
    }
    try {
      const result = await adapter.generateStructured({
        system: input.system, prompt: input.prompt, schema: input.schema, correlationId: input.correlationId, meter: input.meter,
        maxOutputTokens: Math.min(input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, model.limits.maxOutputTokens ?? Number.MAX_SAFE_INTEGER),
        model: model.modelId, providerRole: index === 0 ? "primary" : "fallback",
        deadlineAt: startedAt + (last ? budgetMs : Math.floor(budgetMs * PRIMARY_SHARE)),
      });
      recordSuccess(modelKey(model));
      if (index > 0) logSafeDiagnostic({ event: "provider_fallback_succeeded", correlationId: input.correlationId, modelId: result.model, providerRole: "fallback", primaryModel: models[0].modelId, durationMs: result.latencyMs });
      return { ...result, provider: model.provider, routing: record };
    } catch (error) {
      previousError = error;
      if (recordFailure(modelKey(model), error)) logger.warn("ai_circuit_opened", { correlationId: input.correlationId, selected: modelKey(model) });
      if (last || !(error instanceof AiProviderError) || !(error.retryable || error.fallbackEligible)) throw error;
      const next = models[index + 1];
      record.fallback = { from: modelKey(model), to: modelKey(next), errorStage: error.stage, ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}), downgrade: isDowngrade(model, next) };
      logSafeDiagnostic({ event: "provider_model_fallback", correlationId: input.correlationId, modelId: model.modelId, providerRole: "primary", fallbackModel: next.modelId, downgrade: record.fallback.downgrade, httpStatus: error.httpStatus, attempt: error.attempt, durationMs: error.durationMs, providerErrorMessage: error.message });
    }
  }
}
