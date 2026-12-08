/**
 * Pre-screen policy for forwarded-email task extraction.
 *
 * Teammates forward plenty of mail for information only. A fast typed judgment
 * answers "is there a concrete request in here at all?" before we spend the
 * extraction call. Pure so the threshold stays table-testable.
 *
 * The question and state builders are shared with the evaluation tooling.
 */

import { noul } from "@typesafe-ai/sdk";

/** Below this probability of an actionable request, skip the extraction call. */
export const ACTIONABLE_SKIP_MAX = 0.25;

/** How much of the email body the judgment sees. Production and eval must match. */
export const PRESCREEN_BODY_CHARS = 4_000;

export type TaskPrescreenState = {
  forwardedEmail: {
    subject: string | null;
    originalSender: string | null;
    body: string;
  };
};

export function buildTaskPrescreenState(input: {
  subject: string | null | undefined;
  originalSender: string | null | undefined;
  bodyText: string | null | undefined;
}): TaskPrescreenState {
  return {
    forwardedEmail: {
      subject: input.subject ?? null,
      originalSender: input.originalSender ?? null,
      body: (input.bodyText ?? "").slice(0, PRESCREEN_BODY_CHARS),
    },
  };
}

export function taskPrescreenQuestions() {
  return {
    hasActionableRequest: noul(
      "Does `forwardedEmail` contain a concrete request that someone on the receiving team would need to do something about?",
      {
        true: "Someone asks for work, a decision, a reply, a payment, a document, or names a deadline to meet.",
        false:
          "The email only shares information. It is a newsletter, an automated notification, a receipt, an advertisement, or a message needing no action.",
      }
    ),
  };
}

export type TaskPrescreenJudgment = {
  hasActionableRequest: { noul: number };
};

export function shouldSkipTaskExtraction(
  judgment: TaskPrescreenJudgment | null | undefined
): boolean {
  const probability = judgment?.hasActionableRequest?.noul;
  if (typeof probability !== "number" || !Number.isFinite(probability)) {
    return false;
  }
  return probability < ACTIONABLE_SKIP_MAX;
}

/** One judged case with its known outcome, for choosing a threshold. */
export type SweepCase = {
  /** Probability the pre-screen returned. */
  noul: number;
  /** True when real work existed, so skipping this case would lose it. */
  isRealTask: boolean;
};

export type SweepPoint = {
  threshold: number;
  /** Real tasks that would be skipped — the error that loses work silently. */
  falseNegatives: number;
  skipped: number;
  skipRate: number;
};

/**
 * Score candidate thresholds against labeled cases.
 *
 * Uses the same strict `<` as `shouldSkipTaskExtraction`, so a probability
 * exactly equal to the threshold is kept, not skipped.
 */
export function sweepActionableSkipThreshold(
  cases: readonly SweepCase[],
  thresholds: readonly number[]
): SweepPoint[] {
  return thresholds.map((threshold) => {
    const skipped = cases.filter((item) => item.noul < threshold);
    return {
      threshold,
      falseNegatives: skipped.filter((item) => item.isRealTask).length,
      skipped: skipped.length,
      skipRate: cases.length ? skipped.length / cases.length : 0,
    };
  });
}
