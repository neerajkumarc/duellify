import type { Env } from "../env";
import { requireAuth } from "../auth";
import { errorResponse, jsonResponse, parseJsonBody } from "../utils/http";

export interface QuizQuestion {
  expression: string;
  options: string[];
  answer: string;
}

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = "deepseek-chat";
const REQUEST_TIMEOUT_MS = 20_000;
const QUIZ_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeTopicKey(topic: string): string {
  return topic.trim().toLowerCase().replace(/\s+/g, " ");
}

// Cache failures must never fail a quiz: generation is the critical path.
async function readQuizCache(
  env: Env,
  topicKey: string,
  count: number,
): Promise<QuizQuestion[] | null> {
  try {
    const row = await env.DB.prepare(
      "SELECT questions_json, created_at FROM quiz_cache WHERE topic_key = ?1 AND question_count = ?2",
    )
      .bind(topicKey, count)
      .first<{ questions_json: string; created_at: number }>();
    if (!row || Date.now() - row.created_at >= QUIZ_CACHE_TTL_MS) {
      return null;
    }
    return validateQuizQuestions(JSON.parse(row.questions_json));
  } catch {
    return null;
  }
}

async function writeQuizCache(
  env: Env,
  topicKey: string,
  count: number,
  questions: QuizQuestion[],
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO quiz_cache (topic_key, question_count, questions_json, created_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(topic_key, question_count) DO UPDATE SET
         questions_json = excluded.questions_json,
         created_at = excluded.created_at`,
    )
      .bind(topicKey, count, JSON.stringify(questions), Date.now())
      .run();
  } catch {
    // Best-effort cache.
  }
}

type GenerateQuizResult =
  | { ok: true; questions: QuizQuestion[] }
  | { ok: false; error: string; status: number };

function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

// LLMs reliably place the correct answer first (especially when the prompt
// example shows it there), so shuffle server-side: position becomes uniform
// regardless of what the provider returns. `answer` is matched by value, so
// reordering options doesn't affect correctness.
function shuffleOptions(options: string[]): string[] {
  const shuffled = [...options];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function validateQuizQuestions(raw: unknown): QuizQuestion[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }

  const validated: QuizQuestion[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }

    const record = item as Record<string, unknown>;
    if (typeof record.expression !== "string") {
      return null;
    }
    const expression = record.expression.trim();
    if (!expression) {
      return null;
    }

    if (!Array.isArray(record.options) || record.options.length !== 4) {
      return null;
    }

    const options: string[] = [];
    for (const opt of record.options) {
      if (typeof opt !== "string") {
        return null;
      }
      const trimmedOpt = opt.trim();
      if (!trimmedOpt) {
        return null;
      }
      options.push(trimmedOpt);
    }

    if (new Set(options).size !== 4) {
      return null;
    }

    if (typeof record.answer !== "string") {
      return null;
    }
    const answer = record.answer.trim();
    if (!answer || !options.includes(answer)) {
      return null;
    }

    validated.push({ expression, options: shuffleOptions(options), answer });
  }

  return validated;
}

function buildQuizPrompt(topic: string, count: number): string {
  return [
    `Generate ${count} engaging, accurate multiple-choice trivia/quiz questions about "${topic}".`,
    "Return ONLY valid JSON with this exact structure:",
    '{ "questions": [{ "expression": "Question text?", "options": ["Option A", "Option B", "Option C", "Option D"], "answer": "Option C" }] }',
    "Rules:",
    `- Produce exactly ${count} questions.`,
    "- Each question must have a concise, clear non-empty `expression`.",
    "- Each `options` array must contain exactly 4 distinct non-empty strings.",
    "- Each `answer` must be an exact string match for one of the 4 items in its `options` array.",
    "- Vary the position of the correct answer across questions: roughly equally often first, second, third, and fourth. Never put the correct answer first for every question.",
  ].join("\n");
}

async function generateQuestionsViaChatProvider(args: {
  url: string;
  apiKey: string;
  model: string;
  topic: string;
  count: number;
}): Promise<GenerateQuizResult> {
  const { url, apiKey, model, topic, count } = args;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        temperature: 0.7,
        messages: [
          {
            role: "system",
            content:
              "You are a quiz question generator. Always respond with strict valid JSON matching the requested schema.",
          },
          {
            role: "user",
            content: buildQuizPrompt(topic, count),
          },
        ],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      return {
        ok: false,
        error: "Quiz generation provider returned an error",
        status: 502,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const rawContent = payload?.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string" || !rawContent.trim()) {
      return {
        ok: false,
        error: "Empty response from quiz generation provider",
        status: 502,
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripMarkdownFences(rawContent));
    } catch {
      return {
        ok: false,
        error: "Malformed JSON returned by quiz generation provider",
        status: 502,
      };
    }

    const rawQuestions =
      parsedJson !== null &&
      typeof parsedJson === "object" &&
      !Array.isArray(parsedJson)
        ? (parsedJson as { questions?: unknown }).questions
        : null;

    const questions = validateQuizQuestions(rawQuestions);
    if (!questions) {
      return {
        ok: false,
        error: "Invalid quiz questions returned by provider",
        status: 502,
      };
    }

    return { ok: true, questions };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError")
    ) {
      return {
        ok: false,
        error: "Quiz generation timed out",
        status: 504,
      };
    }
    return {
      ok: false,
      error: "Failed to contact quiz generation provider",
      status: 502,
    };
  }
}

export async function generateQuizQuestions(
  topic: string,
  count: number,
  env: Env,
): Promise<GenerateQuizResult> {
  const trimmedTopic = typeof topic === "string" ? topic.trim() : "";
  if (trimmedTopic.length < 1 || trimmedTopic.length > 60) {
    return {
      ok: false,
      error: "Topic must be between 1 and 60 characters",
      status: 400,
    };
  }

  const parsedCount =
    typeof count === "number" && Number.isFinite(count)
      ? Math.trunc(count)
      : 15;
  const clampedCount = Math.min(30, Math.max(5, parsedCount));
  const topicKey = normalizeTopicKey(trimmedTopic);

  // Popular topics repeat across rooms: serve them from D1 instead of paying
  // provider latency/cost again for up to 24h.
  const cached = await readQuizCache(env, topicKey, clampedCount);
  if (cached) {
    return { ok: true, questions: cached };
  }

  const groqKey = env.GROQ_API_KEY?.trim();
  const deepseekKey = env.DEEPSEEK_API_KEY?.trim();
  const quizBackendUrl = env.QUIZ_BACKEND_URL?.trim();

  const provider = groqKey
    ? { url: GROQ_API_URL, apiKey: groqKey, model: GROQ_MODEL }
    : deepseekKey
      ? { url: DEEPSEEK_API_URL, apiKey: deepseekKey, model: DEEPSEEK_MODEL }
      : null;
  if (provider) {
    const result = await generateQuestionsViaChatProvider({
      ...provider,
      topic: trimmedTopic,
      count: clampedCount,
    });
    if (result.ok) {
      await writeQuizCache(env, topicKey, clampedCount, result.questions);
    }
    return result;
  }

  if (quizBackendUrl) {
    const baseUrl = quizBackendUrl.replace(/\/+$/, "");
    try {
      const response = await fetch(`${baseUrl}/api/v1/quiz/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ topic: trimmedTopic, count: clampedCount }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      let payload: { ok?: unknown; error?: unknown; questions?: unknown } | null =
        null;
      try {
        payload = (await response.json()) as {
          ok?: unknown;
          error?: unknown;
          questions?: unknown;
        };
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          typeof payload?.error === "string" && payload.error.trim()
            ? payload.error
            : "Quiz backend returned an error";
        const status =
          response.status >= 400 && response.status < 600
            ? response.status
            : 502;
        return { ok: false, error: message, status };
      }

      const questions = validateQuizQuestions(payload?.questions);
      if (!questions) {
        return {
          ok: false,
          error: "Invalid quiz questions returned by backend",
          status: 502,
        };
      }

      await writeQuizCache(env, topicKey, clampedCount, questions);
      return { ok: true, questions };
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError")
      ) {
        return {
          ok: false,
          error: "Quiz generation timed out",
          status: 504,
        };
      }
      return {
        ok: false,
        error: "Failed to contact quiz backend",
        status: 502,
      };
    }
  }

  return {
    ok: false,
    error:
      "Quiz generation is not configured: set GROQ_API_KEY, DEEPSEEK_API_KEY, or QUIZ_BACKEND_URL",
    status: 503,
  };
}

export async function handleQuizRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (request.method !== "POST" || url.pathname !== "/api/v1/quiz/generate") {
    return null;
  }

  // This endpoint spends paid AI quota (Groq/DeepSeek); require a session so
  // anonymous callers can't burn it. In-app quiz generation runs inside
  // DuelRoom via generateQuizQuestions() directly and is unaffected.
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const body = await parseJsonBody<{ topic?: unknown; count?: unknown }>(request);
  if (!body) {
    return errorResponse("Invalid JSON body", 400);
  }

  const topic = typeof body.topic === "string" ? body.topic : "";
  let count = 15;
  if (typeof body.count === "number" && Number.isFinite(body.count)) {
    count = body.count;
  } else if (typeof body.count === "string" && body.count.trim() !== "") {
    const parsed = Number(body.count);
    if (Number.isFinite(parsed)) {
      count = parsed;
    }
  }

  const result = await generateQuizQuestions(topic, count, env);
  if (!result.ok) {
    return errorResponse(result.error, result.status);
  }

  return jsonResponse({ ok: true, questions: result.questions }, 200);
}
