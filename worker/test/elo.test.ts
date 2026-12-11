import { describe, expect, it } from "vitest";
import { computeElo } from "../src/utils/elo";

describe("computeElo", () => {
  it("equal ratings: the winner gains what the loser drops", () => {
    const win = computeElo(1000, 1000, 1);
    expect(win.self).toBe(1016);
    expect(win.opp).toBe(984);
    expect(win.delta).toBe(16);
  });

  it("rewards an upset more than an expected win", () => {
    const upset = computeElo(1000, 1400, 1);
    const expected = computeElo(1400, 1000, 1);
    expect(upset.delta).toBeGreaterThan(expected.delta);
  });

  it("treats a tie as half a point each and keeps the pair zero-sum", () => {
    const tie = computeElo(1200, 1000, 0.5);
    expect(tie.self + tie.opp).toBe(2200);
    // The favorite loses rating on a draw.
    expect(tie.delta).toBeLessThan(0);
  });

  it("never drops below the rating floor", () => {
    const res = computeElo(100, 2000, 0);
    expect(res.self).toBeGreaterThanOrEqual(100);
  });
});
