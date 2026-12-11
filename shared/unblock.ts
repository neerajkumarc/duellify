// Unblock (sliding-block escape) mode: deterministic from (index, seed) like
// sudoku/math, so both players race the identical puzzle sequence. A move is
// one cell stepped — dragging a block 3 cells costs 3 moves — which is the
// metric BFS optimizes and the tiebreak counts.
//
// Generation proposes candidate boards by BFS *backwards* from a solved
// layout (moves are reversible, so every candidate is solvable), then keeps
// the first candidate whose *forward* BFS distance to the goal set (target
// at the exit, other blocks anywhere) lands in this puzzle's difficulty
// band. Reverse depth alone overestimates difficulty — it also charges for
// restoring the other blocks to the exact goal layout — so forward
// verification is the acceptance test; the closest-to-band candidate is the
// fallback. The client re-derives the same puzzle from the room seed
// (instant local drags + hints); the DuelRoom re-derives it too and stays
// authoritative for move validation, undo/restart/hint accounting and
// match completion.
import { seededRandom } from "./math";

export const UNBLOCK_SIZE = 6;
export const UNBLOCK_EXIT_ROW = 2;
export const UNBLOCK_TARGET_X = 4; // target (len 2) occupies cols 4-5: at the exit
export const UNBLOCK_PUZZLES_PER_MATCH = 3;
export const UNBLOCK_HINTS_PER_PUZZLE = 3;
export const UNBLOCK_HINT_MOVE_PENALTY = 5;

// Per-cell optimal-move bands per puzzle index (escalating). Deeper optima
// (≥17 per-cell) are computer-search rare in random 6x6 layouts; these bands
// are what reverse-proposal + forward-verification reliably deals.
const DIFFICULTY_BANDS: ReadonlyArray<readonly [number, number]> = [
  [4, 6],
  [7, 10],
  [11, 15],
];
const MAX_LAYOUT_ATTEMPTS = 40;
const MAX_FORWARD_CHECKS = 160;
const BFS_VISITED_CAP = 250_000;
const POOL_CAP = 150;

export interface UnblockBlock {
  id: number;
  x: number;
  y: number;
  len: number;
  horizontal: boolean;
}

export interface UnblockPuzzle {
  blocks: UnblockBlock[];
  /** BFS-verified optimal solution length, in per-cell moves. */
  optimalMoves: number;
}

type Spec = { len: number; horizontal: boolean };

function posToBlocks(specs: Spec[], pos: number[]): UnblockBlock[] {
  return specs.map((s, i) => ({
    id: i,
    x: pos[i * 2],
    y: pos[i * 2 + 1],
    len: s.len,
    horizontal: s.horizontal,
  }));
}

function blocksToPos(blocks: UnblockBlock[]): { specs: Spec[]; pos: number[] } {
  const sorted = [...blocks].sort((a, b) => a.id - b.id);
  const specs: Spec[] = [];
  const pos: number[] = [];
  for (const b of sorted) {
    specs.push({ len: b.len, horizontal: b.horizontal });
    pos.push(b.x, b.y);
  }
  return { specs, pos };
}

// Occupancy grid (36 cells, -1 = empty, else block index), ignoring `except`.
function gridFor(specs: Spec[], pos: number[], except: number): Int8Array {
  const grid = new Int8Array(UNBLOCK_SIZE * UNBLOCK_SIZE).fill(-1);
  for (let i = 0; i < specs.length; i++) {
    if (i === except) continue;
    const s = specs[i];
    const x = pos[i * 2];
    const y = pos[i * 2 + 1];
    for (let k = 0; k < s.len; k++) {
      const cx = s.horizontal ? x + k : x;
      const cy = s.horizontal ? y : y + k;
      grid[cy * UNBLOCK_SIZE + cx] = i;
    }
  }
  return grid;
}

