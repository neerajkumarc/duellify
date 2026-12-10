// Pure pong / air-hockey physics on a canonical 400x600 court.
// No React Native imports — safe to use from the worker, tests, and clients.
// HOST (top edge) defends y=PADDLE_H, GUEST (bottom edge) defends y=H-PADDLE_H.
// Paddle positions are center-x in canonical coordinates (0..COURT_W).

export const COURT_W = 400;
export const COURT_H = 600;
export const PADDLE_W = 92;
export const PADDLE_H = 14;
export const BALL_R = 10;
export const BALL_SPEED = 340; // px/s, constant (no ramp — keeps host/guest in sync)
export const WIN_SCORE = 7;

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export type PongSide = "top" | "bottom";

const MAX_DT_S = 0.05;
const MAX_SUBSTEP_S = 1 / 120;

export function clampPaddleX(x: number): number {
  if (typeof x !== "number" || !Number.isFinite(x)) {
    return COURT_W / 2;
  }
  const half = PADDLE_W / 2;
  return Math.min(COURT_W - half, Math.max(half, x));
}

// Serve from center at 45° toward the side that just conceded ("top"/"bottom").
export function createServe(toward: PongSide): BallState {
  const c = BALL_SPEED / Math.SQRT2;
  return {
    x: COURT_W / 2,
    y: COURT_H / 2,
    vx: c,
    vy: toward === "bottom" ? c : -c,
  };
}

// Advance the ball by dt seconds against the two paddle center-x positions.
// Returns the next ball state and, when the ball exits past an edge, which
// side's edge was breached (`goal: "top"` means the bottom player scored).
export function stepBall(
  ball: BallState,
  dt: number,
  topPaddleX: number,
  bottomPaddleX: number,
): { ball: BallState; goal?: PongSide } {
  let { x, y, vx, vy } = ball;
  if (
    typeof dt !== "number" ||
    !Number.isFinite(dt) ||
    dt <= 0 ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(vx) ||
    !Number.isFinite(vy)
  ) {
    return { ball: { x, y, vx, vy } };
  }

  const clampedDt = Math.min(dt, MAX_DT_S);
  const steps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP_S));
  const h = clampedDt / steps;
  const top = clampPaddleX(topPaddleX);
  const bottom = clampPaddleX(bottomPaddleX);
  const topPlaneY = PADDLE_H;
  const bottomPlaneY = COURT_H - PADDLE_H;
  const halfSpan = PADDLE_W / 2 + BALL_R * 0.5;

  for (let i = 0; i < steps; i++) {
    const prevY = y;
    x += vx * h;
    y += vy * h;

    // Left/right walls.
    if (x < BALL_R) {
      x = BALL_R;
      vx = Math.abs(vx);
    } else if (x > COURT_W - BALL_R) {
      x = COURT_W - BALL_R;
      vx = -Math.abs(vx);
    }

    // Top paddle: horizontal segment at y=PADDLE_H, ball moving up.
    if (
      vy < 0 &&
      prevY - BALL_R >= topPlaneY &&
      y - BALL_R <= topPlaneY &&
      Math.abs(x - top) <= halfSpan
    ) {
      y = topPlaneY + BALL_R;
      vy = Math.abs(vy);
    }

    // Bottom paddle: horizontal segment at y=H-PADDLE_H, ball moving down.
    if (
      vy > 0 &&
      prevY + BALL_R <= bottomPlaneY &&
      y + BALL_R >= bottomPlaneY &&
      Math.abs(x - bottom) <= halfSpan
    ) {
      y = bottomPlaneY - BALL_R;
      vy = -Math.abs(vy);
    }

    // Goal: ball fully past an edge.
    if (y < -BALL_R) {
      return { ball: { x, y, vx, vy }, goal: "top" };
    }
    if (y > COURT_H + BALL_R) {
      return { ball: { x, y, vx, vy }, goal: "bottom" };
    }
  }

  return { ball: { x, y, vx, vy } };
}
