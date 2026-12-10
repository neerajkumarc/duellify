import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { generateQuizQuestions } from "../src/routes/quiz";
import { apiFetch, createTestProfile, setupTestDb } from "./helpers";

describe("POST /api/v1/quiz/generate", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates topic input and returns 400 on invalid topic", async () => {
    const { token } = await createTestProfile("QuizValidator");
    const emptyRes = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ topic: "   ", count: 5 }),
    });
    expect(emptyRes.status).toBe(400);

    const longRes = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ topic: "x".repeat(61), count: 5 }),
    });
    expect(longRes.status).toBe(400);
  });

  it("rejects unauthenticated calls (endpoint spends AI quota)", async () => {
    const res = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "Astronomy", count: 5 }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 503 when neither GROQ_API_KEY, DEEPSEEK_API_KEY nor QUIZ_BACKEND_URL is configured", async () => {
    // Env-independent: .dev.vars may contain a real GROQ_API_KEY, so strip all
    // provider config explicitly instead of relying on the test env being bare.
    const result = await generateQuizQuestions("Solar System", 5, {
      ...env,
      GROQ_API_KEY: undefined,
      DEEPSEEK_API_KEY: undefined,
      QUIZ_BACKEND_URL: undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(503);
      expect(result.error).toContain("GROQ_API_KEY");
      expect(result.error).toContain("DEEPSEEK_API_KEY");
      expect(result.error).toContain("QUIZ_BACKEND_URL");
    }
  });

  it("parses and validates mocked DeepSeek response cleanly", async () => {
    const mockQuestions = [
      {
        expression: "Which planet is closest to the Sun?",
        options: ["Mercury", "Venus", "Earth", "Mars"],
        answer: "Mercury",
      },
      {
        expression: "Which planet has the most prominent rings?",
        options: ["Jupiter", "Saturn", "Uranus", "Neptune"],
        answer: "Saturn",
      },
    ];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ questions: mockQuestions }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const ctx = createExecutionContext();
    const { token } = await createTestProfile("QuizCaller");
    const req = new Request("https://example.com/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ topic: "Astronomy", count: 5 }),
    });

    const res = await worker.fetch(
      req,
      { ...env, DEEPSEEK_API_KEY: "test-deepseek-key" },
      ctx
    );
    await waitOnExecutionContext(ctx);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      questions: typeof mockQuestions;
    };
    expect(body.ok).toBe(true);
    // Options are shuffled server-side; compare unordered option sets.
    const sorted = (qs: typeof mockQuestions) =>
      qs.map((q) => ({ ...q, options: [...q.options].sort() }));
    expect(sorted(body.questions)).toEqual(sorted(mockQuestions));
    for (const q of body.questions) expect(q.options).toContain(q.answer);
  });

  it("rejects malformed DeepSeek responses whose answer is not in options", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  questions: [
                    {
                      expression: "Capital of France?",
                      options: ["Berlin", "Madrid", "Rome", "Lisbon"],
                      answer: "Paris",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const ctx = createExecutionContext();
    const { token } = await createTestProfile("QuizCaller");
    const req = new Request("https://example.com/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ topic: "Geography", count: 5 }),
    });

    const res = await worker.fetch(
      req,
      { ...env, DEEPSEEK_API_KEY: "test-deepseek-key" },
      ctx
    );
    await waitOnExecutionContext(ctx);

    expect(res.status).toBeGreaterThanOrEqual(400);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  it("uses Groq as primary provider when GROQ_API_KEY is set", async () => {
    const mockQuestions = [
      {
        expression: "Which planet is closest to the Sun?",
        options: ["Mercury", "Venus", "Earth", "Mars"],
        answer: "Mercury",
      },
      {
        expression: "Which planet has the most prominent rings?",
        options: ["Jupiter", "Saturn", "Uranus", "Neptune"],
        answer: "Saturn",
      },
    ];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ questions: mockQuestions }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    // Both keys set: Groq must win over DeepSeek.
    const result = await generateQuizQuestions("Astronomy", 5, {
      ...env,
      GROQ_API_KEY: "test-groq-key",
      DEEPSEEK_API_KEY: "test-deepseek-key",
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      "https://api.groq.com/openai/v1/chat/completions"
    );
    const sentBody = JSON.parse(
      String(fetchSpy.mock.calls[0]?.[1]?.body)
    ) as { model?: unknown; temperature?: unknown };
    expect(sentBody.model).toBe("openai/gpt-oss-120b");
    expect(sentBody.temperature).toBe(0.7);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const sorted = (qs: typeof mockQuestions) =>
        qs.map((q) => ({ ...q, options: [...q.options].sort() }));
      expect(sorted(result.questions)).toEqual(sorted(mockQuestions));
      for (const q of result.questions) expect(q.options).toContain(q.answer);
    }
  });

  it("rejects malformed Groq responses whose answer is not in options", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  questions: [
                    {
                      expression: "Capital of France?",
                      options: ["Berlin", "Madrid", "Rome", "Lisbon"],
                      answer: "Paris",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await generateQuizQuestions("Geography", 5, {
      ...env,
      GROQ_API_KEY: "test-groq-key",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(502);
      expect(result.error).toBe(
        "Invalid quiz questions returned by provider"
      );
    }
  });

  it("rejects malformed JSON in Groq response content", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "not-json{" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await generateQuizQuestions("Geography", 5, {
      ...env,
      GROQ_API_KEY: "test-groq-key",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(502);
    }
  });
});
