import { AiProviderError } from "./core/errors";
import { operationalLimit } from "./operational-limits";

/**
 * Stops calling a model that keeps failing, so requests go to the fallback or
 * fail at once instead of waiting through retries. Held in process memory: each
 * server instance learns on its own and a restart forgets.
 */
type Circuit = { failures: number; openUntil: number };
const circuits = new Map<string, Circuit>();

/** Problems with the key or the billing account: trying again soon cannot help. */
const ACCOUNT_STATUS = new Set([401, 402, 403]);

/** Whether an error says something about the provider, not about this one request. */
export const isProviderOutage = (error: unknown): error is AiProviderError =>
  error instanceof AiProviderError && (
    error.stage === "transport" || error.stage === "deadline" ||
    (error.stage === "provider_http" && error.httpStatus !== undefined && (ACCOUNT_STATUS.has(error.httpStatus) || error.httpStatus === 429 || error.httpStatus >= 500)));

/** False while open. After the cooldown one caller is let through to test the model. */
export function allowCall(key: string, now = Date.now()): boolean {
  const circuit = circuits.get(key);
  if (!circuit?.openUntil) return true;
  if (circuit.openUntil > now) return false;
  circuit.openUntil = now + operationalLimit("AI_CIRCUIT_COOLDOWN_MS");
  return true;
}

export function recordSuccess(key: string): void {
  circuits.delete(key);
}

/** Returns true when this failure leaves the circuit open. */
export function recordFailure(key: string, error: unknown, now = Date.now()): boolean {
  const threshold = operationalLimit("AI_CIRCUIT_FAILURES");
  if (!isProviderOutage(error)) {
    // The model answered, however unhelpfully, so it is up again.
    if (error instanceof AiProviderError && error.httpStatus !== undefined) circuits.delete(key);
    return false;
  }
  // 0 turns the breaker off.
  if (!threshold) return false;
  const circuit = circuits.get(key) ?? { failures: 0, openUntil: 0 };
  circuit.failures = error.httpStatus !== undefined && ACCOUNT_STATUS.has(error.httpStatus) ? threshold : circuit.failures + 1;
  if (circuit.failures >= threshold) circuit.openUntil = now + operationalLimit("AI_CIRCUIT_COOLDOWN_MS");
  circuits.set(key, circuit);
  return circuit.openUntil > now;
}

export function resetCircuits(): void {
  circuits.clear();
}
