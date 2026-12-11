import { requireAuth } from "../auth";
import type { Env } from "../env";
import {
  DAILY_DURATION_MS,
  dailyConfig,
  isDailyDate,
  utcDateString,
} from "../../../shared/daily";
import { generateFlagQuestions } from "../../../shared/flags";
import { generateQuestion } from "../../../shared/math";
import { computeAnswerOutcome, matchesOption } from "../../../shared/scoring";
import {
  errorResponse,
  jsonResponse,
  parseClampedInt,
  parseJsonBody,
} from "../utils/http";

interface DailyQuestion {
  options: Array<number | string>;
  answer: number | string;
}

function dailyQuestions(date: string): DailyQuestion[] {
  const config = dailyConfig(date);
  if (config.gameType === "flags") {
    return generateFlagQuestions(config.questionCount, config.seed);
  }
  return Array.from({ length: config.questionCount }, (_, index) => {
    const q = generateQuestion(index, config.seed);
    return { options: q.options, answer: q.answer };
  });
}

interface DailyResultRow {
  correct: number;
  total: number;
  score: number;
  duration_ms: number;
  created_at: number;
}

async function getStoredResult(
  env: Env,
  date: string,
  profileId: string,
): Promise<(DailyResultRow & { rank: number }) | null> {
  const row = await env.DB.prepare(
    `SELECT correct, total, score, duration_ms, created_at
     FROM daily_results WHERE date = ?1 AND profile_id = ?2`,
  )
    .bind(date, profileId)
    .first<DailyResultRow>();
  if (!row) {
    return null;
  }
  // Rank = points first, then faster completion time.
  const rankRow = await env.DB.prepare(
    `SELECT COUNT(*) + 1 AS rank FROM daily_results
     WHERE date = ?1 AND (score > ?2 OR (score = ?2 AND duration_ms < ?3))`,
  )
    .bind(date, row.score, row.duration_ms)
    .first<{ rank: number }>();
  return { ...row, rank: rankRow?.rank ?? 1 };
}

export async function handleDailyRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (url.pathname === "/api/daily" && request.method === "GET") {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;
    const config = dailyConfig();
    const myResult = await getStoredResult(env, config.date, auth.profileId);
    return jsonResponse({ ...config, myResult });
  }

  if (url.pathname === "/api/daily/result" && request.method === "POST") {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;

    const body = await parseJsonBody<{
      date?: unknown;
      answers?: unknown;
      durationMs?: unknown;
    }>(request);
    if (!body) {
      return errorResponse("Invalid JSON body", 400);
    }
    const today = utcDateString();
    // Only today's run can be submitted: no backfilling past leaderboards.
    if (body.date !== today) {
      return errorResponse("Daily challenge is not current", 400);
    }
    if (!Array.isArray(body.answers)) {
      return errorResponse("answers must be an array", 400);
    }

    const questions = dailyQuestions(today);
    const seen = new Set<number>();
    const answered: Array<{ index: number; correct: boolean }> = [];
    for (const item of body.answers) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        return errorResponse("Invalid answer entry", 400);
      }
      const record = item as { index?: unknown; selected?: unknown };
      const index = record.index;
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= questions.length ||
        seen.has(index)
      ) {
        return errorResponse("Invalid answer index", 400);
      }
      seen.add(index);
      const question = questions[index];
      if (
        !question.options.some((option) =>
          matchesOption(option, record.selected as number | string),
        )
      ) {
        return errorResponse("Invalid selected option", 400);
      }
      answered.push({
        index,
        correct: matchesOption(
          record.selected as number | string,
          question.answer,
        ),
      });
    }
    answered.sort((a, b) => a.index - b.index);

    let state = {
      score: 0,
      streak: 0,
      pullCount: 0,
      questionsAnswered: 0,
    };
    let correct = 0;
    for (const answer of answered) {
      state = computeAnswerOutcome({
        correct: answer.correct,
        state,
        isTug: false,
      });
      if (answer.correct) correct++;
    }

    const durationMs =
      typeof body.durationMs === "number" && Number.isFinite(body.durationMs)
        ? Math.min(
            DAILY_DURATION_MS + 5_000,
            Math.max(0, Math.trunc(body.durationMs)),
          )
        : DAILY_DURATION_MS;

    // First submission wins: replays can practice but never rewrite the board.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO daily_results
         (date, profile_id, game_type, correct, total, score, duration_ms, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
      .bind(
        today,
        auth.profileId,
        dailyConfig(today).gameType,
        correct,
        questions.length,
        state.score,
        durationMs,
        Date.now(),
      )
      .run();

    const stored = await getStoredResult(env, today, auth.profileId);
    return jsonResponse({ ok: true, result: stored });
  }

  if (url.pathname === "/api/daily/leaderboard" && request.method === "GET") {
    const date = url.searchParams.get("date") ?? utcDateString();
    if (!isDailyDate(date)) {
      return errorResponse("Invalid date", 400);
    }
    const limit = parseClampedInt(url.searchParams.get("limit"), 50, 1, 50);
    const { results } = await env.DB.prepare(
      `SELECT d.profile_id, p.name, p.avatar_color, d.score, d.correct, d.total,
              d.duration_ms, d.created_at
       FROM daily_results d
       JOIN profiles p ON p.id = d.profile_id
       WHERE d.date = ?1
       ORDER BY d.score DESC, d.duration_ms ASC
       LIMIT ?2`,
    )
      .bind(date, limit)
      .all();
    return jsonResponse({ date, entries: results ?? [] });
  }

  return null;
}
