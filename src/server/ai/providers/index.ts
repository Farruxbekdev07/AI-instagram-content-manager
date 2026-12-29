import type { ProviderAdapter } from "../core/types";
import { falAdapter } from "./fal";
import { geminiAdapter } from "./gemini";

/** Registered providers. Text runs through `generateStructured`, long jobs through `operations`. */
export const ADAPTERS: Record<string, ProviderAdapter> = { [geminiAdapter.id]: geminiAdapter, [falAdapter.id]: falAdapter };
