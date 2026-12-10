import { env, runDurableObjectAlarm } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  BALL_R,
  BALL_SPEED,
  COURT_H,
  COURT_W,
  clampPaddleX,
  createServe,
  stepBall,
} from "../../shared/pong";
import type { DuelServerMessage } from "../../shared/protocol";
import { connectWs, createTestProfile, setupTestDb, type TestWsClient } from "./helpers";

type Ws = TestWsClient<DuelServerMessage>;

async function setupPongMatch(roomId: string) {
  const host = await createTestProfile("PongHost");
  const guest = await createTestProfile("PongGuest");

  const wsHost = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, host.token);
  await wsHost.waitForType("room_state");
  const wsGuest = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, guest.token);
  await wsGuest.waitForType("room_state");

  wsHost.send({ type: "start_game", gameType: "pong" });
  const starting = await wsHost.waitForType("game_starting");
  expect(starting.gameType).toBe("pong");
  await wsGuest.waitForType("game_starting");

  const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
  expect(await runDurableObjectAlarm(stub)).toBe(true);

  return { host, guest, wsHost, wsGuest, stub };
}

async function assertNoMessageOfType(ws: Ws, type: string) {
  ws.send({ type: "ping" });
  await ws.waitForType("pong");
  const stray = ws.drain().filter((m) => m.type === type);
  expect(stray).toHaveLength(0);
}

describe("Pong DuelRoom mode", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("relays guest paddle to host and host ball to guest; guest ball is ignored", async () => {
    const { host, guest, wsHost, wsGuest } = await setupPongMatch("PONGRLY1");

    // Guest paddle move -> host receives pong_paddle.
    wsGuest.send({ type: "pong_move", paddleX: 123 });
    const paddle = await wsHost.waitForType("pong_paddle");
    expect(paddle.profileId).toBe(guest.profile.id);
    expect(paddle.paddleX).toBe(123);

    // Host ball -> guest receives it; host (sender) does not get an echo.
    const ball = { x: 200, y: 300, vx: 120, vy: -240 };
    wsHost.send({ type: "pong_ball", ball, seq: 5 });
    const relayed = await wsGuest.waitForType("pong_ball");
    expect(relayed.ball).toEqual(ball);
    expect(relayed.seq).toBe(5);
    await assertNoMessageOfType(wsHost, "pong_ball");

    // Guest ball is NOT authoritative — silently ignored, never relayed.
    wsGuest.send({
      type: "pong_ball",
      ball: { x: 10, y: 10, vx: 999, vy: 999 },
      seq: 99,
    });
    await assertNoMessageOfType(wsHost, "pong_ball");

    wsHost.close();
    wsGuest.close();
  });

  it("accepts host goals in goalSeq order, mirrors players.score, and resyncs duplicates", async () => {
    const { host, guest, wsHost, wsGuest } = await setupPongMatch("PONGOAL1");

    wsHost.send({ type: "pong_goal", scorerProfileId: guest.profile.id, goalSeq: 1 });
    const hostScore = await wsHost.waitForType("pong_score");
    const guestScore = await wsGuest.waitForType("pong_score");
    for (const msg of [hostScore, guestScore]) {
      expect(msg.goalSeq).toBe(1);
      expect(msg.scorerProfileId).toBe(guest.profile.id);
      expect(msg.scores[guest.profile.id]).toBe(1);
      expect(msg.scores[host.profile.id]).toBe(0);
    }

    // goals mirror into players.score (visible via room_state on re-join).
    wsGuest.send({ type: "join" });
    const state = await wsGuest.waitForType("room_state");
    expect(state.gameType).toBe("pong");
    expect(
      state.players.find((p) => p.profileId === guest.profile.id)?.score
    ).toBe(1);

    // Duplicate goalSeq is rejected: host gets a resync pong_score, score stands.
    wsHost.send({ type: "pong_goal", scorerProfileId: guest.profile.id, goalSeq: 1 });
    const resync = await wsHost.waitForType("pong_score");
    expect(resync.goalSeq).toBe(1);
    expect(resync.scores[guest.profile.id]).toBe(1);

    wsGuest.send({ type: "join" });
    const stateAfterDup = await wsGuest.waitForType("room_state");
    expect(
      stateAfterDup.players.find((p) => p.profileId === guest.profile.id)?.score
    ).toBe(1);

    wsHost.close();
    wsGuest.close();
  });

  it("finishes at 7 goals with match_end reason pong_win", async () => {
    const { host, guest, wsHost, wsGuest } = await setupPongMatch("PONGWIN1");

    // seq1: guest scores. seq2..8: host scores 7 in a row -> pong_win.
    const scorers = [guest.profile.id, ...Array(7).fill(host.profile.id)];
    for (let i = 0; i < scorers.length; i++) {
      wsHost.send({ type: "pong_goal", scorerProfileId: scorers[i], goalSeq: i + 1 });
      const msg = await wsHost.waitForType("pong_score");
      expect(msg.goalSeq).toBe(i + 1);
      await wsGuest.waitForType("pong_score");
    }

    const endHost = await wsHost.waitForType("match_end");
    const endGuest = await wsGuest.waitForType("match_end");
    for (const end of [endHost, endGuest]) {
      expect(end.reason).toBe("pong_win");
      expect(end.winnerId).toBe(host.profile.id);
      expect(end.tied).toBe(false);
      expect(end.finalScores[host.profile.id].score).toBe(7);
      expect(end.finalScores[guest.profile.id].score).toBe(1);
    }

    wsHost.close();
    wsGuest.close();
  });
});

describe("shared/pong physics", () => {
  it("serves from center at 45° toward the conceding side", () => {
    const down = createServe("bottom");
    expect(down.x).toBe(COURT_W / 2);
    expect(down.y).toBe(COURT_H / 2);
    expect(down.vy).toBeGreaterThan(0);
    expect(Math.hypot(down.vx, down.vy)).toBeCloseTo(BALL_SPEED, 5);

    const up = createServe("top");
    expect(up.vy).toBeLessThan(0);
  });

  it("bounces off side walls, bounces off paddles, and detects goals", () => {
    // Left wall bounce.
    const wall = stepBall({ x: 12, y: 300, vx: -200, vy: 0 }, 0.1, 200, 200);
    expect(wall.ball.vx).toBeGreaterThan(0);
    expect(wall.ball.x).toBeGreaterThanOrEqual(BALL_R);
    expect(wall.goal).toBeUndefined();

    // Bottom paddle bounce (ball crossing the bottom plane within its span).
    const paddle = stepBall({ x: 200, y: 570, vx: 0, vy: 200 }, 0.1, 200, 200);
    expect(paddle.ball.vy).toBeLessThan(0);
    expect(paddle.goal).toBeUndefined();

    // Missed top paddle -> ball exits past the top edge (bottom scores).
    const goal = stepBall({ x: 350, y: 20, vx: 0, vy: -800 }, 0.05, 60, 200);
    expect(goal.goal).toBe("top");

    // Sanity: court constants describe a portrait court.
    expect(COURT_H).toBeGreaterThan(COURT_W);
  });

  it("clamps paddle centers to the court", () => {
    expect(clampPaddleX(0)).toBe(46);
    expect(clampPaddleX(9999)).toBe(COURT_W - 46);
    expect(clampPaddleX(Number.NaN)).toBe(COURT_W / 2);
    expect(clampPaddleX(200)).toBe(200);
  });
});
