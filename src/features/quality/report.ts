/** Shared by the browser and the server: no server-only imports. */
export const CRITERIA = {
  hook: "Hook",
  readability: "Readability",
  language: "Language",
  relevance: "Relevance",
  callToAction: "Call to action",
  hashtags: "Hashtags",
  repetition: "Repetition",
  coherence: "Story coherence",
} as const;
export type CriterionId = keyof typeof CRITERIA;

/** Below this a criterion must say what is wrong and what to do. */
export const GOOD_SCORE = 70;

/** `score` is 0 to 100. */
export type Criterion = { id: CriterionId; score: number; reason?: string; advice?: string };
/** `score` is the average. A criterion that could not be judged is left out, never guessed. */
export type QualityReport = { score: number; criteria: Criterion[] };
