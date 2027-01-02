import { z } from "zod";
import { CRITERIA, GOOD_SCORE, type CriterionId, type QualityReport } from "@/features/quality/report";

/**
 * Semantic quality, kept apart from structural validation (the output schema).
 * Evaluators are registered in content-generator.ts. Their results are advice:
 * nothing is changed or rejected because of a score, and none is ever invented.
 */
export type EvaluationContext = {
  taskType: string;
  language: string;
  /** What the content was made for. What is missing is not judged. */
  brief?: { topic: string; audience?: string; story?: { characters: string[]; about: string } };
};

const note = z.string().trim().min(1).max(500);
const criterionSchema = z.object({
  id: z.enum(Object.keys(CRITERIA) as [CriterionId, ...CriterionId[]]),
  score: z.number().int().min(0).max(100),
  reason: note.optional(),
  advice: note.optional(),
}).refine(({ score, reason, advice }) => score >= GOOD_SCORE || (reason && advice), "A low score needs a reason and advice.");
const resultSchema = z.object({
  /** 0 to 1. */
  score: z.number().min(0).max(1),
  notes: z.string().max(1000).optional(),
  criteria: z.array(criterionSchema).min(1).refine((items) => new Set(items.map(({ id }) => id)).size === items.length, "A criterion appears twice.").optional(),
});
export type EvaluationResult = z.infer<typeof resultSchema>;

export type Evaluator<T = unknown> = {
  id: string;
  version: string;
  method: "heuristic" | "model" | "human";
  /** Null if this kind of output is not its business. */
  evaluate(output: T, context: EvaluationContext): Promise<EvaluationResult | null>;
};

export type QualityRecord =
  | { semantic: "not_evaluated" }
  | { semantic: "evaluated"; results: Array<{ id: string; version: string; method: Evaluator["method"] } & EvaluationResult> };

/** The customer is waiting for the content, not for its score. */
const TIMEOUT_MS = 5_000;

/** An evaluator that fails, hangs or answers in a wrong shape is left out; it never fails the generation. */
export async function evaluateOutput<T>(evaluators: ReadonlyArray<Evaluator<T>>, output: T, context: EvaluationContext, timeoutMs = TIMEOUT_MS): Promise<QualityRecord> {
  const results = await Promise.all(evaluators.map(async ({ id, version, method, evaluate }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([evaluate(output, context), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
      const result = resultSchema.safeParse(answer);
      return result.success ? [{ id, version, method, ...result.data }] : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }));
  return results.flat().length ? { semantic: "evaluated", results: results.flat() } : { semantic: "not_evaluated" };
}

/** What the customer is shown: the first result that explains itself by criteria. */
export function toReport(record: QualityRecord): QualityReport | null {
  const result = record.semantic === "evaluated" ? record.results.find(({ criteria }) => criteria) : undefined;
  return result ? { score: Math.round(result.score * 100), criteria: result.criteria! } : null;
}
