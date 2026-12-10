import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiFetch, authHeaders, createTestProfile, setupTestDb } from "./helpers";

async function seedLeaderboardPlayer(
  id: string,
  name: string,
  wins: number,
  losses: number
): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO profiles (id, name, avatar_color, wins, losses, streak_count, streak_days, created_at, last_active_at)
     VALUES (?1, ?2, 'green', ?3, ?4, 0, '', ?5, ?5)`
  )
    .bind(id, name, wins, losses, now)
    .run();
}

describe("profiles, search, and leaderboard", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("enforces case-insensitive username uniqueness on create and update", async () => {
    const { profile: alice } = await createTestProfile("Alice");

    // Duplicate case-insensitive on POST /api/profiles
    const dupRes = await apiFetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "alice", avatarColor: "blue" }),
    });
    expect(dupRes.status).toBe(409);

    // Duplicate case-insensitive on PATCH /api/profiles/me
    const { token: bobToken } = await createTestProfile("Bob");
    const patchDupRes = await apiFetch("/api/profiles/me", {
      method: "PATCH",
      headers: authHeaders(bobToken),
      body: JSON.stringify({ name: "ALICE" }),
    });
    expect(patchDupRes.status).toBe(409);

    // Valid rename works
    const patchOkRes = await apiFetch("/api/profiles/me", {
      method: "PATCH",
      headers: authHeaders(bobToken),
      body: JSON.stringify({ name: "Bobby", avatarColor: "orange" }),
    });
    expect(patchOkRes.status).toBe(200);
    const patchOkBody = (await patchOkRes.json()) as {
      profile: { name: string; avatarColor: string };
    };
    expect(patchOkBody.profile.name).toBe("Bobby");
    expect(patchOkBody.profile.avatarColor).toBe("orange");

    // Verify Alice wasn't affected
    expect(alice.name).toBe("Alice");
  });

  it("GET /api/profiles/:id returns fresh wins/losses/streak for another player (modal stats)", async () => {
    const { profile: target } = await createTestProfile("StatTarget");
    const { token: viewerToken } = await createTestProfile("StatViewer");

    // Simulate persisted match results accumulating server-side.
    await env.DB.prepare(
      "UPDATE profiles SET wins = 7, losses = 3, streak_count = 4 WHERE id = ?1"
    )
      .bind(target.id)
      .run();

    const res = await apiFetch(`/api/profiles/${encodeURIComponent(target.id)}`, {
      headers: authHeaders(viewerToken),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      profile: { id: string; name: string; wins: number; losses: number; streakCount: number };
    };
    expect(body.profile.id).toBe(target.id);
    expect(body.profile.name).toBe("StatTarget");
    expect(body.profile.wins).toBe(7);
    expect(body.profile.losses).toBe(3);
    expect(body.profile.streakCount).toBe(4);

    // Unauthenticated and unknown-id requests are rejected.
    const anonRes = await apiFetch(`/api/profiles/${encodeURIComponent(target.id)}`);
    expect(anonRes.status).toBe(401);

    const missingRes = await apiFetch("/api/profiles/does-not-exist", {
      headers: authHeaders(viewerToken),
    });
    expect(missingRes.status).toBe(404);
  });

  it("rejects stat mutations on PATCH /api/profiles/me", async () => {
    const { token } = await createTestProfile("StatTester");

    for (const payload of [
      { wins: 10 },
      { losses: 5 },
      { streakCount: 7 },
      { streak_count: 7 },
      { id: "forged-id" },
    ]) {
      const res = await apiFetch("/api/profiles/me", {
        method: "PATCH",
        headers: authHeaders(token),
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
    }
  });

  it("GET /api/profiles/check-name checks availability case-insensitively and supports excludeId", async () => {
    const { profile: alice } = await createTestProfile("Alice");

    const takenRes = await apiFetch("/api/profiles/check-name?name=alice");
    expect(takenRes.status).toBe(200);
    expect(await takenRes.json()).toEqual({ available: false });

    const excludedRes = await apiFetch(
      `/api/profiles/check-name?name=alice&excludeId=${encodeURIComponent(alice.id)}`
    );
    expect(excludedRes.status).toBe(200);
    expect(await excludedRes.json()).toEqual({ available: true });

    const freeRes = await apiFetch("/api/profiles/check-name?name=Charlie");
    expect(freeRes.status).toBe(200);
    expect(await freeRes.json()).toEqual({ available: true });
  });

  it("GET /api/profiles/search enforces >= 2 trimmed chars, excludes self, and caps at 20", async () => {
    const { profile: self, token } = await createTestProfile("DuelSelf");

    // Short / whitespace queries rejected with 400
    for (const q of ["", "a", "  a  "]) {
      const res = await apiFetch(`/api/profiles/search?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(token),
      });
      expect(res.status).toBe(400);
    }

    // Seed 25 matching profiles ("DuelUser01" .. "DuelUser25")
    for (let i = 1; i <= 25; i++) {
      await seedLeaderboardPlayer(
        `duel-user-${i}`,
        `DuelUser${String(i).padStart(2, "0")}`,
        i,
        0
      );
    }

    const searchRes = await apiFetch("/api/profiles/search?q=Duel&limit=50", {
      headers: authHeaders(token),
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      profiles: Array<{ id: string; name: string }>;
    };
    expect(searchBody.profiles.length).toBe(20);
    expect(searchBody.profiles.some((p) => p.id === self.id)).toBe(false);

    // Wildcard characters should be escaped, not match all Duel* profiles
    const wildcardRes = await apiFetch(
      `/api/profiles/search?q=${encodeURIComponent("%_")}`,
      { headers: authHeaders(token) }
    );
    expect(wildcardRes.status).toBe(200);
    const wildcardBody = (await wildcardRes.json()) as {
      profiles: Array<{ id: string }>;
    };
    expect(wildcardBody.profiles.length).toBe(0);
  });

  it("GET /api/leaderboard orders by wins DESC, losses ASC, excludes 0/0, and paginates with limit <= 50", async () => {
    await seedLeaderboardPlayer("p-zero", "ZeroPlayer", 0, 0);
    await seedLeaderboardPlayer("p-loss", "OnlyLosses", 0, 2);
    await seedLeaderboardPlayer("p-5-3", "FiveThree", 5, 3);
    await seedLeaderboardPlayer("p-5-1", "FiveOne", 5, 1);
    await seedLeaderboardPlayer("p-10-2", "TenTwo", 10, 2);

    const page1Res = await apiFetch("/api/leaderboard?limit=2&offset=0");
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      entries: Array<{ id: string; name: string; wins: number; losses: number }>;
      hasMore: boolean;
    };
    expect(page1.hasMore).toBe(true);
    expect(page1.entries.map((e) => e.id)).toEqual(["p-10-2", "p-5-1"]);

    const page2Res = await apiFetch("/api/leaderboard?limit=2&offset=2");
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      entries: Array<{ id: string }>;
      hasMore: boolean;
    };
    expect(page2.hasMore).toBe(false);
    expect(page2.entries.map((e) => e.id)).toEqual(["p-5-3", "p-loss"]);
    expect(page2.entries.some((e) => e.id === "p-zero")).toBe(false);

    // Seed enough players to verify limit is capped at 50
    for (let i = 1; i <= 52; i++) {
      await seedLeaderboardPlayer(`bulk-${i}`, `BulkPlayer${i}`, 1, i);
    }
    const cappedRes = await apiFetch("/api/leaderboard?limit=100&offset=0");
    expect(cappedRes.status).toBe(200);
    const capped = (await cappedRes.json()) as {
      entries: Array<{ id: string }>;
      hasMore: boolean;
    };
    expect(capped.entries.length).toBe(50);
    expect(capped.hasMore).toBe(true);
  });
});
