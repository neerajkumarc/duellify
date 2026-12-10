import { env, runDurableObjectAlarm } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { DuelServerMessage } from "../../shared/protocol";
import { connectWs, createTestProfile, setupTestDb, type TestWsClient } from "./helpers";

type Ws = TestWsClient<DuelServerMessage>;

async function setupTttMatch(roomId: string, rounds: number) {
  const host = await createTestProfile("TttHost");
  const guest = await createTestProfile("TttGuest");

  const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
  const initRes = await stub.fetch("https://duel-room/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      roomId,
      hostProfileId: host.profile.id,
      gameType: "ttt",
      questionCount: rounds,
    }),
  });
  expect(initRes.ok).toBe(true);

  const wsHost = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, host.token);
  const hostState = await wsHost.waitForType("room_state");
  expect(hostState.gameType).toBe("ttt");
  expect(hostState.questionCount).toBe(rounds);
  expect(hostState.ttt?.roundsTotal).toBe(rounds);

  const wsGuest = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, guest.token);
  const guestState = await wsGuest.waitForType("room_state");
  expect(guestState.gameType).toBe("ttt");

  wsHost.send({ type: "start_game", gameType: "ttt", questionCount: rounds });
  await wsHost.waitForType("game_starting");
  await wsGuest.waitForType("game_starting");

  expect(await runDurableObjectAlarm(stub)).toBe(true);

  const startHost = await wsHost.waitForType("ttt_state");
  const startGuest = await wsGuest.waitForType("ttt_state");
  expect(startHost.ttt.board).toEqual(Array(9).fill(null));
  expect(startHost.ttt.round).toBe(1);
  expect(startHost.ttt.roundsTotal).toBe(rounds);
  expect(startHost.ttt.starterProfileId).toBe(host.profile.id);
  expect(startHost.ttt.turnProfileId).toBe(host.profile.id);
  expect(startGuest.ttt.turnProfileId).toBe(host.profile.id);

  return { host, guest, wsHost, wsGuest, stub };
}

async function move(wsHost: Ws, wsGuest: Ws, byHost: boolean, cellIndex: number) {
  (byHost ? wsHost : wsGuest).send({ type: "ttt_move", cellIndex });
  const hostState = await wsHost.waitForType("ttt_state");
  const guestState = await wsGuest.waitForType("ttt_state");
  expect(guestState.ttt.board).toEqual(hostState.ttt.board);
  return hostState.ttt;
}