// How many cells block `i` can slide in direction `dir` (-1/+1) along its axis.
function maxSlide(
  specs: Spec[],
  pos: number[],
  i: number,
  dir: number,
  grid: Int8Array,
): number {
  const s = specs[i];
  const x = pos[i * 2];
  const y = pos[i * 2 + 1];
  let steps = 0;
  for (;;) {
    const nx = x + (s.horizontal ? dir * (steps + 1) : 0);
    const ny = y + (s.horizontal ? 0 : dir * (steps + 1));
    const lx = s.horizontal ? (dir > 0 ? nx + s.len - 1 : nx) : nx;
    const ly = s.horizontal ? ny : dir > 0 ? ny + s.len - 1 : ny;
    if (lx < 0 || lx >= UNBLOCK_SIZE || ly < 0 || ly >= UNBLOCK_SIZE) break;
    if (grid[ly * UNBLOCK_SIZE + lx] !== -1) break;
    steps++;
  }
  return steps;
}

const keyOf = (pos: number[]): string => pos.join(",");

function isGoalPos(pos: number[]): boolean {
  return pos[0] === UNBLOCK_TARGET_X;
}

export function isUnblockSolved(blocks: UnblockBlock[]): boolean {
  const target = blocks.find((b) => b.id === 0);
  return target !== undefined && target.x === UNBLOCK_TARGET_X;
}

// Validate and apply a slide of block `blockId` to origin (toX, toY).
// Axis-locked, in-bounds, and the swept leading edge must be clear.
// Returns the new blocks, or null when the move is illegal / a no-op.
export function applyUnblockMove(
  blocks: UnblockBlock[],
  blockId: number,
  toX: number,
  toY: number,
): UnblockBlock[] | null {
  if (!Number.isInteger(toX) || !Number.isInteger(toY)) return null;
  const block = blocks.find((b) => b.id === blockId);
  if (!block) return null;
  if (toX === block.x && toY === block.y) return null;
  if (block.horizontal) {
    if (toY !== block.y) return null;
    if (toX < 0 || toX + block.len > UNBLOCK_SIZE) return null;
  } else {
    if (toX !== block.x) return null;
    if (toY < 0 || toY + block.len > UNBLOCK_SIZE) return null;
  }
  const { specs, pos } = blocksToPos(blocks);
  const grid = gridFor(specs, pos, blockId);
  const dir = block.horizontal
    ? Math.sign(toX - block.x)
    : Math.sign(toY - block.y);
  const dist = block.horizontal
    ? Math.abs(toX - block.x)
    : Math.abs(toY - block.y);
  // The block's own spec at its current pos must permit the full slide.
  if (maxSlide(specs, pos, blockId, dir, grid) < dist) return null;
  return blocks.map((b) =>
    b.id === blockId ? { ...b, x: toX, y: toY } : b,
  );
}

// Furthest origin coordinates block `blockId` can slide to (drag clamping).
export function legalSlideRange(
  blocks: UnblockBlock[],
  blockId: number,
): { horizontal: boolean; min: number; max: number } | null {
  const block = blocks.find((b) => b.id === blockId);
  if (!block) return null;
  const { specs, pos } = blocksToPos(blocks);
  const grid = gridFor(specs, pos, blockId);
  const idx = blocksToPosIndex(blocks, blockId);
  const back = maxSlide(specs, pos, idx, -1, grid);
  const fwd = maxSlide(specs, pos, idx, 1, grid);
  const origin = block.horizontal ? block.x : block.y;
  return { horizontal: block.horizontal, min: origin - back, max: origin + fwd };
}

function blocksToPosIndex(blocks: UnblockBlock[], blockId: number): number {
  const sorted = [...blocks].sort((a, b) => a.id - b.id);
  return sorted.findIndex((b) => b.id === blockId);
}

// --- BFS solver (per-cell): optimal distance + first step, powers hints. ---

interface SolveResult {
  distance: number;
  firstMove: { blockId: number; toX: number; toY: number } | null;
}

