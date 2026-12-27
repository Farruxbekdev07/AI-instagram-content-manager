/**
 * Semantic quality, kept apart from structural validation (the output schema).
 * No evaluator is shipped yet, so runs are recorded as not evaluated: no score
 * is ever invented.
 */
export type Evaluator<T = unknown> = {
  id: string;
  version: string;
  method: "heuristic" | "model" | "human";
  /** `score` is 0 to 1. */
  evaluate(output: T, context: { taskType: string; language: string }): Promise<{ score: number; notes?: string }>;
};

export type QualityRecord =
  | { semantic: "not_evaluated" }
  | { semantic: "evaluated"; results: Array<{ id: string; version: string; method: Evaluator["method"]; score: number; notes?: string }> };

/** An evaluator that fails or answers out of range is left out; it never fails the generation. */
export async function evaluateOutput<T>(evaluators: ReadonlyArray<Evaluator<T>>, output: T, context: { taskType: string; language: string }): Promise<QualityRecord> {
  const settled = await Promise.allSettled(evaluators.map(async ({ id, version, method, evaluate }) => ({ id, version, method, ...(await evaluate(output, context)) })));
  const results = settled.flatMap((item) => (item.status === "fulfilled" && item.value.score >= 0 && item.value.score <= 1 ? [item.value] : []));
  return results.length ? { semantic: "evaluated", results } : { semantic: "not_evaluated" };
}
