import type { Capability, Modality, UsageUnit } from "./core/types";
import { readVideoConfig } from "./video-config";

/** USD per million tokens for `input`/`output`; USD per unit for the rest. */
export type PriceSheet = { input?: number; output?: number; image?: number; audioSecond?: number; videoSecond?: number; character?: number };
export const PRICE_FIELDS: Record<UsageUnit, keyof PriceSheet> = { inputTokens: "input", outputTokens: "output", images: "image", audioSeconds: "audioSecond", videoSeconds: "videoSecond", characters: "character" };

export type ModelDefinition = {
  provider: string;
  modelId: string;
  capabilities: readonly Capability[];
  inputs: readonly Modality[];
  outputs: readonly Modality[];
  /** What this application asks of the model, not the vendor's published maximum. */
  limits: { maxOutputTokens?: number };
  /** Higher is preferred. Null when nobody has ranked it. */
  qualityRank: number | null;
  /** List prices change, so AI_MODEL_PRICES is the source; this is an optional default. */
  pricing?: PriceSheet;
  status: "available" | "disabled";
};

const textModel = (provider: string, modelId: string, qualityRank: number | null): ModelDefinition => ({
  provider, modelId, qualityRank, capabilities: ["structured-text"], inputs: ["text"], outputs: ["text"], limits: { maxOutputTokens: 8192 }, status: "available",
});

/** The only place model names appear. Past runs store their own names, so editing this is safe. */
export const MODEL_CATALOG: readonly ModelDefinition[] = [
  textModel("gemini", "gemini-3.8-flash", 100),
  textModel("gemini", "gemini-3.6-flash", 90),
  { provider: "gemini", modelId: "gemini-3.8-flash-tts", qualityRank: 1, capabilities: ["audio-generation"], inputs: ["text"], outputs: ["audio"], limits: {}, status: "available" },
];

const videoModel = (modelId: string, qualityRank: number, inputs: readonly Modality[]): ModelDefinition => ({
  provider: "fal", modelId, qualityRank, capabilities: ["video-generation"], inputs, outputs: ["video"], limits: {}, status: "available",
});

/**
 * The fixed Gemini models plus the video endpoints the operator configured. Video
 * model names live in the environment, so none is assumed here.
 */
export function modelCatalog(env: Record<string, string | undefined> = process.env): readonly ModelDefinition[] {
  const read = env.FAL_KEY?.trim() ? readVideoConfig(env) : undefined;
  if (!read || !("config" in read)) return MODEL_CATALOG;
  const { model, imageModel } = read.config;
  const video = imageModel === model ? [videoModel(model, 2, ["text", "image"])] : [videoModel(model, 2, ["text"]), ...(imageModel ? [videoModel(imageModel, 1, ["image"])] : [])];
  return [...MODEL_CATALOG, ...video];
}

export const modelKey = (model: Pick<ModelDefinition, "provider" | "modelId">) => `${model.provider}:${model.modelId}`;

/** A model named by the operator that is not in the catalog is taken to be a text model of that provider. */
export function findOrDeclare(catalog: readonly ModelDefinition[], provider: string, modelId: string): ModelDefinition {
  return catalog.find((model) => model.provider === provider && model.modelId === modelId) ?? textModel(provider, modelId, null);
}
