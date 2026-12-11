import { env, runDurableObjectAlarm, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { PresenceServerMessage } from "../../shared/protocol";
import { connectWs, createTestProfile, setupTestDb } from "./helpers";

describe("MatchmakerDO & PresenceHubDO", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("rejects unauthenticated or non-upgrade /ws/presence requests and pairs 2 concurrent quick_match_join players without letting a 3rd steal the room", async () => {
    const noUpgrade = await SELF.fetch("https://example.com/ws/presence");
    expect(noUpgrade.status).toBe(426);

    const noToken = await SELF.fetch("https://example.com/ws/presence", {
      headers: { Upgrade: "websocket" },
    });
    expect(noToken.status).toBe(401);

    const p1 = await createTestProfile("QuickOne");
    const p2 = await createTestProfile("QuickTwo");
    const p3 = await createTestProfile("QuickThree");

    const ws1 = await connectWs<PresenceServerMessage>("/ws/presence", p1.token);
    await ws1.waitForType("presence_ready");

    const ws2 = await connectWs<PresenceServerMessage>("/ws/presence", p2.token);
    await ws2.waitForType("presence_ready");

    const ws3 = await connectWs<PresenceServerMessage>("/ws/presence", p3.token);
    const ready3 = await ws3.waitForType("presence_ready");
    expect(ready3.players.length).toBeGreaterThanOrEqual(3);

    // Concurrent quick_match_join from p1 and p2
    ws1.send({ type: "quick_match_join", gameType: "math" });
    ws2.send({ type: "quick_match_join", gameType: "math" });

    const [found1, found2] = await Promise.all([
      ws1.waitForType("quick_match_found"),
      ws2.waitForType("quick_match_found"),
    ]);

    expect(found1.roomId).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(found1.roomId).toBe(found2.roomId);
    expect(found1.gameType).toBe("math");
    expect(found1.isHost).not.toBe(found2.isHost);

    // 3rd player queues without stealing the room
    ws3.send({ type: "quick_match_join", gameType: "math" });
    const waiting3 = await ws3.waitForType("quick_match_waiting");
    expect(waiting3.gameType).toBe("math");

    ws3.send({ type: "quick_match_cancel" });
    await ws3.waitForType("quick_match_cancelled");

    ws1.close();
    ws2.close();
    ws3.close();
  });

  it("quick-matches every mode and never pairs players queued for different modes", async () => {
    const p1 = await createTestProfile("FlagsOne");
    const p2 = await createTestProfile("FlagsTwo");
    const p3 = await createTestProfile("MathThree");

    const ws1 = await connectWs<PresenceServerMessage>("/ws/presence", p1.token);
    await ws1.waitForType("presence_ready");
    const ws2 = await connectWs<PresenceServerMessage>("/ws/presence", p2.token);
    await ws2.waitForType("presence_ready");
    const ws3 = await connectWs<PresenceServerMessage>("/ws/presence", p3.token);
    await ws3.waitForType("presence_ready");

    // A math waiter must not be stolen by a flags queue.
    ws3.send({ type: "quick_match_join", gameType: "math" });
    await ws3.waitForType("quick_match_waiting");

    ws1.send({ type: "quick_match_join", gameType: "flags" });
    await ws1.waitForType("quick_match_waiting");
    ws2.send({ type: "quick_match_join", gameType: "flags" });

    const [found1, found2] = await Promise.all([
      ws1.waitForType("quick_match_found"),
      ws2.waitForType("quick_match_found"),
    ]);
    expect(found1.gameType).toBe("flags");
    expect(found1.roomId).toBe(found2.roomId);
    expect(found1.isHost).not.toBe(found2.isHost);

    ws3.send({ type: "quick_match_cancel" });
    await ws3.waitForType("quick_match_cancelled");

    ws1.close();
    ws2.close();
    ws3.close();
  });

  it("handles challenge_send -> challenge_respond accept/decline and throttled online_roster broadcasts", async () => {
    const p1 = await createTestProfile("ChalSender", "blue");
    const p2 = await createTestProfile("ChalTarget", "orange");

    const ws1 = await connectWs<PresenceServerMessage>("/ws/presence", p1.token);
    await ws1.waitForType("presence_ready");

    const ws2 = await connectWs<PresenceServerMessage>("/ws/presence", p2.token);
    await ws2.waitForType("presence_ready");

    // Status update marks roster dirty and throttled alarm flushes online_roster
    ws1.send({ type: "status_update", status: "in-lobby" });
    const hubStub = env.PRESENCE_HUB.get(env.PRESENCE_HUB.idFromName("global"));
    await runDurableObjectAlarm(hubStub);
    const roster = await ws2.waitForType("online_roster");
    const senderEntry = roster.players.find(
      (p) => p.profileId === p1.profile.id
    );
    expect(senderEntry?.status).toBe("in-lobby");

    // Challenge accept flow
    ws1.send({
      type: "challenge_send",
      toProfileId: p2.profile.id,
      gameType: "tug",
    });

    const sent = await ws1.waitForType("challenge_sent");
    const incoming = await ws2.waitForType("challenge_incoming");
    expect(sent.challengeId).toBe(incoming.challengeId);
    expect(incoming.fromProfileId).toBe(p1.profile.id);
    expect(incoming.gameType).toBe("tug");

    ws2.send({
      type: "challenge_respond",
      challengeId: incoming.challengeId,
      fromProfileId: p1.profile.id,
      accept: true,
      gameType: "tug",
    });

    const [acc1, acc2] = await Promise.all([
      ws1.waitForType("challenge_accepted"),
      ws2.waitForType("challenge_accepted"),
    ]);

    expect(acc1.roomId).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(acc1.roomId).toBe(acc2.roomId);
    expect(acc1.gameType).toBe("tug");
    expect(acc1.isHost).toBe(true);
    expect(acc2.isHost).toBe(false);

    // Challenge decline flow
    ws1.send({
      type: "challenge_send",
      toProfileId: p2.profile.id,
      gameType: "math",
    });
    const incoming2 = await ws2.waitForType("challenge_incoming");
    ws2.send({
      type: "challenge_respond",
      challengeId: incoming2.challengeId,
      fromProfileId: p1.profile.id,
      accept: false,
      gameType: "math",
    });
    const declined = await ws1.waitForType("challenge_declined");
    expect(declined.challengeId).toBe(incoming2.challengeId);
    expect(declined.byProfileId).toBe(p2.profile.id);

    // Flags challenge flow (regression: PresenceHub must accept "flags")
    ws1.send({
      type: "challenge_send",
      toProfileId: p2.profile.id,
      gameType: "flags",
    });
    const flagsIncoming = await ws2.waitForType("challenge_incoming");
    expect(flagsIncoming.gameType).toBe("flags");
    ws2.send({
      type: "challenge_respond",
      challengeId: flagsIncoming.challengeId,
      fromProfileId: p1.profile.id,
      accept: true,
      gameType: "flags",
    });
    const [flagsAcc1, flagsAcc2] = await Promise.all([
      ws1.waitForType("challenge_accepted"),
      ws2.waitForType("challenge_accepted"),
    ]);
    expect(flagsAcc1.roomId).toBe(flagsAcc2.roomId);
    expect(flagsAcc1.gameType).toBe("flags");
    expect(flagsAcc1.isHost).toBe(true);
    expect(flagsAcc2.isHost).toBe(false);

    ws1.close();
    ws2.close();
  });
});
