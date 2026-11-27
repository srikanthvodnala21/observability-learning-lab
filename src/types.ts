export interface QuizQuestion {
  q: string;
  options: string[];
  answer: number;
  /** Why the correct answer is correct */
  explain: string;
  /** Optional per-option explanation for wrong answers (same order as options) */
  why?: string[];
  /** question style, shown as a badge, e.g. "Find the slowest span" */
  kind?: string;
  /** optional code / data context shown above the options */
  code?: string;
  lang?: string;
}
