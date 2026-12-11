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

  it("GET /api/profiles/:id returns ratings + recentMatches (perspective scores, opponent names, newest first)", async () => {
    const { profile: target } = await createTestProfile("ProfileTarget");
    const { profile: opponent } = await createTestProfile("ProfileOpponent");
    const { profile: viewer, token: viewerToken } = await createTestProfile("ProfileViewer");
    const now = Date.now();

    // Per-mode ratings, inserted out of order to prove rating DESC ordering.
    for (const [gameType, rating, wins, losses] of [
      ["flags", 1050, 3, 1],
      ["math", 1200, 5, 2],
      ["quiz", 900, 1, 4],
    ] as const) {
      await env.DB.prepare(
        `INSERT INTO player_ratings (profile_id, game_type, rating, wins, losses, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
      )
        .bind(target.id, gameType, rating, wins, losses, now)
        .run();
    }

    // Older: target is player2 and wins 5-3 in math.
    await env.DB.prepare(
      `INSERT INTO matches (id, room_id, game_type, player1_id, player2_id, winner_id, p1_score, p2_score, reason, finished_at)
       VALUES ('m-old', 'room-old', 'math', ?1, ?2, ?2, 3, 5, 'timeout', ?3)`
    )
      .bind(opponent.id, target.id, now - 2000)
      .run();

    // Newer: target is player1 and loses 2-4 in flags.
    await env.DB.prepare(
      `INSERT INTO matches (id, room_id, game_type, player1_id, player2_id, winner_id, p1_score, p2_score, reason, finished_at)
       VALUES ('m-new', 'room-new', 'flags', ?1, ?2, ?3, 2, 4, 'timeout', ?4)`
    )
      .bind(target.id, opponent.id, opponent.id, now - 1000)
      .run();

    // Newest overall but does not involve the target — must be excluded.
    await env.DB.prepare(
      `INSERT INTO matches (id, room_id, game_type, player1_id, player2_id, winner_id, p1_score, p2_score, reason, finished_at)
       VALUES ('m-other', 'room-other', 'tug', ?1, ?2, ?1, 9, 0, 'tug_win', ?3)`
    )
      .bind(opponent.id, viewer.id, now)
      .run();

    const res = await apiFetch(`/api/profiles/${encodeURIComponent(target.id)}`, {
      headers: authHeaders(viewerToken),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      profile: { id: string; name: string };
      ratings: Array<{ gameType: string; rating: number; wins: number; losses: number }>;
      recentMatches: Array<{
        id: string;
        gameType: string;
        opponentId: string;
        opponentName: string | null;
        myScore: number;
        opponentScore: number;
        winnerId: string | null;
        reason: string;
        finishedAt: number;
      }>;
    };

    expect(body.profile.id).toBe(target.id);
    expect(body.ratings).toEqual([
      { gameType: "math", rating: 1200, wins: 5, losses: 2 },
      { gameType: "flags", rating: 1050, wins: 3, losses: 1 },
      { gameType: "quiz", rating: 900, wins: 1, losses: 4 },
    ]);

    expect(body.recentMatches.map((m) => m.id)).toEqual(["m-new", "m-old"]);
    expect(body.recentMatches[0]).toMatchObject({
      gameType: "flags",
      opponentId: opponent.id,
      opponentName: "ProfileOpponent",
      myScore: 2,
      opponentScore: 4,
      winnerId: opponent.id,
      reason: "timeout",
      finishedAt: now - 1000,
    });
    expect(body.recentMatches[1]).toMatchObject({
      gameType: "math",
      opponentId: opponent.id,
      opponentName: "ProfileOpponent",
      myScore: 5,
      opponentScore: 3,
      winnerId: target.id,
    });

    // No-token -> 401, unknown id -> 404 (also covered above, kept explicit).
    expect((await apiFetch(`/api/profiles/${encodeURIComponent(target.id)}`)).status).toBe(401);
    expect(
      (
        await apiFetch("/api/profiles/does-not-exist", {
          headers: authHeaders(viewerToken),
        })
      ).status
    ).toBe(404);
  });

  it("paginates recentMatches in pages of 10 via matchesOffset with hasMoreMatches", async () => {
    const { profile: target } = await createTestProfile("PagedTarget");
    const { profile: opponent } = await createTestProfile("PagedOpponent");
    const { token: viewerToken } = await createTestProfile("PagedViewer");
    const now = Date.now();

    // 12 matches, m0 newest ... m11 oldest.
    for (let i = 0; i < 12; i++) {
      await env.DB.prepare(
        `INSERT INTO matches (id, room_id, game_type, player1_id, player2_id, winner_id, p1_score, p2_score, reason, finished_at)
         VALUES (?1, ?2, 'math', ?3, ?4, ?3, 5, 1, 'timeout', ?5)`
      )
        .bind(`m${i}`, `room-${i}`, target.id, opponent.id, now - i * 1000)
        .run();
    }

    const first = await apiFetch(`/api/profiles/${encodeURIComponent(target.id)}`, {
      headers: authHeaders(viewerToken),
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      recentMatches: Array<{ id: string }>;
      hasMoreMatches: boolean;
    };
    expect(firstBody.recentMatches.map((m) => m.id)).toEqual([
      "m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9",
    ]);
    expect(firstBody.hasMoreMatches).toBe(true);

    const second = await apiFetch(
      `/api/profiles/${encodeURIComponent(target.id)}?matchesOffset=10`,
      { headers: authHeaders(viewerToken) }
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      recentMatches: Array<{ id: string }>;
      hasMoreMatches: boolean;
    };
    expect(secondBody.recentMatches.map((m) => m.id)).toEqual(["m10", "m11"]);
    expect(secondBody.hasMoreMatches).toBe(false);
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
