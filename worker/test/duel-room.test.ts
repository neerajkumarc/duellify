import { env, runDurableObjectAlarm, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateFlagQuestions } from "../../shared/flags";
import { generateQuestion, roomIdToSeed } from "../../shared/math";
import type { DuelServerMessage } from "../../shared/protocol";
import { connectWs, createTestProfile, setupTestDb } from "./helpers";

function assertNoAnswerLeak(payload: unknown): void {
  const text = JSON.stringify(payload);
  expect(text).not.toContain('"answer"');
  expect(text).not.toContain('"correct_answer"');
}

describe("DuelRoom Durable Object", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated or non-upgrade WS requests and enforces 2-player ROOM_FULL limit", async () => {
    const noUpgrade = await SELF.fetch("https://example.com/ws/room/ROOM1234");
    expect(noUpgrade.status).toBe(426);

    const noToken = await SELF.fetch("https://example.com/ws/room/ROOM1234", {
      headers: { Upgrade: "websocket" },
    });
    expect(noToken.status).toBe(401);

    const p1 = await createTestProfile("HostOne");
    const p2 = await createTestProfile("GuestTwo");
    const p3 = await createTestProfile("ThirdWheeler");

    const ws1 = await connectWs<DuelServerMessage>(
      "/ws/room/FULLROOM",
      p1.token
    );
    const state1 = await ws1.waitForType("room_state");
    expect(state1.players).toHaveLength(1);
    expect(state1.players[0].isHost).toBe(true);

    const ws2 = await connectWs<DuelServerMessage>(
      "/ws/room/FULLROOM",
      p2.token
    );
    const state2 = await ws2.waitForType("room_state");
    expect(state2.players).toHaveLength(2);

    const ws3 = await connectWs<DuelServerMessage>(
      "/ws/room/FULLROOM",
      p3.token
    );
    const errMsg = await ws3.waitForType("error");
    expect(errMsg.code).toBe("ROOM_FULL");
    const closeInfo = await ws3.waitForClose();
    expect(closeInfo.code).toBe(1008);

    ws1.close();
    ws2.close();
  });

  it("keeps pinned host/gameType when the guest connects before the host (challenge race)", async () => {
    const roomId = "CHALRACE";
    const challenger = await createTestProfile("ChallengerOne");
    const accepter = await createTestProfile("AccepterTwo");

    // Server-side pre-creation, as PresenceHub does on challenge accept:
    // challenger is host, game is flags.
    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    const initRes = await stub.fetch("https://duel-room/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId,
        hostProfileId: challenger.profile.id,
        gameType: "flags",
      }),
    });
    expect(initRes.ok).toBe(true);

    // Regression: the accepter (non-host) connecting FIRST used to become
    // host and reset the game to math, while their URL still said flags.
    const wsGuest = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      accepter.token
    );
    const guestState = await wsGuest.waitForType("room_state");
    expect(guestState.gameType).toBe("flags");
    expect(guestState.players).toHaveLength(1);
    expect(guestState.players[0].profileId).toBe(accepter.profile.id);
    expect(guestState.players[0].isHost).toBe(false);

    const wsHost = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      challenger.token
    );
    const hostState = await wsHost.waitForType("room_state");
    expect(hostState.gameType).toBe("flags");
    expect(hostState.players).toHaveLength(2);
    expect(
      hostState.players.find((p) => p.profileId === challenger.profile.id)?.isHost
    ).toBe(true);
    expect(
      hostState.players.find((p) => p.profileId === accepter.profile.id)?.isHost
    ).toBe(false);

    // Idempotent: a second init must not overwrite the pinned host/game.
    const initAgain = await stub.fetch("https://duel-room/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId,
        hostProfileId: accepter.profile.id,
        gameType: "math",
      }),
    });
    expect(((await initAgain.json()) as { created: boolean }).created).toBe(false);

    wsGuest.close();
    wsHost.close();
  });

  it("enforces anti-cheat guards (questionIndex, ends_at + 250ms) and hides answers", async () => {
    const roomId = "ANTI1234";
    const p1 = await createTestProfile("AntiHost");
    const p2 = await createTestProfile("AntiGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    const s1 = await ws1.waitForType("room_state");
    assertNoAnswerLeak(s1);

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const q1 = await ws1.waitForType("question");
    const q2 = await ws2.waitForType("question");
    expect(q1.question.index).toBe(0);
    expect(q2.question.index).toBe(0);
    assertNoAnswerLeak(q1);
    assertNoAnswerLeak(q2);

    // Wrong questionIndex -> INVALID_QUESTION_INDEX
    ws1.send({ type: "answer", questionIndex: 3, selectedOption: 0 });
    const badIdxErr = await ws1.waitForType("error");
    expect(badIdxErr.code).toBe("INVALID_QUESTION_INDEX");

    // Valid answer for index 0
    const seed = roomIdToSeed(roomId);
    const expected0 = generateQuestion(0, seed);
    ws1.send({
      type: "answer",
      questionIndex: 0,
      selectedOption: expected0.answer,
    });
    const res0 = await ws1.waitForType("answer_result");
    expect(res0.correct).toBe(true);
    expect(res0.score).toBe(10);
    const nextQ1 = await ws1.waitForType("question");
    expect(nextQ1.question.index).toBe(1);
    assertNoAnswerLeak(nextQ1);

    // Submit immediately -> accepted (no anti-cheat rate-limit delay)
    const expected1 = generateQuestion(1, seed);
    ws1.send({
      type: "answer",
      questionIndex: 1,
      selectedOption: expected1.answer,
    });
    const res1 = await ws1.waitForType("answer_result");
    expect(res1.correct).toBe(true);
    const nextQ2 = await ws1.waitForType("question");
    expect(nextQ2.question.index).toBe(2);

    // Push ends_at into the past beyond +250ms grace -> TIME_EXPIRED
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE room_meta SET ends_at = ?1 WHERE id = 1",
        Date.now() - 1000
      );
    });
    ws1.send({
      type: "answer",
      questionIndex: 2,
      selectedOption: generateQuestion(2, seed).answer,
    });
    const expiredErr = await ws1.waitForType("error");
    expect(expiredErr.code).toBe("TIME_EXPIRED");

    ws1.close();
    ws2.close();
  });

  it("terminates Tug of War immediately at net rope position ±5 with reason tug_win", async () => {
    const roomId = "TUGWIN12";
    const p1 = await createTestProfile("TugHost");
    const p2 = await createTestProfile("TugGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "config_update", gameType: "tug" });
    await ws1.waitForType("config_updated");
    await ws2.waitForType("config_updated");

    ws1.send({ type: "start_game" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("question");
    await ws2.waitForType("question");

    const seed = roomIdToSeed(roomId);
    for (let i = 0; i < 5; i++) {
      const q = generateQuestion(i, seed);
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: q.answer,
      });
      await ws1.waitForType("answer_result");
      const su = await ws1.waitForType("score_update");
      expect(su.netRopePosition).toBe(i + 1);
      if (i < 4) {
        await ws1.waitForType("question");
      }
    }

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("tug_win");
    expect(end1.winnerId).toBe(p1.profile.id);
    expect(end1.tied).toBe(false);
    expect(end1.netRopePosition).toBe(5);
    expect(end2.reason).toBe("tug_win");

    ws1.close();
    ws2.close();
  });

  it("runs Quiz mode with mocked DeepSeek, hides answers, and ends on quiz_complete", async () => {
    const roomId = "QUIZROOM";
    const p1 = await createTestProfile("QuizHost");
    const p2 = await createTestProfile("QuizGuest");

    const quizQuestions = Array.from({ length: 15 }, (_, i) => ({
      expression: `Question #${i + 1}: 10 + ${i} = ?`,
      options: [`${10 + i}`, `${11 + i}`, `${12 + i}`, `${13 + i}`],
      answer: `${10 + i}`,
    }));

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    await runInDurableObject(stub, async (instance) => {
      (instance as unknown as { env: { DEEPSEEK_API_KEY?: string } }).env.DEEPSEEK_API_KEY =
        "test-deepseek-key";
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ questions: quizQuestions }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });

    ws1.send({
      type: "start_game",
      gameType: "quiz",
      quizTopic: "Quick Arithmetic",
      questionCount: 15,
    });

    const genStart = await ws1.waitForType("generating_quiz");
    expect(genStart.isGenerating).toBe(true);
    const genDone = await ws1.waitForType("generating_quiz");
    expect(genDone.isGenerating).toBe(false);

    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const firstQ1 = await ws1.waitForType("question");
    const firstQ2 = await ws2.waitForType("question");
    assertNoAnswerLeak(firstQ1);
    assertNoAnswerLeak(firstQ2);

    // Verify room_state mid-quiz never leaks answers
    ws2.send({ type: "join" });
    const midState = await ws2.waitForType("room_state");
    assertNoAnswerLeak(midState);

    for (let i = 0; i < 15; i++) {
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: quizQuestions[i].answer,
      });
      await ws1.waitForType("answer_result");
      if (i < 14) {
        const nextQ = await ws1.waitForType("question");
        assertNoAnswerLeak(nextQ);
      }

      ws2.send({
        type: "answer",
        questionIndex: i,
        selectedOption: i === 0 ? quizQuestions[i].options[1] : quizQuestions[i].answer,
      });
      await ws2.waitForType("answer_result");
      if (i < 14) {
        await ws2.waitForType("question");
      }
    }

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("quiz_complete");
    expect(end2.reason).toBe("quiz_complete");
    expect(end1.winnerId).toBe(p1.profile.id);

    ws1.close();
    ws2.close();
  });

  it("runs Flags mode with local generation, hides answers, and ends on quiz_complete", async () => {
    const roomId = "FLAGS123";
    const p1 = await createTestProfile("FlagsHost");
    const p2 = await createTestProfile("FlagsGuest");

    // The DO seeds flags generation from the room id, mirroring join/start.
    const seed = roomIdToSeed(roomId) || 1;
    const flagQuestions = generateFlagQuestions(15, seed);
    expect(flagQuestions).toHaveLength(15);
    for (const q of flagQuestions) {
      expect(q.expression.length).toBeGreaterThan(0);
      expect(q.options).toHaveLength(4);
      expect(q.options).toContain(q.answer);
    }

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    await runInDurableObject(stub, async () => {
      // Flags questions are generated locally — no external fetch allowed.
      vi.spyOn(globalThis, "fetch").mockRejectedValue(
        new Error("flags mode must not fetch externally")
      );
    });

    ws1.send({
      type: "start_game",
      gameType: "flags",
      questionCount: 15,
    });

    // No generating_quiz phase for flags: generation is synchronous/local.
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const firstQ1 = await ws1.waitForType("question");
    const firstQ2 = await ws2.waitForType("question");
    assertNoAnswerLeak(firstQ1);
    assertNoAnswerLeak(firstQ2);
    expect(firstQ1.question.expression).toBe(flagQuestions[0].expression);
    expect(firstQ2.question.expression).toBe(flagQuestions[0].expression);
    // Flag emoji: a regional-indicator pair, or a subdivision black flag.
    expect(
      /\p{Regional_Indicator}{2}/u.test(firstQ1.question.expression) ||
        firstQ1.question.expression.includes("\u{1F3F4}")
    ).toBe(true);
    expect(firstQ1.question.options).toHaveLength(4);
    expect([...firstQ1.question.options].sort()).toEqual(
      [...flagQuestions[0].options].sort()
    );

    // Verify room_state mid-match never leaks answers
    ws2.send({ type: "join" });
    const midState = await ws2.waitForType("room_state");
    assertNoAnswerLeak(midState);

    for (let i = 0; i < 15; i++) {
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: flagQuestions[i].answer,
      });
      const res1 = await ws1.waitForType("answer_result");
      expect(res1.correct).toBe(true);
      if (i === 0) {
        expect(res1.score).toBe(10);
      }
      if (i < 14) {
        const nextQ = await ws1.waitForType("question");
        assertNoAnswerLeak(nextQ);
        expect(nextQ.question.options).toHaveLength(4);
      }

      const wrongOption =
        flagQuestions[i].options.find((o) => o !== flagQuestions[i].answer) ??
        flagQuestions[i].options[1];
      ws2.send({
        type: "answer",
        questionIndex: i,
        selectedOption: i === 0 ? wrongOption : flagQuestions[i].answer,
      });
      const res2 = await ws2.waitForType("answer_result");
      if (i === 0) {
        expect(res2.correct).toBe(false);
      }
      if (i < 14) {
        await ws2.waitForType("question");
      }
    }

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("quiz_complete");
    expect(end2.reason).toBe("quiz_complete");
    expect(end1.tied).toBe(false);
    expect(end1.winnerId).toBe(p1.profile.id);

    ws1.close();
    ws2.close();
  });

  it("restores state on mid-match reconnect, awards forfeit after >20s disconnect, persists D1 idempotently, and supports rematch", async () => {
    const roomId = "RECON123";
    const p1 = await createTestProfile("ReconHost");
    const p2 = await createTestProfile("ReconGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    await ws1.waitForType("room_state");

    let ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("question");
    await ws2.waitForType("question");

    // Player 1 scores 10 points on question 0
    const seed = roomIdToSeed(roomId);
    const q0 = generateQuestion(0, seed);
    ws1.send({ type: "answer", questionIndex: 0, selectedOption: q0.answer });
    await ws1.waitForType("answer_result");

    // Player 2 drops mid-match and reconnects before abandonment alarm
    ws2.close();
    const dropPresence = await ws1.waitForMessage(
      (m) =>
        m.type === "player_presence" &&
        m.profileId === p2.profile.id &&
        m.connected === false
    );
    expect(dropPresence.type).toBe("player_presence");

    ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    const restored = await ws2.waitForType("room_state");
    expect(restored.phase).toBe("playing");
    expect(restored.endsAt).toBeTypeOf("number");
    expect(restored.currentQuestion?.index).toBe(0);
    assertNoAnswerLeak(restored);
    const hostSnap = restored.players.find(
      (p) => p.profileId === p1.profile.id
    );
    expect(hostSnap?.score).toBe(10);

    // Now drop Player 2 and trigger the 20s abandonment alarm -> forfeit win for Player 1
    ws2.close();
    await ws1.waitForMessage(
      (m) =>
        m.type === "player_presence" &&
        m.profileId === p2.profile.id &&
        m.connected === false
    );

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const forfeitEnd = await ws1.waitForType("match_end");
    expect(forfeitEnd.reason).toBe("forfeit");
    expect(forfeitEnd.winnerId).toBe(p1.profile.id);
    expect(forfeitEnd.finalScores[p1.profile.id].wins).toBe(1);
    expect(forfeitEnd.finalScores[p1.profile.id].streakCount).toBe(1);
    expect(forfeitEnd.finalScores[p2.profile.id].losses).toBe(1);

    // Verify D1 persistence (exactly 1 match row, accurate wins/losses/streak_days)
    const p1Row = await env.DB.prepare(
      "SELECT wins, losses, streak_count, streak_days FROM profiles WHERE id = ?1"
    )
      .bind(p1.profile.id)
      .first<{
        wins: number;
        losses: number;
        streak_count: number;
        streak_days: string;
      }>();
    const p2Row = await env.DB.prepare(
      "SELECT wins, losses, streak_count FROM profiles WHERE id = ?1"
    )
      .bind(p2.profile.id)
      .first<{ wins: number; losses: number; streak_count: number }>();
    const matchCount = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM matches WHERE room_id = ?1"
    )
      .bind(roomId)
      .first<{ cnt: number }>();

    expect(p1Row?.wins).toBe(1);
    expect(p1Row?.losses).toBe(0);
    expect(p1Row?.streak_count).toBe(1);
    expect(p1Row?.streak_days.length).toBeGreaterThan(0);
    expect(p2Row?.wins).toBe(0);
    expect(p2Row?.losses).toBe(1);
    expect(matchCount?.cnt).toBe(1);

    // Reconnect ws2 after match end -> room_state is finished, stats are NOT double-counted
    ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    const finishedState = await ws2.waitForType("room_state");
    expect(finishedState.phase).toBe("finished");
    expect(finishedState.winnerId).toBe(p1.profile.id);

    const matchCountAfterRecon = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM matches WHERE room_id = ?1"
    )
      .bind(roomId)
      .first<{ cnt: number }>();
    expect(matchCountAfterRecon?.cnt).toBe(1);

    // Rematch coordination
    ws1.send({ type: "rematch_request" });
    const rematch1 = await ws2.waitForType("rematch_state");
    expect(
      rematch1.players.find((p) => p.profileId === p1.profile.id)?.rematchState
    ).toBe("requested");

    ws2.send({ type: "rematch_request" });
    const rematchStart1 = await ws1.waitForType("game_starting");
    const rematchStart2 = await ws2.waitForType("game_starting");
    expect(rematchStart1.rematchCount).toBe(1);
    expect(rematchStart2.rematchCount).toBe(1);

    ws1.close();
    ws2.close();
  });
});
