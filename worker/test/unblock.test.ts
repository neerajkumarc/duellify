import { env, runDurableObjectAlarm } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { roomIdToSeed } from "../../shared/math";
import type { DuelServerMessage } from "../../shared/protocol";
import {
  UNBLOCK_EXIT_ROW,
  UNBLOCK_HINT_MOVE_PENALTY,
  UNBLOCK_PUZZLES_PER_MATCH,
  UNBLOCK_SIZE,
  UNBLOCK_TARGET_X,
  applyUnblockMove,
  countUnblockOptimalMoves,
  findUnblockHint,
  generateUnblockPuzzle,
  isUnblockSolved,
  legalSlideRange,
  type UnblockBlock,
} from "../../shared/unblock";
import { connectWs, createTestProfile, setupTestDb } from "./helpers";

type Move = { blockId: number; toX: number; toY: number };
type UnblockStateMsg = Extract<DuelServerMessage, { type: "unblock_state" }>;

// Independent per-cell BFS solver (test-side): returns a full solution path
// using only applyUnblockMove, so generation is checked against replay.
function solvePath(blocks: UnblockBlock[]): Move[] {
  const keyOf = (bs: UnblockBlock[]) => bs.map((b) => `${b.x},${b.y}`).join(";");
  const startKey = keyOf(blocks);
  const cameFrom = new Map<string, string | null>([[startKey, null]]);
  const moveTo = new Map<string, Move>();
  const byKey = new Map<string, UnblockBlock[]>([[startKey, blocks]]);
  let frontier = [startKey];
  while (frontier.length) {
    const next: string[] = [];
    for (const key of frontier) {
      const state = byKey.get(key)!;
      for (const block of state) {
        const candidates = block.horizontal
          ? [
              { toX: block.x - 1, toY: block.y },
              { toX: block.x + 1, toY: block.y },
            ]
          : [
              { toX: block.x, toY: block.y - 1 },
              { toX: block.x, toY: block.y + 1 },
            ];
        for (const { toX, toY } of candidates) {
          const nb = applyUnblockMove(state, block.id, toX, toY);
          if (!nb) continue;
          const nk = keyOf(nb);
          if (cameFrom.has(nk)) continue;
          cameFrom.set(nk, key);
          moveTo.set(nk, { blockId: block.id, toX, toY });
          byKey.set(nk, nb);
          if (isUnblockSolved(nb)) {
            const path: Move[] = [];
            let cur = nk;
            while (cur !== startKey) {
              path.unshift(moveTo.get(cur)!);
              cur = cameFrom.get(cur)!;
            }
            return path;
          }
          next.push(nk);
        }
      }
    }
    frontier = next;
  }
  throw new Error("puzzle is unsolvable");
}

function expectValidBlocks(blocks: UnblockBlock[]): void {
  const seen = new Set<string>();
  const ids = new Set<number>();
  for (const b of blocks) {
    expect(ids.has(b.id)).toBe(false);
    ids.add(b.id);
    expect(Number.isInteger(b.x) && Number.isInteger(b.y)).toBe(true);
    expect(b.len === 2 || b.len === 3).toBe(true);
    for (let k = 0; k < b.len; k++) {
      const cx = b.horizontal ? b.x + k : b.x;
      const cy = b.horizontal ? b.y : b.y + k;
      expect(cx).toBeGreaterThanOrEqual(0);
      expect(cx).toBeLessThan(UNBLOCK_SIZE);
      expect(cy).toBeGreaterThanOrEqual(0);
      expect(cy).toBeLessThan(UNBLOCK_SIZE);
      const cell = `${cx},${cy}`;
      expect(seen.has(cell)).toBe(false);
      seen.add(cell);
    }
  }
  const target = blocks.find((b) => b.id === 0)!;
  expect(target.horizontal).toBe(true);
  expect(target.len).toBe(2);
  expect(target.y).toBe(UNBLOCK_EXIT_ROW);
  expect(target.x).toBeLessThan(UNBLOCK_TARGET_X);
}

