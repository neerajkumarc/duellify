// Single source of truth for per-answer scoring. The client paints it
// optimistically; the DuelRoom recomputes it authoritatively from the
// question it already holds, so claimed totals can never inflate a score.
export interface AnswerState {
  score: number;
  streak: number;
  pullCount: number;
  questionsAnswered: number;
}

export function computeAnswerOutcome(args: {
  correct: boolean;
  state: AnswerState;
  isTug: boolean;
}): AnswerState {
  const { correct, state, isTug } = args;
  const multiplier = state.streak >= 5 ? 3 : state.streak >= 3 ? 2 : 1;
  return {
    score: correct ? state.score + 10 * multiplier : Math.max(0, state.score - 3),
    streak: correct ? state.streak + 1 : 0,
    pullCount: isTug
      ? correct
        ? state.pullCount + 1
        : Math.max(-15, state.pullCount - 1)
      : state.pullCount,
    questionsAnswered: state.questionsAnswered + 1,
  };
}

export function matchesOption(
  a: number | string | null | undefined,
  b: number | string | null | undefined,
): boolean {
  if (a === null || a === undefined || b === null || b === undefined) {
    return false;
  }
  return a === b || String(a) === String(b);
}
