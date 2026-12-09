import { beforeEach, describe, expect, it } from "vitest";
import { apiFetch, authHeaders, createTestProfile, setupTestDb } from "./helpers";

describe("health, 404, and bearer auth", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("GET /api/health returns 200 { ok: true, db: true }", async () => {
    const res = await apiFetch("/api/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, db: true });
  });

  it("unknown /api/* route returns 404 JSON", async () => {
    const res = await apiFetch("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { ok?: boolean; error?: string };
    expect(body.ok).toBe(false);
    expect(typeof body.error).toBe("string");
  });

  it("POST /api/profiles issues a signed token and GET /api/profiles/me succeeds with it", async () => {
    const { profile, token } = await createTestProfile("Alice", "purple");
    expect(profile.id).toBeTruthy();
    expect(profile.name).toBe("Alice");
    expect(profile.avatarColor).toBe("purple");
    expect(token.split(".").length).toBe(2);

    const meRes = await apiFetch("/api/profiles/me", {
      headers: authHeaders(token),
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { profile: { id: string; name: string } };
    expect(meBody.profile.id).toBe(profile.id);
    expect(meBody.profile.name).toBe("Alice");
  });

  it("rejects missing, malformed, or tampered bearer tokens with 401", async () => {
    const { token } = await createTestProfile("TokenOwner");
    const [payloadPart, sigPart] = token.split(".");

    // Tamper signature by flipping the first character
    const flippedSigChar = sigPart[0] === "A" ? "B" : "A";
    const tamperedSigToken = `${payloadPart}.${flippedSigChar}${sigPart.slice(1)}`;

    // Tamper payload by replacing with another base64url JSON payload
    const fakePayload = btoa(JSON.stringify({ sub: "00000000-0000-0000-0000-000000000000", iat: 1 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const tamperedPayloadToken = `${fakePayload}.${sigPart}`;

    const badAuthHeaders: Array<Record<string, string>> = [
      {},
      { Authorization: "" },
      { Authorization: "Basic abc123" },
      { Authorization: "Bearer " },
      { Authorization: "Bearer not-a-jwt-or-hmac" },
      { Authorization: "Bearer a.b.c" },
      { Authorization: `Bearer ${tamperedSigToken}` },
      { Authorization: `Bearer ${tamperedPayloadToken}` },
    ];

    for (const headers of badAuthHeaders) {
      const res = await apiFetch("/api/profiles/me", { headers });
      expect(res.status).toBe(401);
    }
  });
});