describe("unblock puzzle generation", () => {
  it("deals three puzzles per match", () => {
    expect(UNBLOCK_PUZZLES_PER_MATCH).toBe(3);
  });

  it("deals valid, unsolved boards with the target on the exit row", () => {
    for (let index = 0; index < UNBLOCK_PUZZLES_PER_MATCH; index++) {
      for (const seed of [1, 42, 7777]) {
        const puzzle = generateUnblockPuzzle(index, seed);
        expectValidBlocks(puzzle.blocks);
        expect(isUnblockSolved(puzzle.blocks)).toBe(false);
      }
    }
  });

  it("is deterministic for the same (index, seed) and differs across indexes", () => {
    expect(generateUnblockPuzzle(1, 4242)).toEqual(generateUnblockPuzzle(1, 4242));
    const p0 = generateUnblockPuzzle(0, 555);
    const p1 = generateUnblockPuzzle(1, 555);
    const p2 = generateUnblockPuzzle(2, 555);
    expect(p1.blocks).not.toEqual(p0.blocks);
    expect(p2.blocks).not.toEqual(p1.blocks);
    expect(p2.blocks).not.toEqual(p0.blocks);
  });

  it("verifies optimal move counts escalate by puzzle index", () => {
    const bands: Array<readonly [number, number]> = [
      [4, 6],
      [7, 10],
      [11, 15],
    ];
    for (let index = 0; index < UNBLOCK_PUZZLES_PER_MATCH; index++) {
      for (const seed of [1, 42, 7777]) {
        const puzzle = generateUnblockPuzzle(index, seed);
        // Independent replay: the shortest path length must equal the
        // claimed optimum, and land inside this puzzle's band.
        const path = solvePath(puzzle.blocks);
        expect(path).toHaveLength(puzzle.optimalMoves);
        expect(countUnblockOptimalMoves(puzzle.blocks)).toBe(puzzle.optimalMoves);
        const [lo, hi] = bands[index];
        expect(puzzle.optimalMoves).toBeGreaterThanOrEqual(lo);
        expect(puzzle.optimalMoves).toBeLessThanOrEqual(hi);
      }
    }
  }, 60_000);

  it("hint steps always reduce the remaining optimal distance by one", () => {
    const puzzle = generateUnblockPuzzle(0, 99);
    let blocks = puzzle.blocks;
    let steps = 0;
    while (!isUnblockSolved(blocks) && steps < 100) {
      const before = countUnblockOptimalMoves(blocks);
      const hint = findUnblockHint(blocks);
      expect(hint).not.toBeNull();
      const next = applyUnblockMove(blocks, hint!.blockId, hint!.toX, hint!.toY);
      expect(next).not.toBeNull();
      blocks = next!;
      expect(countUnblockOptimalMoves(blocks)).toBe(before - 1);
      steps++;
    }
    expect(isUnblockSolved(blocks)).toBe(true);
    expect(steps).toBe(puzzle.optimalMoves);
  }, 60_000);
});

describe("unblock move validation (shared client/server helper)", () => {
  const board: UnblockBlock[] = [
    { id: 0, x: 0, y: 2, len: 2, horizontal: true },
    { id: 1, x: 3, y: 2, len: 2, horizontal: false },
    { id: 2, x: 0, y: 0, len: 3, horizontal: true },
    { id: 3, x: 5, y: 4, len: 2, horizontal: false },
  ];

  it("slides a block multiple cells in one move when the path is clear", () => {
    const next = applyUnblockMove(board, 1, 3, 0);
    expect(next).not.toBeNull();
    expect(next!.find((b) => b.id === 1)).toMatchObject({ x: 3, y: 0 });
    // Original untouched (immutable update for optimistic paint).
    expect(board.find((b) => b.id === 1)).toMatchObject({ x: 3, y: 2 });
  });

  it("rejects axis changes, blocked paths, out-of-bounds and no-ops", () => {
    expect(applyUnblockMove(board, 0, 1, 1)).toBeNull(); // sideways
    expect(applyUnblockMove(board, 0, 0, 2)).toBeNull(); // no-op
    expect(applyUnblockMove(board, 1, 4, 2)).toBeNull(); // vertical sideways
    expect(applyUnblockMove(board, 0, 5, 2)).toBeNull(); // out of bounds
    expect(applyUnblockMove(board, 0, -1, 2)).toBeNull();
    expect(applyUnblockMove(board, 3, 5, 5)).toBeNull(); // len2 at y5 overflows
    expect(applyUnblockMove(board, 99, 0, 0)).toBeNull(); // unknown block
    expect(applyUnblockMove(board, 2, 0.5, 0)).toBeNull(); // non-integer
  });

  it("rejects sliding through another block", () => {
    // Target at (0,2) cannot pass the vertical blocker at x=3.
    expect(applyUnblockMove(board, 0, 2, 2)).toBeNull();
    // ...but can slide one cell right up to it: cells (1,2),(2,2) are clear.
    expect(applyUnblockMove(board, 0, 1, 2)).not.toBeNull();
  });

  it("legalSlideRange clamps to free cells in both directions", () => {
    expect(legalSlideRange(board, 1)).toEqual({
      horizontal: false,
      min: 0,
      max: 4,
    });
    expect(legalSlideRange(board, 0)).toEqual({
      horizontal: true,
      min: 0,
      max: 1,
    });
    expect(legalSlideRange(board, 99)).toBeNull();
  });

  it("detects the solved state only at the exit edge", () => {
    expect(isUnblockSolved(board)).toBe(false);
    const solved = board.map((b) => (b.id === 0 ? { ...b, x: 4, y: 2 } : b));
    expect(isUnblockSolved(solved)).toBe(true);
    const near = board.map((b) => (b.id === 0 ? { ...b, x: 3, y: 2 } : b));
    expect(isUnblockSolved(near)).toBe(false);
  });
});

