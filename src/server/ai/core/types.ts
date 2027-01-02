import type { z } from "zod";

/** Provider-independent contract. Nothing here may name a vendor or a model. */
export type Capability = "structured-text" | "image-generation" | "video-generation" | "audio-generation" | "speech-to-text" | "avatar";
export type Modality = "text" | "image" | "audio" | "video";

export const TASK_CAPABILITIES = {
  structured_text: "structured-text",
  idea_generation: "structured-text",
  content_caption: "structured-text",
  content_carousel: "structured-text",
  content_reel_script: "structured-text",
  content_story: "structured-text",
  content_section: "structured-text",
  story_series: "structured-text",
  story_episode: "structured-text",
  autopilot_plan: "structured-text",
  autopilot_script: "structured-text",
  image_generation: "image-generation",
  video_generation: "video-generation",
  audio_generation: "audio-generation",
  avatar_generation: "avatar",
} as const satisfies Record<string, Capability>;
export type TaskType = keyof typeof TASK_CAPABILITIES;

/** Everything a provider can bill by. Absent means zero. */
export const USAGE_UNITS = ["inputTokens", "outputTokens", "images", "audioSeconds", "videoSeconds", "characters"] as const;
export type UsageUnit = (typeof USAGE_UNITS)[number];
export type UsageUnits = Partial<Record<UsageUnit, number>>;

export type CallUsage =
  /** The provider reported what was used. */
  | { kind: "actual"; units: UsageUnits }
  /** The provider rejected the request, which is not billed: the reservation is released. */
  | { kind: "none" }
  /** Timeout or unreadable answer: it may have been billed, so the reservation stands. */
  | { kind: "unknown" };

export type UsageMeter = {
  /**
   * Holds the worst-case cost before a paid call. `operationKey` names the call
   * within its run; reserving the same one twice is refused.
   */
  reserve(call: { provider: string; model: string; bound: UsageUnits; operationKey?: string }): Promise<(usage: CallUsage) => Promise<void>>;
};

export type ProviderRole = "primary" | "fallback";

export type StructuredRequest<T> = {
  system: string;
  prompt: string;
  /** Structural validation of the answer. Semantic quality is evaluated separately. */
  schema: z.ZodType<T>;
  correlationId: string;
  model: string;
  providerRole: ProviderRole;
  deadlineAt: number;
  maxOutputTokens: number;
  meter?: UsageMeter;
};
export type StructuredResult<T> = { data: T; model: string; latencyMs: number; modelVersion?: string };

/** For services that run as background jobs (video, speech, avatar). */
export type OperationState<O> =
  | { status: "running" }
  | { status: "succeeded"; output: O; units: UsageUnits }
  | { status: "failed"; errorCategory: string; billed: boolean };
export type AsyncOperations<I = unknown, O = unknown> = {
  /** Validates untrusted input before anything is stored or paid for. */
  inputSchema: z.ZodType<I>;
  /** The most this request can bill; reserved before the provider is called. */
  maxUnits(model: string, input: I): UsageUnits;
  /**
   * True only if the provider itself returns the same operation for a repeated
   * `idempotencyKey`. Otherwise a start with an unknown outcome is never repeated.
   */
  idempotentStart: boolean;
  /** True if an HTTP error, 5xx included, always means nothing was started or billed, so the start may be repeated. */
  httpErrorsAreUnbilled?: boolean;
  /** Throw `AiProviderError`; a 4xx `httpStatus` or the stage `not_sent` means nothing was started. `idempotencyKey` is the job's ID. */
  start(request: { model: string; input: I; workspaceId: string; idempotencyKey: string; correlationId: string }): Promise<{ operationId: string }>;
  check(request: { model: string; operationId: string; input: I; correlationId: string }): Promise<OperationState<O>>;
  /** `billed: false` only when the provider confirms there is no charge. */
  cancel?(request: { model: string; operationId: string; correlationId: string }): Promise<{ billed: boolean }>;
  /**
   * Copies a finished output (provider URLs expire) into our own storage and
   * returns what the job keeps. Must be safe to repeat for the same job.
   */
  persist?(request: { workspaceId: string; jobId: string; model: string; input: I; output: O; correlationId: string }): Promise<unknown>;
};

export type ProviderAdapter = {
  id: string;
  capabilities: readonly Capability[];
  generateStructured?<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
  operations?: AsyncOperations;
};
