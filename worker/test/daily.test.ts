import { beforeEach, describe, expect, it } from "vitest";
import { dailyConfig, utcDateString } from "../../shared/daily";
import { generateFlagQuestions } from "../../shared/flags";
import { generateQuestion } from "../../shared/math";
import {
  apiFetch,
  authHeaders,
  createTestProfile,
  setupTestDb,
} from "./helpers";

function todayQuestions(): Array<{
  options: Array<number | string>;
  answer: number | string;
}> {
  const config = dailyConfig();
  if (config.gameType === "flags") {
    return generateFlagQuestions(config.questionCount, config.seed);
  }
  return Array.from({ length: config.questionCount }, (_, index) => {
    const q = generateQuestion(index, config.seed);
    return { options: q.options, answer: q.answer };
  });
}

function submit(
  token: string,
  answers: Array<{ index: number; selected: number | string }>,
  date = utcDateString(),
  durationMs = 30_000,
): Promise<Response> {
  return apiFetch("/api/daily/result", {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ date, answers, durationMs }),
  });
}

describe("daily challenge", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("serves today's deterministic config, verifies results, keeps the first submission, and ranks the board", async () => {
    const unauthorized = await apiFetch("/api/daily");
    expect(unauthorized.status).toBe(401);

    const p1 = await createTestProfile("DailyOne");
    const p2 = await createTestProfile("DailyTwo");
    const p3 = await createTestProfile("DailyThree");

    const configRes = await apiFetch("/api/daily", {
      headers: authHeaders(p1.token),
    });
    expect(configRes.ok).toBe(true);
    const config = (await configRes.json()) as {
      date: string;
      gameType: string;
      seed: number;
      questionCount: number;
      myResult: unknown;
    };
    const expected = dailyConfig();
    expect(config.date).toBe(expected.date);
    expect(config.gameType).toBe(expected.gameType);
    expect(config.seed).toBe(expected.seed);
    expect(config.questionCount).toBe(expected.questionCount);
    expect(config.myResult).toBeNull();

    const questions = todayQuestions();

    // Forged submissions are rejected.
    expect(
      (
        await submit(p1.token, [{ index: 0, selected: questions[0].answer }], "2020-01-01")
      ).status
    ).toBe(400);
    expect(
      (await submit(p1.token, [{ index: 999, selected: 1 }])).status
    ).toBe(400);
    expect(
      (
        await submit(p1.token, [
          { index: 0, selected: "__not_an_option__" },
        ])
      ).status
    ).toBe(400);

    // All correct -> rank 1.
    const allCorrect = questions.map((q, index) => ({
      index,
      selected: q.answer,
    }));
    const firstRes = await submit(p1.token, allCorrect);
    expect(firstRes.ok).toBe(true);
    const first = (await firstRes.json()) as {
      result: { correct: number; score: number; rank: number };
    };
    expect(first.result.correct).toBe(questions.length);
    expect(first.result.score).toBeGreaterThan(0);
    expect(first.result.rank).toBe(1);

    // Replay with garbage does not rewrite the stored result.
    const replayRes = await submit(p1.token, [
      { index: 0, selected: questions[0].options.find((o) => o !== questions[0].answer)! },
    ]);
    const replay = (await replayRes.json()) as {
      result: { correct: number; score: number };
    };
    expect(replay.result.correct).toBe(first.result.correct);
    expect(replay.result.score).toBe(first.result.score);

    // A weaker later run ranks below.
    const partial = questions
      .slice(0, 3)
      .map((q, index) => ({ index, selected: q.answer }));
    const secondRes = await submit(p2.token, partial);
    const second = (await secondRes.json()) as {
      result: { rank: number; correct: number };
    };
    expect(second.result.correct).toBe(3);
    expect(second.result.rank).toBe(2);

    // Same points as p2 but a faster run: time breaks the tie, so p3 ranks
    // above p2 even though p2 submitted first.
    const thirdRes = await submit(p3.token, partial, utcDateString(), 1_000);
    const third = (await thirdRes.json()) as { result: { rank: number } };
    expect(third.result.rank).toBe(2);

    const boardRes = await apiFetch("/api/daily/leaderboard");
    const board = (await boardRes.json()) as {
      date: string;
      entries: Array<{ profile_id: string; score: number; duration_ms: number }>;
    };
    expect(board.date).toBe(expected.date);
    expect(board.entries[0].profile_id).toBe(p1.profile.id);
    expect(board.entries[1].profile_id).toBe(p3.profile.id);
    expect(board.entries[2].profile_id).toBe(p2.profile.id);
    expect(board.entries[1].score).toBe(board.entries[2].score);
    expect(board.entries[1].duration_ms).toBeLessThan(board.entries[2].duration_ms);
  });
});
