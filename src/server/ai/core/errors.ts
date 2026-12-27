/** Provider-independent failure. `retryable` and `fallbackEligible` drive routing. */
export class AiProviderError extends Error {
  constructor(input: { message: string; correlationId: string; stage: string; retryable?: boolean; httpStatus?: number; providerCode?: string; providerStatus?: string; modelId?: string; providerRole?: "primary" | "fallback"; attempt?: number; durationMs?: number; fallbackEligible?: boolean }) {
    super(input.message);
    this.fallbackEligible = input.fallbackEligible ?? false;
    this.name = "AiProviderError";
    this.correlationId = input.correlationId;
    this.stage = input.stage;
    this.retryable = input.retryable ?? false;
    this.httpStatus = input.httpStatus;
    this.providerCode = input.providerCode;
    this.providerStatus = input.providerStatus;
    this.modelId = input.modelId;
    this.providerRole = input.providerRole;
    this.attempt = input.attempt;
    this.durationMs = input.durationMs;
  }
  readonly correlationId: string;
  readonly stage: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  readonly providerStatus?: string;
  readonly modelId?: string;
  readonly providerRole?: "primary" | "fallback";
  readonly attempt?: number;
  readonly durationMs?: number;
  /** The model answered unusably; another model may do better. */
  readonly fallbackEligible: boolean;
}
