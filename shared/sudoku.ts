// 4x4 Sudoku mode: deterministic from (index, seed) like math/flags, so both
// players walk the identical puzzle sequence. The client re-derives the same
// puzzle (givens + solution) from the room seed to check taps instantly; the
// DuelRoom re-derives it too and stays authoritative for opponent sync, score
// persistence and match completion.
import { seededRandom, shuffleWithRng } from "./math";

export const SUDOKU_SIZE = 4;
export const SUDOKU_CELLS = SUDOKU_SIZE * SUDOKU_SIZE;
export const SUDOKU_PUZZLES_PER_MATCH = 3;
export const SUDOKU_GIVENS = 8;
export const SUDOKU_CORRECT_POINTS = 10;
export const SUDOKU_WRONG_PENALTY = 3;
export const SUDOKU_UNIT_BONUS = 25;

export interface SudokuPuzzle {
  givens: Array<number | null>;
  solution: number[];
}

// A valid 4x4 latin pattern: every row, column and 2x2 box holds 0-3 once.
const BASE_GRID = [
  0, 1, 2, 3,
  2, 3, 0, 1,
  1, 2, 3, 0,
  3, 0, 1, 2,
];

function isAllowed(
  grid: Array<number | null>,
  cell: number,
  value: number,
): boolean {
  const row = Math.floor(cell / SUDOKU_SIZE);
  const col = cell % SUDOKU_SIZE;
  for (let i = 0; i < SUDOKU_SIZE; i++) {
    if (grid[row * SUDOKU_SIZE + i] === value) return false;
    if (grid[i * SUDOKU_SIZE + col] === value) return false;
  }
  const boxRow = Math.floor(row / 2) * 2;
  const boxCol = Math.floor(col / 2) * 2;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      if (grid[(boxRow + r) * SUDOKU_SIZE + boxCol + c] === value) return false;
    }
  }
  return true;
}

// Backtracking solver that stops after `limit` solutions: the puzzle is only
// dealt when exactly one solution exists.
function countSolutions(puzzle: Array<number | null>, limit = 2): number {
  const grid = puzzle.slice();
  const solve = (): number => {
    let empty = -1;
    for (let i = 0; i < SUDOKU_CELLS; i++) {
      if (grid[i] === null) {
        empty = i;
        break;
      }
    }
    if (empty === -1) return 1;
    let total = 0;
    for (let value = 1; value <= SUDOKU_SIZE; value++) {
      if (!isAllowed(grid, empty, value)) continue;
      grid[empty] = value;
      total += solve();
      grid[empty] = null;
      if (total >= limit) return total;
    }
    return total;
  };
  return solve();
}

function buildSolution(rng: () => number): number[] {
  const digits = shuffleWithRng([1, 2, 3, 4], rng);
  // Row/column moves stay inside a band/stack (and bands/stacks shuffle as
  // blocks), which keeps the grid valid.
  const rows = shuffleWithRng([0, 1], rng).flatMap((band) =>
    shuffleWithRng([0, 1], rng).map((row) => band * 2 + row),
  );
  const cols = shuffleWithRng([0, 1], rng).flatMap((stack) =>
    shuffleWithRng([0, 1], rng).map((col) => stack * 2 + col),
  );
  const solution = new Array<number>(SUDOKU_CELLS);
  for (let row = 0; row < SUDOKU_SIZE; row++) {
    for (let col = 0; col < SUDOKU_SIZE; col++) {
      solution[row * SUDOKU_SIZE + col] =
        digits[BASE_GRID[rows[row] * SUDOKU_SIZE + cols[col]]];
    }
  }
  return solution;
}

export function generateSudokuPuzzle(index: number, seed: number): SudokuPuzzle {
  const rng = seededRandom(seed * 977 + index * 131 + 17);
  const solution = buildSolution(rng);

  // Peel cells in a seeded order, keeping a removal only while the solver
  // still finds exactly one solution. If an unlucky order stalls above
  // SUDOKU_GIVENS, retry from the full grid: a different order can reach a
  // smaller minimal puzzle.
  let best: Array<number | null> = solution.slice();
  let bestGivens = SUDOKU_CELLS;
  const cells = Array.from({ length: SUDOKU_CELLS }, (_, i) => i);

  for (let attempt = 0; attempt < 12 && bestGivens > SUDOKU_GIVENS; attempt++) {
    const puzzle: Array<number | null> = solution.slice();
    let givens = SUDOKU_CELLS;
    for (const cell of shuffleWithRng(cells, rng)) {
      if (givens <= SUDOKU_GIVENS) break;
      const kept = puzzle[cell];
      puzzle[cell] = null;
      if (countSolutions(puzzle) === 1) {
        givens--;
      } else {
        puzzle[cell] = kept;
      }
    }
    if (givens < bestGivens) {
      best = puzzle;
      bestGivens = givens;
    }
  }

  return { givens: best, solution };
}

