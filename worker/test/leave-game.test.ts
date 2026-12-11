import { env, runDurableObjectAlarm } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { DuelServerMessage } from "../../shared/protocol";
import {
  connectWs,
  createTestProfile,
  setupTestDb,
  type TestWsClient,
} from "./helpers";

async function collectAfterDelay(
  ws: TestWsClient<DuelServerMessage>,
  ms = 300,
): Promise<DuelServerMessage[]> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return ws.drain();
}

describe("explicit leave_game", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("forfeits a started math match immediately when P2 leaves, without waiting for the abandon alarm", async () => {
    const roomId = "LEAVE001";
    const p1 = await createTestProfile("LeaveHost");
    const p2 = await createTestProfile("LeaveGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token,
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token,
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("question");
    await ws2.waitForType("question");

    // No alarm is run after this: the forfeit must arrive right away.
    ws2.send({ type: "leave_game" });

    const end1 = await ws1.waitForType("match_end");
    expect(end1.reason).toBe("forfeit");
    expect(end1.winnerId).toBe(p1.profile.id);
    expect(end1.tied).toBe(false);
    expect(end1.finalScores[p1.profile.id].wins).toBe(1);
    expect(end1.finalScores[p2.profile.id].losses).toBe(1);

    // match_end is broadcast to both sockets, including the leaver's.
    const end2 = await ws2.waitForType("match_end");
    expect(end2.reason).toBe("forfeit");
    expect(end2.winnerId).toBe(p1.profile.id);

    ws1.close();
    ws2.close();
  });

  it("forfeits during countdown when a player leaves before play starts", async () => {
    const roomId = "LEAVE002";
    const p1 = await createTestProfile("CountdownHost");
    const p2 = await createTestProfile("CountdownGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token,
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token,
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    // Still in countdown: the start alarm has not fired.
    ws1.send({ type: "leave_game" });

    const end2 = await ws2.waitForType("match_end");
    expect(end2.reason).toBe("forfeit");
    expect(end2.winnerId).toBe(p2.profile.id);
    expect(end2.tied).toBe(false);

    ws1.close();
    ws2.close();
  });

  it("forfeits during countdown when a player's socket drops abruptly (no leave_game)", async () => {
    const roomId = "LEAVEDROP";
    const p1 = await createTestProfile("DropHost");
    const p2 = await createTestProfile("DropGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token,
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token,
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    // Still in countdown (start alarm not run): P1's tab dies — plain socket
    // close, no leave_game. Server must mark disconnected and, once the
    // abandon alarm fires, forfeit P1 so P2 is not stuck on the countdown.
    ws1.close();
    const presence = await ws2.waitForMessage(
      (m) =>
        m.type === "player_presence" &&
        m.profileId === p1.profile.id &&
        m.connected === false,
    );
    expect(presence.type).toBe("player_presence");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    // First alarm run is the countdown->playing flip (due before the abandon
    // deadline); the second surfaces the abandon candidate and forfeits.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const end2 = await ws2.waitForType("match_end");
    expect(end2.reason).toBe("forfeit");
    expect(end2.winnerId).toBe(p2.profile.id);

    ws2.close();
  });

  it("marks the leaver disconnected in lobby without ending the match", async () => {
    const roomId = "LEAVELOB";
    const p1 = await createTestProfile("LobbyHost");
    const p2 = await createTestProfile("LobbyGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token,
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token,
    );
    await ws2.waitForType("room_state");

    ws2.send({ type: "leave_game" });

    const presence = await ws1.waitForMessage(
      (m) =>
        m.type === "player_presence" &&
        m.profileId === p2.profile.id &&
        m.connected === false,
    );
    expect(presence.type).toBe("player_presence");
    if (presence.type === "player_presence") {
      expect(
        presence.players.find((p) => p.profileId === p2.profile.id)
          ?.connected,
      ).toBe(false);
      expect(
        presence.players.find((p) => p.profileId === p1.profile.id)
          ?.connected,
      ).toBe(true);
    }

    // No match_end was broadcast for a lobby leave.
    const drained = ws1.drain();
    expect(drained.some((m) => m.type === "match_end")).toBe(false);

    // The room is still in lobby for the remaining player.
    ws1.send({ type: "join" });
    const state = await ws1.waitForType("room_state");
    expect(state.phase).toBe("lobby");

    ws1.close();
    ws2.close();
  });

  it("is idempotent: double leave and leave after finish do not re-finish or crash", async () => {
    const roomId = "LEAVEDBL";
    const p1 = await createTestProfile("DoubleHost");
    const p2 = await createTestProfile("DoubleGuest");

    const ws1 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p1.token,
    );
    await ws1.waitForType("room_state");

    const ws2 = await connectWs<DuelServerMessage>(
      `/ws/room/${roomId}`,
      p2.token,
    );
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "math" });
    await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("question");
    await ws2.waitForType("question");

    ws2.send({ type: "leave_game" });
    const end1 = await ws1.waitForType("match_end");
    expect(end1.reason).toBe("forfeit");
    expect(end1.winnerId).toBe(p1.profile.id);
    await ws2.waitForType("match_end");
    ws1.drain();
    ws2.drain();

    // Double leave from the same player, plus a leave from the winner —
    // both after match_end. Neither may error nor emit a second match_end.
    ws2.send({ type: "leave_game" });
    ws1.send({ type: "leave_game" });

    const extra1 = await collectAfterDelay(ws1);
    const extra2 = await collectAfterDelay(ws2);
    expect(extra1.some((m) => m.type === "match_end")).toBe(false);
    expect(extra2.some((m) => m.type === "match_end")).toBe(false);
    expect(extra1.some((m) => m.type === "error")).toBe(false);
    expect(extra2.some((m) => m.type === "error")).toBe(false);

    // The room is still alive and finished with the original result.
    ws1.send({ type: "join" });
    const state = await ws1.waitForType("room_state");
    expect(state.phase).toBe("finished");
    expect(state.winnerId).toBe(p1.profile.id);
    expect(state.reason).toBe("forfeit");

    // Exactly one persisted match row.
    const matchCount = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM matches WHERE room_id = ?1",
    )
      .bind(roomId)
      .first<{ cnt: number }>();
    expect(matchCount?.cnt).toBe(1);

    ws1.close();
    ws2.close();
  });
});