function bfsSolve(blocks: UnblockBlock[]): SolveResult {
  const { specs, pos } = blocksToPos(blocks);
  if (isGoalPos(pos)) return { distance: 0, firstMove: null };
  const startKey = keyOf(pos);
  const cameFrom = new Map<string, string | null>([[startKey, null]]);
  const moveTo = new Map<
    string,
    { blockId: number; toX: number; toY: number }
  >();
  const posByKey = new Map<string, number[]>([[startKey, pos]]);
  let frontier = [startKey];
  let depth = 0;
  while (frontier.length) {
    depth++;
    const next: string[] = [];
    for (const key of frontier) {
      const st = posByKey.get(key)!;
      for (let i = 0; i < specs.length; i++) {
        const grid = gridFor(specs, st, i);
        for (const dir of [-1, 1]) {
          if (maxSlide(specs, st, i, dir, grid) < 1) continue;
          const nb = st.slice();
          if (specs[i].horizontal) nb[i * 2] += dir;
          else nb[i * 2 + 1] += dir;
          const nk = keyOf(nb);
          if (cameFrom.has(nk)) continue;
          if (cameFrom.size > BFS_VISITED_CAP) {
            return { distance: -1, firstMove: null };
          }
          cameFrom.set(nk, key);
          moveTo.set(nk, {
            blockId: i,
            toX: nb[i * 2],
            toY: nb[i * 2 + 1],
          });
          posByKey.set(nk, nb);
          if (isGoalPos(nb)) {
            // Walk back to the start; the move out of the start is the hint.
            let cur = nk;
            let first: { blockId: number; toX: number; toY: number } | null =
              null;
            while (cur !== startKey) {
              first = moveTo.get(cur) ?? first;
              cur = cameFrom.get(cur)!;
            }
            return { distance: depth, firstMove: first };
          }
          next.push(nk);
        }
      }
    }
    frontier = next;
  }
  return { distance: -1, firstMove: null };
}

export function countUnblockOptimalMoves(blocks: UnblockBlock[]): number {
  return bfsSolve(blocks).distance;
}

// Next optimal 1-cell step toward solving (block id + destination origin),
// or null when solved/unsolvable. Used by the Hint aid.
export function findUnblockHint(
  blocks: UnblockBlock[],
): { blockId: number; toX: number; toY: number } | null {
  if (isUnblockSolved(blocks)) return null;
  return bfsSolve(blocks).firstMove;
}

// --- Generation: reverse BFS from a solved layout, sampled in-band. ---

function randomGoalLayout(rng: () => number): { specs: Spec[]; pos: number[] } {
  const specs: Spec[] = [{ len: 2, horizontal: true }];
  const pos: number[] = [UNBLOCK_TARGET_X, UNBLOCK_EXIT_ROW];
  const want = 9 + Math.floor(rng() * 3); // 9-11 other blocks
  for (let i = 0; i < want; i++) {
    for (let t = 0; t < 50; t++) {
      const horizontal = rng() < 0.5;
      const len = rng() < 0.3 ? 3 : 2;
      const x = Math.floor(rng() * (horizontal ? UNBLOCK_SIZE - len + 1 : UNBLOCK_SIZE));
      const y = Math.floor(rng() * (horizontal ? UNBLOCK_SIZE : UNBLOCK_SIZE - len + 1));
      const candSpecs = [...specs, { len, horizontal }];
      const candPos = [...pos, x, y];
      const seen = new Set<number>();
      let dup = false;
      for (let b = 0; b < candSpecs.length && !dup; b++) {
        const s = candSpecs[b];
        for (let k = 0; k < s.len; k++) {
          const cx = s.horizontal ? candPos[b * 2] + k : candPos[b * 2];
          const cy = s.horizontal ? candPos[b * 2 + 1] : candPos[b * 2 + 1] + k;
          const cell = cy * UNBLOCK_SIZE + cx;
          if (seen.has(cell)) dup = true;
          seen.add(cell);
        }
      }
      if (!dup) {
        specs.push({ len, horizontal });
        pos.push(x, y);
        break;
      }
    }
  }
  return { specs, pos };
}

function movableBlockCount(specs: Spec[], pos: number[]): number {
  let count = 0;
  for (let i = 0; i < specs.length; i++) {
    const grid = gridFor(specs, pos, i);
    if (
      maxSlide(specs, pos, i, -1, grid) + maxSlide(specs, pos, i, 1, grid) >
      0
    ) {
      count++;
    }
  }
  return count;
}