describe("Tic-Tac-Toe DuelRoom mode", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("plays a best-of-3 to an early clinch with reason ttt_complete", async () => {
    const { host, guest, wsHost, wsGuest } = await setupTttMatch("TTTBO31A", 3);

    // Out-of-turn move is rejected (round 1 starts with the host).
    wsGuest.send({ type: "ttt_move", cellIndex: 4 });
    const turnErr = await wsGuest.waitForType("error");
    expect(turnErr.code).toBe("NOT_YOUR_TURN");

    // Round 1: host (X) starts and takes the top row.
    let snap = await move(wsHost, wsGuest, true, 0);
    expect(snap.board[0]).toBe("X");
    expect(snap.turnProfileId).toBe(guest.profile.id);

    // Occupied cell is rejected on the guest's turn.
    wsGuest.send({ type: "ttt_move", cellIndex: 0 });
    const occupiedErr = await wsGuest.waitForType("error");
    expect(occupiedErr.code).toBe("CELL_OCCUPIED");

    await move(wsHost, wsGuest, false, 3);
    await move(wsHost, wsGuest, true, 1);
    await move(wsHost, wsGuest, false, 4);
    snap = await move(wsHost, wsGuest, true, 2);

    expect(snap.roundWinnerId).toBe(host.profile.id);
    expect(snap.roundDraw).toBe(false);
    expect(snap.hostWins).toBe(1);
    expect(snap.guestWins).toBe(0);
    expect(snap.turnProfileId).toBeNull();
    expect(snap.matchDecided).toBe(false);

    // Round wins mirror into players.score via score_update.
    const scoreUpdate = await wsHost.waitForType("score_update");
    expect(scoreUpdate.players.find((p) => p.profileId === host.profile.id)?.score).toBe(1);
    expect(scoreUpdate.players.find((p) => p.profileId === guest.profile.id)?.score).toBe(0);

    // ttt_next_round is idempotent: guest sends it for round 1 twice and the
    // match always advances exactly one round, with the guest starting round 2.
    wsGuest.send({ type: "ttt_next_round", round: 1 });
    snap = (await wsHost.waitForType("ttt_state")).ttt;
    await wsGuest.waitForType("ttt_state");
    expect(snap.round).toBe(2);
    expect(snap.board).toEqual(Array(9).fill(null));
    expect(snap.starterProfileId).toBe(guest.profile.id);
    expect(snap.turnProfileId).toBe(guest.profile.id);
    expect(snap.hostWins).toBe(1);
    expect(snap.guestWins).toBe(0);

    wsGuest.send({ type: "ttt_next_round", round: 1 });
    snap = (await wsHost.waitForType("ttt_state")).ttt;
    await wsGuest.waitForType("ttt_state");
    expect(snap.round).toBe(2);
    expect(snap.board).toEqual(Array(9).fill(null));

    // Round 2: guest (O) starts and takes the middle row.
    await move(wsHost, wsGuest, false, 4);
    await move(wsHost, wsGuest, true, 0);
    await move(wsHost, wsGuest, false, 3);
    await move(wsHost, wsGuest, true, 1);
    snap = await move(wsHost, wsGuest, false, 5);
    expect(snap.roundWinnerId).toBe(guest.profile.id);
    expect(snap.hostWins).toBe(1);
    expect(snap.guestWins).toBe(1);
    expect(snap.matchDecided).toBe(false);
    await wsHost.waitForType("score_update");

    wsHost.send({ type: "ttt_next_round", round: 2 });
    snap = (await wsHost.waitForType("ttt_state")).ttt;
    await wsGuest.waitForType("ttt_state");
    expect(snap.round).toBe(3);
    expect(snap.starterProfileId).toBe(host.profile.id);
    expect(snap.turnProfileId).toBe(host.profile.id);

    // Round 3: host wins again -> 2-1 clinches the best-of-3 immediately.
    await move(wsHost, wsGuest, true, 0);
    await move(wsHost, wsGuest, false, 3);
    await move(wsHost, wsGuest, true, 1);
    await move(wsHost, wsGuest, false, 4);
    snap = await move(wsHost, wsGuest, true, 2);
    expect(snap.roundWinnerId).toBe(host.profile.id);
    expect(snap.hostWins).toBe(2);
    expect(snap.guestWins).toBe(1);
    expect(snap.matchDecided).toBe(true);

    const endHost = await wsHost.waitForType("match_end");
    const endGuest = await wsGuest.waitForType("match_end");
    expect(endHost.reason).toBe("ttt_complete");
    expect(endHost.winnerId).toBe(host.profile.id);
    expect(endHost.tied).toBe(false);
    expect(endHost.finalScores[host.profile.id].score).toBe(2);
    expect(endHost.finalScores[guest.profile.id].score).toBe(1);
    expect(endGuest.reason).toBe("ttt_complete");
    expect(endGuest.winnerId).toBe(host.profile.id);

    wsHost.close();
    wsGuest.close();
  });

  it("counts a drawn round as played with no wins and advances the round", async () => {
    const { host, guest, wsHost, wsGuest } = await setupTttMatch("TTTDRAW1", 3);

    // Scripted drawn board (host X starts):
    //   X O X
    //   X O O
    //   O X X
    const script: Array<{ byHost: boolean; cell: number }> = [
      { byHost: true, cell: 0 },
      { byHost: false, cell: 1 },
      { byHost: true, cell: 2 },
      { byHost: false, cell: 4 },
      { byHost: true, cell: 3 },
      { byHost: false, cell: 5 },
      { byHost: true, cell: 7 },
      { byHost: false, cell: 6 },
    ];
    for (const step of script) {
      await move(wsHost, wsGuest, step.byHost, step.cell);
    }
    const snap = await move(wsHost, wsGuest, true, 8);
    expect(snap.board).toEqual(["X", "O", "X", "X", "O", "O", "O", "X", "X"]);
    expect(snap.roundDraw).toBe(true);
    expect(snap.roundWinnerId).toBeNull();
    expect(snap.hostWins).toBe(0);
    expect(snap.guestWins).toBe(0);
    expect(snap.turnProfileId).toBeNull();
    expect(snap.matchDecided).toBe(false);

    wsHost.send({ type: "ttt_next_round", round: 1 });
    const next = (await wsHost.waitForType("ttt_state")).ttt;
    await wsGuest.waitForType("ttt_state");
    expect(next.round).toBe(2);
    expect(next.board).toEqual(Array(9).fill(null));
    expect(next.starterProfileId).toBe(guest.profile.id);
    expect(next.turnProfileId).toBe(guest.profile.id);
    expect(next.roundDraw).toBe(false);
    expect(next.hostWins).toBe(0);
    expect(next.guestWins).toBe(0);

    // Reconnecting via join resyncs the snapshot on room_state.
    wsGuest.send({ type: "join" });
    const resynced = await wsGuest.waitForType("room_state");
    expect(resynced.gameType).toBe("ttt");
    expect(resynced.ttt?.round).toBe(2);
    expect(resynced.ttt?.starterProfileId).toBe(guest.profile.id);
    expect(resynced.currentQuestion).toBeNull();

    expect(host.profile.id).not.toBe(guest.profile.id);
    wsHost.close();
    wsGuest.close();
  });
});
