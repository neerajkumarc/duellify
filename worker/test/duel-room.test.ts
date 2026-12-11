import { env, runDurableObjectAlarm, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateFlagQuestions } from "../../shared/flags";
import { generateQuestion, roomIdToSeed } from "../../shared/math";
import {
  SUDOKU_PUZZLES_PER_MATCH,
  generateSudokuPuzzle,
  type SudokuPuzzle,
} from "../../shared/sudoku";
import { FLAG_QUESTION_COUNT, type DuelServerMessage } from "../../shared/protocol";
import { connectWs, createTestProfile, setupTestDb } from "./helpers";

// Client-authoritative scoring: correctAnswer intentionally ships with the
// question (phone decides correctness locally, server relays claimed totals).
function claimFor(correct: boolean, prev: { score: number; streak: number }) {
  const multiplier = prev.streak >= 5 ? 3 : prev.streak >= 3 ? 2 : 1;
  return {
    correct,
    score: correct ? prev.score + 10 * multiplier : Math.max(0, prev.score - 3),
    streak: correct ? prev.streak + 1 : 0,
  };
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

  it("enforces timing guards (questionIndex, ends_at + 250ms) in client-authoritative mode", async () => {
    const roomId = "ANTI1234";
    const p1 = await createTestProfile("AntiHost");
    const p2 = await createTestProfile("AntiGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token
    );
    const s1 = await ws1.waitForType("room_state");
    expect(s1.phase).toBe("lobby");
    expect(s1.seed).toBeTypeOf("number");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    // Question 0 arrives with game_starting (pre-countdown), identical for both.
    const start1 = await ws1.waitForType("game_starting");
    const start2 = await ws2.waitForType("game_starting");
    expect(start1.firstQuestion?.index).toBe(0);
    expect(start2.firstQuestion?.expression).toBe(start1.firstQuestion?.expression);

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const q1 = await ws1.waitForType("question");
    const q2 = await ws2.waitForType("question");
    expect(q1.question.index).toBe(0);
    expect(q2.question.index).toBe(0);
    const seed = roomIdToSeed(roomId);
    expect(q1.question.correctAnswer).toBe(generateQuestion(0, seed).answer);
    expect(q1.question.nextQuestion?.index).toBe(1);

    // Wrong questionIndex -> INVALID_QUESTION_INDEX
    ws1.send({
      type: "answer",
      questionIndex: 3,
      selectedOption: 0,
      correct: false,
      score: 0,
      streak: 0,
      pullCount: 0,
      questionsAnswered: 0,
    });
    const badIdxErr = await ws1.waitForType("error");
    expect(badIdxErr.code).toBe("INVALID_QUESTION_INDEX");

    // Valid answer for index 0 with inflated claimed totals: the server
    // recomputes from the question it holds and ignores the claims.
    const expected0 = generateQuestion(0, seed);
    const state1 = { score: 0, streak: 0 };
    const claim0 = claimFor(true, state1);
    ws1.send({
      type: "answer",
      questionIndex: 0,
      selectedOption: expected0.answer,
      correct: true,
      score: 9999,
      streak: 99,
      pullCount: 99,
      questionsAnswered: 99,
    });
    const su0 = await ws1.waitForType("score_update");
    const me0 = su0.players.find((p) => p.profileId === p1.profile.id);
    expect(me0?.score).toBe(10);
    expect(me0?.questionsAnswered).toBe(1);
    expect(q1.question.nextQuestion?.correctAnswer).toBe(
      generateQuestion(1, seed).answer
    );

    // Submit immediately -> accepted (no anti-cheat rate-limit delay)
    state1.score = claim0.score;
    state1.streak = claim0.streak;
    const expected1 = generateQuestion(1, seed);
    const claim1 = claimFor(true, state1);
    ws1.send({
      type: "answer",
      questionIndex: 1,
      selectedOption: expected1.answer,
    });
    const su1 = await ws1.waitForType("score_update");
    expect(su1.players.find((p) => p.profileId === p1.profile.id)?.score).toBe(
      claim1.score
    );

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
    const tugState = { score: 0, streak: 0 };
    for (let i = 0; i < 5; i++) {
      const q = generateQuestion(i, seed);
      const claim = claimFor(true, tugState);
      tugState.score = claim.score;
      tugState.streak = claim.streak;
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: q.answer,
      });
      const su = await ws1.waitForType("score_update");
      expect(su.netRopePosition).toBe(i + 1);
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

  it("runs Quiz mode with mocked DeepSeek, ends on quiz_complete", async () => {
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
    expect(firstQ1.question.correctAnswer).toBe(quizQuestions[0].answer);
    expect(firstQ1.question.nextQuestion?.correctAnswer).toBe(
      quizQuestions[1].answer
    );
    // Stored modes chain the full remaining list (client never runs out).
    let chainLen = 0;
    for (
      let q: typeof firstQ1.question | null | undefined = firstQ1.question;
      q;
      q = q.nextQuestion
    ) {
      chainLen++;
    }
    expect(chainLen).toBe(15);

    // Verify room_state mid-quiz carries the current question
    ws2.send({ type: "join" });
    const midState = await ws2.waitForType("room_state");
    expect(midState.currentQuestion?.index).toBe(0);

    const quizState1 = { score: 0, streak: 0 };
    const quizState2 = { score: 0, streak: 0 };
    for (let i = 0; i < 15; i++) {
      const claim1 = claimFor(true, quizState1);
      quizState1.score = claim1.score;
      quizState1.streak = claim1.streak;
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: quizQuestions[i].answer,
      });
      await ws1.waitForType("score_update");

      const correct2 = i !== 0;
      const claim2 = claimFor(correct2, quizState2);
      quizState2.score = claim2.score;
      quizState2.streak = claim2.streak;
      ws2.send({
        type: "answer",
        questionIndex: i,
        selectedOption: i === 0 ? quizQuestions[i].options[1] : quizQuestions[i].answer,
      });
      await ws2.waitForType("score_update");
    }

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("quiz_complete");
    expect(end2.reason).toBe("quiz_complete");
    expect(end1.winnerId).toBe(p1.profile.id);

    ws1.close();
    ws2.close();
  });

  it("runs Flags mode with local generation and ends on quiz_complete", async () => {
    const roomId = "FLAGS123";
    const p1 = await createTestProfile("FlagsHost");
    const p2 = await createTestProfile("FlagsGuest");

    // The DO seeds flags generation from the room id, mirroring join/start.
    const seed = roomIdToSeed(roomId) || 1;
    const flagQuestions = generateFlagQuestions(FLAG_QUESTION_COUNT, seed);
    expect(flagQuestions).toHaveLength(FLAG_QUESTION_COUNT);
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
    // Question 0 ships with game_starting, before the countdown alarm.
    const flagsStart1 = await ws1.waitForType("game_starting");
    const flagsStart2 = await ws2.waitForType("game_starting");
    expect(flagsStart1.firstQuestion?.expression).toBe(flagQuestions[0].expression);
    // Both players walk the identical seeded sequence at their own pace.
    expect(flagsStart2.firstQuestion?.expression).toBe(flagQuestions[0].expression);

    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const firstQ1 = await ws1.waitForType("question");
    const firstQ2 = await ws2.waitForType("question");
    expect(firstQ1.question.correctAnswer).toBe(flagQuestions[0].answer);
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

    // Verify room_state mid-match carries the current question
    ws2.send({ type: "join" });
    const midState = await ws2.waitForType("room_state");
    expect(midState.currentQuestion?.index).toBe(0);

    const flagState1 = { score: 0, streak: 0 };
    const flagState2 = { score: 0, streak: 0 };
    // Fixed 100-question pool (start_game asked for 15; the server deals 100).
    for (let i = 0; i < FLAG_QUESTION_COUNT; i++) {
      const claim1 = claimFor(true, flagState1);
      flagState1.score = claim1.score;
      flagState1.streak = claim1.streak;
      ws1.send({
        type: "answer",
        questionIndex: i,
        selectedOption: flagQuestions[i].answer,
      });
      const su1 = await ws1.waitForType("score_update");
      if (i === 0) {
        expect(
          su1.players.find((p) => p.profileId === p1.profile.id)?.score
        ).toBe(10);
      }

      const wrongOption =
        flagQuestions[i].options.find((o) => o !== flagQuestions[i].answer) ??
        flagQuestions[i].options[1];
      const correct2 = i !== 0;
      const claim2 = claimFor(correct2, flagState2);
      flagState2.score = claim2.score;
      flagState2.streak = claim2.streak;
      ws2.send({
        type: "answer",
        questionIndex: i,
        selectedOption: i === 0 ? wrongOption : flagQuestions[i].answer,
      });
      await ws2.waitForType("score_update");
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

  it("runs a sudoku duel with per-player boards, verified scoring and puzzle advance", async () => {
    const roomId = "SUDOKU12";
    const p1 = await createTestProfile("SudokuHost");
    const p2 = await createTestProfile("SudokuGuest");

    const ws1 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p1.token);
    await ws1.waitForType("room_state");
    const ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "sudoku" });
    const start1 = await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");
    expect(start1.gameType).toBe("sudoku");
    expect(start1.questionCount).toBe(SUDOKU_PUZZLES_PER_MATCH);
    expect(start1.firstQuestion ?? null).toBeNull();

    const seed = roomIdToSeed(roomId);
    // Puzzle 0 ships before the countdown ends, for both players.
    const pre1 = await ws1.waitForType("sudoku_state");
    const pre2 = await ws2.waitForType("sudoku_state");
    expect(pre1.puzzleIndex).toBe(0);
    expect(pre1.puzzlesTotal).toBe(SUDOKU_PUZZLES_PER_MATCH);
    expect(pre2.givens).toEqual(pre1.givens);
    expect(pre1.givens).toEqual(generateSudokuPuzzle(0, seed).givens);

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("sudoku_state");
    await ws2.waitForType("sudoku_state");

    const waitState = async (
      ws: typeof ws1,
      puzzleIndex: number,
    ): Promise<Extract<DuelServerMessage, { type: "sudoku_state" }>> => {
      const msg = await ws.waitForMessage(
        (m) => m.type === "sudoku_state" && m.puzzleIndex === puzzleIndex,
      );
      if (msg.type !== "sudoku_state") throw new Error("unreachable");
      return msg;
    };

    // Expected score for filling a puzzle in ascending cell order, following
    // the documented rules: +10 per correct cell, +25 per completed row/box.
    const solvePlan = (puzzle: SudokuPuzzle) => {
      const board = puzzle.givens.slice();
      const moves: Array<{ cell: number; value: number; gained: number }> = [];
      for (let cell = 0; cell < 16; cell++) {
        if (board[cell] !== null) continue;
        board[cell] = puzzle.solution[cell];
        const row = Math.floor(cell / 4);
        const col = cell % 4;
        const rowComplete = [0, 1, 2, 3].every((c) => board[row * 4 + c] !== null);
        const boxRow = Math.floor(row / 2) * 2;
        const boxCol = Math.floor(col / 2) * 2;
        const boxComplete = [0, 1, 2, 3].every(
          (k) =>
            board[(boxRow + Math.floor(k / 2)) * 4 + boxCol + (k % 2)] !== null,
        );
        const gained = 10 + (rowComplete ? 25 : 0) + (boxComplete ? 25 : 0);
        moves.push({ cell, value: puzzle.solution[cell], gained });
      }
      return moves;
    };

    let p1Expected = 0;
    for (let puzzleIndex = 0; puzzleIndex < SUDOKU_PUZZLES_PER_MATCH; puzzleIndex++) {
      const puzzle = generateSudokuPuzzle(puzzleIndex, seed);
      const moves = solvePlan(puzzle);

      // First correct move, then a wrong value: -3 (min 0), cell stays empty.
      const first = moves[0];
      ws1.send({
        type: "sudoku_move",
        puzzleIndex,
        cellIndex: first.cell,
        value: first.value,
      });
      const su1 = await ws1.waitForType("score_update");
      p1Expected += first.gained;
      expect(su1.players.find((p) => p.profileId === p1.profile.id)?.score).toBe(
        p1Expected,
      );
      const stateAfterFirst = await waitState(ws1, puzzleIndex);
      expect(stateAfterFirst.board[first.cell]).toBe(first.value);

      const wrongCell = moves[1];
      const wrongValue = wrongCell.value === 1 ? 2 : 1;
      ws1.send({
        type: "sudoku_move",
        puzzleIndex,
        cellIndex: wrongCell.cell,
        value: wrongValue,
      });
      const suWrong = await ws1.waitForType("score_update");
      p1Expected = Math.max(0, p1Expected - 3);
      expect(suWrong.players.find((p) => p.profileId === p1.profile.id)?.score).toBe(
        p1Expected,
      );
      const stateAfterWrong = await waitState(ws1, puzzleIndex);
      expect(stateAfterWrong.board[wrongCell.cell] ?? null).toBeNull();

      // Finish the puzzle (the first cell is already filled).
      const rest = moves.slice(1);
      for (let i = 0; i < rest.length; i++) {
        const move = rest[i];
        const isLast = i === rest.length - 1;
        ws1.send({
          type: "sudoku_move",
          puzzleIndex,
          cellIndex: move.cell,
          value: move.value,
        });
        const su = await ws1.waitForType("score_update");
        p1Expected += move.gained;
        expect(su.players.find((p) => p.profileId === p1.profile.id)?.score).toBe(
          p1Expected,
        );
        const state = await waitState(
          ws1,
          isLast
            ? Math.min(puzzleIndex + 1, SUDOKU_PUZZLES_PER_MATCH - 1)
            : puzzleIndex,
        );
        if (isLast && puzzleIndex < SUDOKU_PUZZLES_PER_MATCH - 1) {
          expect(state.board.every((cell) => cell === null)).toBe(true);
        } else if (isLast) {
          expect(state.completed).toBe(true);
        } else {
          expect(state.board[move.cell]).toBe(move.value);
        }
      }
    }

    // Player 2 finishes every puzzle too; the last solver ends the match.
    for (let puzzleIndex = 0; puzzleIndex < SUDOKU_PUZZLES_PER_MATCH; puzzleIndex++) {
      const puzzle = generateSudokuPuzzle(puzzleIndex, seed);
      const plan = solvePlan(puzzle);
      for (let i = 0; i < plan.length; i++) {
        const move = plan[i];
        ws2.send({
          type: "sudoku_move",
          puzzleIndex,
          cellIndex: move.cell,
          value: move.value,
        });
        await ws2.waitForType("score_update");
        await waitState(
          ws2,
          i === plan.length - 1
            ? Math.min(puzzleIndex + 1, SUDOKU_PUZZLES_PER_MATCH - 1)
            : puzzleIndex,
        );
      }
    }

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("quiz_complete");
    expect(end2.reason).toBe("quiz_complete");
    expect(end1.winnerId).toBe(p2.profile.id);
    expect(end1.tied).toBe(false);

    ws1.close();
    ws2.close();
  }, 30_000);

  it("persists per-mode Elo for ranked rooms and exposes deltas in finalScores", async () => {
    const roomId = "RANKED12";
    const p1 = await createTestProfile("RankHost");
    const p2 = await createTestProfile("RankGuest");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    const initRes = await stub.fetch("https://duel-room/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId,
        hostProfileId: p1.profile.id,
        gameType: "math",
        ranked: true,
      }),
    });
    expect(initRes.ok).toBe(true);

    const ws1 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p1.token);
    await ws1.waitForType("room_state");
    const ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("question");
    await ws2.waitForType("question");

    // Host answers one correctly; guest answers none -> host wins on timeout.
    const seed = roomIdToSeed(roomId);
    ws1.send({
      type: "answer",
      questionIndex: 0,
      selectedOption: generateQuestion(0, seed).answer,
    });
    await ws1.waitForType("score_update");

    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE room_meta SET ends_at = ?1 WHERE id = 1",
        Date.now() - 1000
      );
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const end = await ws1.waitForType("match_end");
    expect(end.winnerId).toBe(p1.profile.id);
    expect(end.finalScores[p1.profile.id].ratingDelta).toBe(16);
    expect(end.finalScores[p1.profile.id].ratingAfter).toBe(1016);
    expect(end.finalScores[p2.profile.id].ratingDelta).toBe(-16);
    expect(end.finalScores[p2.profile.id].ratingAfter).toBe(984);

    const winnerRow = await env.DB.prepare(
      "SELECT rating, wins, losses FROM player_ratings WHERE profile_id = ?1 AND game_type = 'math'"
    )
      .bind(p1.profile.id)
      .first<{ rating: number; wins: number; losses: number }>();
    expect(winnerRow).toEqual({ rating: 1016, wins: 1, losses: 0 });

    const loserRow = await env.DB.prepare(
      "SELECT rating, wins, losses FROM player_ratings WHERE profile_id = ?1 AND game_type = 'math'"
    )
      .bind(p2.profile.id)
      .first<{ rating: number; wins: number; losses: number }>();
    expect(loserRow).toEqual({ rating: 984, wins: 0, losses: 1 });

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

    // Player 1 scores 10 points on question 0 (claimed client-side)
    const seed = roomIdToSeed(roomId);
    const q0 = generateQuestion(0, seed);
    ws1.send({
      type: "answer",
      questionIndex: 0,
      selectedOption: q0.answer,
      correct: true,
      score: 10,
      streak: 1,
      pullCount: 0,
      questionsAnswered: 1,
    });
    await ws1.waitForType("score_update");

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
    expect(restored.currentQuestion?.correctAnswer).toBe(
      generateQuestion(0, seed).answer
    );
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

  it("treats duplicate/late start_game as a resync, never an INVALID_PHASE error", async () => {
    const roomId = "DUPSTART";
    const p1 = await createTestProfile("DupHost");
    const p2 = await createTestProfile("DupGuest");

    const ws1 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p1.token);
    const ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    await ws1.waitForType("room_state");
    await ws2.waitForType("room_state");

    const expectNoErrorThroughPong = async (
      ws: typeof ws1,
    ): Promise<void> => {
      ws.send({ type: "ping" });
      await ws.waitForType("pong");
      expect(ws.drain().filter((m) => m.type === "error")).toEqual([]);
    };

    // Legit start, then an immediate duplicate (double-tap / autoStart race).
    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    ws1.send({ type: "start_game", gameType: "math" });
    const resyncCountdown = await ws1.waitForType("room_state");
    expect(resyncCountdown.phase).toBe("countdown");
    await expectNoErrorThroughPong(ws1);

    // Finish the match, then a late duplicate start must resync the finished
    // state instead of erroring over the finished screen.
    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE room_meta SET ends_at = ?1 WHERE id = 1",
        Date.now() - 1000,
      );
    });
    // First alarm flips countdown -> playing; the timeout it then schedules
    // at the already-past ends_at may fire as part of that same run.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await runDurableObjectAlarm(stub);
    await ws1.waitForType("match_end");

    ws1.send({ type: "start_game", gameType: "math" });
    const resyncFinished = await ws1.waitForType("room_state");
    expect(resyncFinished.phase).toBe("finished");
    await expectNoErrorThroughPong(ws1);

    ws1.close();
    ws2.close();
  });
});