export function sudokuRowCells(cellIndex: number): number[] {
  const row = Math.floor(cellIndex / SUDOKU_SIZE);
  return [0, 1, 2, 3].map((c) => row * SUDOKU_SIZE + c);
}

export function sudokuBoxCells(cellIndex: number): number[] {
  const row = Math.floor(cellIndex / SUDOKU_SIZE);
  const col = cellIndex % SUDOKU_SIZE;
  const boxRow = Math.floor(row / 2) * 2;
  const boxCol = Math.floor(col / 2) * 2;
  return [0, 1, 2, 3].map(
    (k) => (boxRow + Math.floor(k / 2)) * SUDOKU_SIZE + boxCol + (k % 2),
  );
}

function isSudokuUnitComplete(
  puzzle: SudokuPuzzle,
  board: Array<number | null>,
  cells: number[],
): boolean {
  // The stored board only holds player entries; givens are fixed clues. Check
  // against the solution so a bonus can never be awarded on a wrong entry.
  return cells.every((i) => (board[i] ?? puzzle.givens[i] ?? null) === puzzle.solution[i]);
}

export interface SudokuMoveResult {
  correct: boolean;
  board: Array<number | null>;
  score: number;
  /** Signed score change actually applied (wrong moves clamp at score 0). */
  gained: number;
  /** Units (row, then box) this move newly completed. */
  completedUnits: number[][];
  /** The tapped cell plus every cell in a newly completed unit (green flash). */
  flashedCells: number[];
  puzzleComplete: boolean;
}

// Shared scoring for client (instant local check) and DuelRoom (authoritative
// sync): +10 per correct cell, +25 per completed row, +25 per completed 2x2
// box, −3 for a wrong value (score floor 0, cell stays empty). Assumes the
// caller has already rejected given/filled cells.
export function applySudokuMove(
  puzzle: SudokuPuzzle,
  board: Array<number | null>,
  cellIndex: number,
  value: number,
  score: number,
): SudokuMoveResult {
  if (value !== puzzle.solution[cellIndex]) {
    const nextScore = Math.max(0, score - SUDOKU_WRONG_PENALTY);
    return {
      correct: false,
      board: board.slice(),
      score: nextScore,
      gained: nextScore - score,
      completedUnits: [],
      flashedCells: [],
      puzzleComplete: false,
    };
  }

  const nextBoard = board.slice();
  nextBoard[cellIndex] = value;

  const completedUnits = [sudokuRowCells(cellIndex), sudokuBoxCells(cellIndex)].filter(
    (cells) =>
      isSudokuUnitComplete(puzzle, nextBoard, cells) &&
      !isSudokuUnitComplete(puzzle, board, cells),
  );
  const flashed = new Set<number>([cellIndex]);
  for (const unit of completedUnits) {
    for (const cell of unit) flashed.add(cell);
  }

  return {
    correct: true,
    board: nextBoard,
    score: score + SUDOKU_CORRECT_POINTS + completedUnits.length * SUDOKU_UNIT_BONUS,
    gained: SUDOKU_CORRECT_POINTS + completedUnits.length * SUDOKU_UNIT_BONUS,
    completedUnits,
    flashedCells: Array.from(flashed),
    puzzleComplete: isSudokuUnitComplete(
      puzzle,
      nextBoard,
      Array.from({ length: SUDOKU_CELLS }, (_, i) => i),
    ),
  };
}

// Next editable cell strictly after `afterIndex` (wrapping to the first one),
// or null when every non-given cell is filled. `afterIndex` omitted/-1 finds
// the first empty cell (a fresh puzzle's opening focus).
export function nextSudokuEmptyCell(
  givens: Array<number | null>,
  board: Array<number | null>,
  afterIndex = -1,
): number | null {
  for (let step = 1; step <= SUDOKU_CELLS; step++) {
    const cell = (afterIndex + step) % SUDOKU_CELLS;
    if (givens[cell] === null && board[cell] === null) return cell;
  }
  return null;
}
