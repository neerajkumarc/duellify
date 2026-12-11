// Standard Elo for ranked quick matches. Outcome is from the first
// player's perspective: 1 win, 0.5 tie, 0 loss.
export interface EloUpdate {
  self: number;
  opp: number;
  delta: number;
}

const MIN_RATING = 100;
const K_FACTOR = 32;

export function computeElo(
  selfRating: number,
  oppRating: number,
  outcome: 0 | 0.5 | 1,
  k = K_FACTOR,
): EloUpdate {
  const expectedSelf = 1 / (1 + 10 ** ((oppRating - selfRating) / 400));
  const delta = Math.round(k * (outcome - expectedSelf));
  const self = Math.max(MIN_RATING, selfRating + delta);
  // Mirror the delta so the pair stays zero-sum (unless the floor clamps).
  const opp = Math.max(MIN_RATING, oppRating - delta);
  return { self, opp, delta: self - selfRating };
}
