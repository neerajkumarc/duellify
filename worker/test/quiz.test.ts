import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { apiFetch, setupTestDb } from "./helpers";

describe("POST /api/v1/quiz/generate", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates topic input and returns 400 on invalid topic", async () => {
    const emptyRes = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "   ", count: 5 }),
    });
    expect(emptyRes.status).toBe(400);

    const longRes = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "x".repeat(61), count: 5 }),
    });
    expect(longRes.status).toBe(400);
  });

  it("returns 503 when neither DEEPSEEK_API_KEY nor QUIZ_BACKEND_URL is configured", async () => {
    const res = await apiFetch("/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "Solar System", count: 5 }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(typeof body.error).toBe("string");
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
    const req = new Request("https://example.com/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    expect(body.questions).toEqual(mockQuestions);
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
    const req = new Request("https://example.com/api/v1/quiz/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
});