describe("DuelRoom unblock match flow", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("races both players on the same seeded puzzles; first to solve 3 wins", async () => {
    const roomId = "UNBLOCK1";
    const p1 = await createTestProfile("UnblockHost");
    const p2 = await createTestProfile("UnblockGuest");

    const ws1 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p1.token);
    await ws1.waitForType("room_state");
    const ws2 = await connectWs<DuelServerMessage>(`/ws/room/${roomId}`, p2.token);
    await ws2.waitForType("room_state");

    ws1.send({ type: "start_game", gameType: "unblock" });
    const start1 = await ws1.waitForType("game_starting");
    await ws2.waitForType("game_starting");
    expect(start1.gameType).toBe("unblock");
    expect(start1.questionCount).toBe(UNBLOCK_PUZZLES_PER_MATCH);
    expect(start1.firstQuestion ?? null).toBeNull();

    const seed = roomIdToSeed(roomId);
    const pre1 = await ws1.waitForType("unblock_state");
    const pre2 = await ws2.waitForType("unblock_state");
    expect(pre1.puzzleIndex).toBe(0);
    expect(pre1.puzzlesTotal).toBe(UNBLOCK_PUZZLES_PER_MATCH);
    expect(pre1.blocks).toEqual(pre2.blocks);
    expect(pre1.blocks).toEqual(generateUnblockPuzzle(0, seed).blocks);
    expect(pre1.optimalMoves).toBe(generateUnblockPuzzle(0, seed).optimalMoves);

    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(roomId));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await ws1.waitForType("unblock_state");
    await ws2.waitForType("unblock_state");

    const waitState = async (
      ws: typeof ws1,
      puzzleIndex: number,
    ): Promise<UnblockStateMsg> => {
      const msg = await ws.waitForMessage(
        (m) => m.type === "unblock_state" && m.puzzleIndex === puzzleIndex,
        15_000,
      );
      if (msg.type !== "unblock_state") throw new Error("unreachable");
      return msg;
    };

    let totalMoves = 0;
    const playMove = async (
      puzzleIndex: number,
      move: Move,
      fromBlocks: UnblockBlock[],
      expectedIndex: number,
    ): Promise<{ state: UnblockStateMsg; blocks: UnblockBlock[] }> => {
      const block = fromBlocks.find((b) => b.id === move.blockId)!;
      const dist = Math.abs(move.toX - block.x) + Math.abs(move.toY - block.y);
      ws1.send({
        type: "unblock_move",
        puzzleIndex,
        blockId: move.blockId,
        toX: move.toX,
        toY: move.toY,
      });
      const su = await ws1.waitForType("score_update");
      totalMoves += dist;
      // Opponent progress rides score_update (puzzlesSolved/adjustedMoves).
      const oppEntry = su.players.find((p) => p.profileId === p2.profile.id);
      expect(oppEntry?.puzzlesSolved).toBeGreaterThanOrEqual(0);
      const state = await waitState(ws1, expectedIndex);
      const blocks = applyUnblockMove(fromBlocks, move.blockId, move.toX, move.toY)!;
      return { state, blocks };
    };

    const solvePuzzle = async (
      puzzleIndex: number,
      initialBlocks: UnblockBlock[],
    ): Promise<UnblockStateMsg> => {
      const path = solvePath(initialBlocks);
      let blocks = initialBlocks;
      let state: UnblockStateMsg | null = null;
      for (let i = 0; i < path.length; i++) {
        const isLast = i === path.length - 1;
        const expected =
          isLast && puzzleIndex < UNBLOCK_PUZZLES_PER_MATCH - 1
            ? puzzleIndex + 1
            : puzzleIndex;
        const result = await playMove(puzzleIndex, path[i], blocks, expected);
        state = result.state;
        blocks = result.blocks;
      }
      return state!;
    };

    // Illegal move (target origin x=5 overflows): error + resync state.
    ws1.send({
      type: "unblock_move",
      puzzleIndex: 0,
      blockId: 0,
      toX: 5,
      toY: UNBLOCK_EXIT_ROW,
    });
    const err = await ws1.waitForType("error");
    expect(err.code).toBe("INVALID_MOVE");
    await waitState(ws1, 0); // drain the resync echo

    // Hint before any move: adjusted = 0 moves + one penalty.
    ws1.send({ type: "unblock_hint", puzzleIndex: 0 });
    const afterHint = await waitState(ws1, 0);
    expect(afterHint.hintsUsed).toBe(1);
    expect(afterHint.adjustedMoves).toBe(UNBLOCK_HINT_MOVE_PENALTY);
    expect(afterHint.totalMoves).toBe(0);

    // Undo with empty history: rejected, counters unchanged.
    ws1.send({ type: "unblock_undo", puzzleIndex: 0 });
    const undoErr = await ws1.waitForType("error");
    expect(undoErr.code).toBe("NOTHING_TO_UNDO");
    const afterUndoErr = await waitState(ws1, 0);
    expect(afterUndoErr.totalMoves).toBe(0);
    expect(afterUndoErr.adjustedMoves).toBe(UNBLOCK_HINT_MOVE_PENALTY);

    // Solve puzzle 0 along the optimal path; the advance state deals
    // puzzle 1 with per-puzzle counters reset but totals preserved.
    const afterSolve0 = await solvePuzzle(0, pre1.blocks);
    expect(afterSolve0.puzzleIndex).toBe(1);
    expect(afterSolve0.blocks).toEqual(generateUnblockPuzzle(1, seed).blocks);
    expect(afterSolve0.puzzleMoves).toBe(0);
    expect(afterSolve0.hintsUsed).toBe(0);
    expect(afterSolve0.totalMoves).toBe(totalMoves);
    expect(afterSolve0.adjustedMoves).toBe(
      totalMoves + UNBLOCK_HINT_MOVE_PENALTY,
    );

    // Undo accounting on puzzle 1: move, undo (blocks back, total kept),
    // move again, restart (blocks back to initial, puzzleMoves reset,
    // total kept).
    const p1Initial = afterSolve0.blocks;
    const firstMove = solvePath(p1Initial)[0];
    const firstBlock = p1Initial.find((b) => b.id === firstMove.blockId)!;
    const firstDist =
      Math.abs(firstMove.toX - firstBlock.x) +
      Math.abs(firstMove.toY - firstBlock.y);

    await playMove(1, firstMove, p1Initial, 1);
    ws1.send({ type: "unblock_undo", puzzleIndex: 1 });
    const afterUndo = await waitState(ws1, 1);
    expect(afterUndo.blocks).toEqual(p1Initial);
    expect(afterUndo.totalMoves).toBe(totalMoves); // never refunded

    await playMove(1, firstMove, p1Initial, 1);
    ws1.send({ type: "unblock_restart", puzzleIndex: 1 });
    const afterRestart = await waitState(ws1, 1);
    expect(afterRestart.blocks).toEqual(p1Initial);
    expect(afterRestart.puzzleMoves).toBe(0);
    expect(afterRestart.totalMoves).toBe(totalMoves);
    expect(firstDist).toBeGreaterThan(0);

    // Solve puzzles 1 and 2 for real; the third solve ends the match.
    await solvePuzzle(1, p1Initial);
    const finalState = await solvePuzzle(
      2,
      generateUnblockPuzzle(2, seed).blocks,
    );
    expect(finalState.completed).toBe(true);
    expect(finalState.adjustedMoves).toBe(
      totalMoves + UNBLOCK_HINT_MOVE_PENALTY,
    );

    const end1 = await ws1.waitForType("match_end");
    const end2 = await ws2.waitForType("match_end");
    expect(end1.reason).toBe("unblock_complete");
    expect(end2.reason).toBe("unblock_complete");
    expect(end1.winnerId).toBe(p1.profile.id);
    expect(end1.tied).toBe(false);

    ws1.close();
    ws2.close();
  }, 180_000);
});
