import { TASK_CAPABILITIES, type TaskType } from "./core/types";
import { findOrDeclare, modelCatalog, modelKey, type ModelDefinition } from "./model-registry";

export type ModelSelection = { modelKey: string; allowFallback?: boolean };
export type RoutePlan = { mode: "auto" | "explicit"; reason: string; models: ModelDefinition[] };

export class AiRoutingError extends Error {
  constructor(message: string) { super(message); this.name = "AiRoutingError"; }
}

/**
 * Quality first: the best ranked capable model, then the next one as fallback.
 * The operator may override either; an explicit selection is never substituted
 * unless the caller allows it.
 */
export function planRoute(task: TaskType, options: { selection?: ModelSelection; catalog?: readonly ModelDefinition[]; env?: Record<string, string | undefined> } = {}): RoutePlan {
  const { selection, env = process.env } = options;
  const catalog = options.catalog ?? modelCatalog(env);
  const capability = TASK_CAPABILITIES[task];
  // AI_PROVIDER, AI_MODEL and AI_FALLBACK_MODEL configure text generation only.
  const text = capability === "structured-text";
  const provider = (text && env.AI_PROVIDER?.trim()) || undefined;
  const usable = (model: ModelDefinition) => model.status === "available" && model.capabilities.includes(capability) && (!provider || model.provider === provider);
  const ranked = catalog.filter(usable).sort((a, b) => (b.qualityRank ?? 0) - (a.qualityRank ?? 0));
  const named = (modelId: string | undefined, providerId: string | undefined) => (modelId && providerId ? findOrDeclare(catalog, providerId, modelId) : undefined);

  if (selection) {
    // Only catalog entries can be asked for, so a caller cannot name an arbitrary model.
    const chosen = ranked.find((model) => modelKey(model) === selection.modelKey);
    if (!chosen) throw new AiRoutingError("The selected model is not available for this task.");
    const fallback = selection.allowFallback ? ranked.find((model) => model !== chosen) : undefined;
    return { mode: "explicit", reason: "caller_selected", models: fallback ? [chosen, fallback] : [chosen] };
  }

  const operatorProvider = provider ?? ranked[0]?.provider;
  const configured = text ? env.AI_MODEL?.trim() : undefined;
  const primary = named(configured, operatorProvider) ?? ranked[0];
  if (!primary || !usable(primary)) throw new AiRoutingError("No model is available for this task.");
  const fallbackName = text ? env.AI_FALLBACK_MODEL?.trim() : undefined;
  const fallback = fallbackName === "none" ? undefined : named(fallbackName, operatorProvider)
    // The second ranked model, or the best one when the operator already runs the second.
    ?? [ranked[1], ranked[0]].find((model) => model && modelKey(model) !== modelKey(primary));
  const models = fallback && modelKey(fallback) !== modelKey(primary) ? [primary, fallback] : [primary];
  return { mode: "auto", reason: configured ? "operator_configured" : "quality_rank", models };
}
