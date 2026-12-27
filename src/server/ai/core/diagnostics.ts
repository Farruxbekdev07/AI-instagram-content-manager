/** Callers pass identifiers and fixed messages only: never prompts, outputs or keys. */
export function logSafeDiagnostic(details: Record<string, unknown>) {
  console.error("[ai-generation]", JSON.stringify(details));
}