// Candidate pool from reverse BFS (per-cell) out of a solved layout:
// states at depth >= 3 with the target pulled back from the exit. Every
// candidate is solvable by construction (retrace the path); forward BFS
// decides difficulty. Reservoir-sampled to POOL_CAP.
function reverseCandidatePool(
  specs: Spec[],
  goalPos: number[],
  rng: () => number,
): number[][] {
  const seen = new Set<string>([keyOf(goalPos)]);
  let frontier: number[][] = [goalPos];
  const pool: number[][] = [];
  let count = 0;
  for (let d = 1; d <= 30; d++) {
    const next: number[][] = [];
    for (const st of frontier) {
      for (let i = 0; i < specs.length; i++) {
        const grid = gridFor(specs, st, i);
        for (const dir of [-1, 1]) {
          if (maxSlide(specs, st, i, dir, grid) < 1) continue;
          const nb = st.slice();
          if (specs[i].horizontal) nb[i * 2] += dir;
          else nb[i * 2 + 1] += dir;
          const k = keyOf(nb);
          if (seen.has(k)) continue;
          seen.add(k);
          next.push(nb);
          if (d >= 3 && nb[0] <= 2) {
            count++;
            if (pool.length < POOL_CAP) {
              pool.push(nb);
            } else if (rng() < POOL_CAP / count) {
              pool[Math.floor(rng() * pool.length)] = nb;
            }
          }
        }
      }
      if (seen.size > BFS_VISITED_CAP) return pool;
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return pool;
}

// Blocks sitting in the target's exit path (exit row, ahead of the target).
// Cheap difficulty gate: candidates with none are usually 2-3 move trivial.
function blockersAhead(blocks: UnblockBlock[]): number {
  const target = blocks.find((b) => b.id === 0);
  if (!target) return 0;
  let n = 0;
  for (const b of blocks) {
    if (b.id === 0) continue;
    for (let k = 0; k < b.len; k++) {
      const cx = b.horizontal ? b.x + k : b.x;
      const cy = b.horizontal ? b.y : b.y + k;
      if (cy === UNBLOCK_EXIT_ROW && cx > target.x + 1) {
        n++;
        break;
      }
    }
  }
  return n;
}

// Trivially solvable last-resort board (single blocker), used only if every
// layout attempt misses its band AND no near-band candidate was ever seen.
const FALLBACK_BLOCKS: UnblockBlock[] = [
  { id: 0, x: 0, y: UNBLOCK_EXIT_ROW, len: 2, horizontal: true },
  { id: 1, x: 3, y: 2, len: 2, horizontal: false },
  { id: 2, x: 0, y: 0, len: 3, horizontal: true },
  { id: 3, x: 5, y: 4, len: 2, horizontal: false },
  { id: 4, x: 1, y: 4, len: 2, horizontal: true },
];

export function generateUnblockPuzzle(
  index: number,
  seed: number,
): UnblockPuzzle {
  const bandIndex = Math.min(
    DIFFICULTY_BANDS.length - 1,
    Math.max(0, Math.trunc(index)),
  );
  const [lo, hi] = DIFFICULTY_BANDS[bandIndex];
  const rng = seededRandom(seed * 977 + Math.trunc(index) * 131 + 17);
  rng();
  rng();

  const requiredBlockers = bandIndex === 0 ? 1 : 2;
  let checks = 0;
  let fallback: { blocks: UnblockBlock[]; dist: number; score: number } | null =
    null;

  for (
    let attempt = 0;
    attempt < MAX_LAYOUT_ATTEMPTS && checks < MAX_FORWARD_CHECKS;
    attempt++
  ) {
    const { specs, pos } = randomGoalLayout(rng);
    if (movableBlockCount(specs, pos) < 6) continue;
    const pool = reverseCandidatePool(specs, pos, rng);
    // Deterministic shuffle so the gated candidates are tried in rng order.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (const candPos of pool) {
      if (checks >= MAX_FORWARD_CHECKS) break;
      const blocks = posToBlocks(specs, candPos);
      if (blockersAhead(blocks) < requiredBlockers) continue;
      const dist = countUnblockOptimalMoves(blocks);
      checks++;
      if (dist < 0) continue;
      if (dist >= lo && dist <= hi) {
        return { blocks, optimalMoves: dist };
      }
      const score = dist < lo ? lo - dist : dist - hi;
      if (
        !fallback ||
        score < fallback.score ||
        (score === fallback.score && dist > fallback.dist)
      ) {
        fallback = { blocks, dist, score };
      }
    }
  }

  if (fallback) {
    return { blocks: fallback.blocks, optimalMoves: fallback.dist };
  }
  const blocks = FALLBACK_BLOCKS.map((b) => ({ ...b }));
  const distance = countUnblockOptimalMoves(blocks);
  return { blocks, optimalMoves: distance > 0 ? distance : 0 };
}
