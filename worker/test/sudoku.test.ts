import { describe, expect, it } from "vitest";
import {
  SUDOKU_CELLS,
  SUDOKU_GIVENS,
  SUDOKU_PUZZLES_PER_MATCH,
  SUDOKU_SIZE,
  applySudokuMove,
  generateSudokuPuzzle,
  nextSudokuEmptyCell,
  sudokuBoxCells,
  sudokuRowCells,
  type SudokuPuzzle,
} from "../../shared/sudoku";

function assertValidSolution(solution: number[]): void {
  expect(solution).toHaveLength(SUDOKU_CELLS);
  for (let row = 0; row < SUDOKU_SIZE; row++) {
    expect(new Set(solution.slice(row * 4, row * 4 + 4))).toEqual(
      new Set([1, 2, 3, 4]),
    );
  }
  for (let col = 0; col < SUDOKU_SIZE; col++) {
    const column = [0, 1, 2, 3].map((row) => solution[row * 4 + col]);
    expect(new Set(column)).toEqual(new Set([1, 2, 3, 4]));
  }
  for (let boxRow = 0; boxRow < 2; boxRow++) {
    for (let boxCol = 0; boxCol < 2; boxCol++) {
      const box: number[] = [];
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 2; c++) {
          box.push(solution[(boxRow * 2 + r) * 4 + boxCol * 2 + c]);
        }
      }
      expect(new Set(box)).toEqual(new Set([1, 2, 3, 4]));
    }
  }
}

// Independent backtracking counter: the dealt puzzle must have exactly one
// completion for it to be fair to both players.
function countSolutions(puzzle: SudokuPuzzle): number {
  const grid = puzzle.givens.slice();
  const allowed = (cell: number, value: number): boolean => {
    const row = Math.floor(cell / 4);
    const col = cell % 4;
    for (let i = 0; i < 4; i++) {
      if (grid[row * 4 + i] === value) return false;
      if (grid[i * 4 + col] === value) return false;
    }
    const boxRow = Math.floor(row / 2) * 2;
    const boxCol = Math.floor(col / 2) * 2;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        if (grid[(boxRow + r) * 4 + boxCol + c] === value) return false;
      }
    }
    return true;
  };
  const solve = (): number => {
    const empty = grid.findIndex((value) => value === null);
    if (empty === -1) return 1;
    let total = 0;
    for (let value = 1; value <= 4; value++) {
      if (!allowed(empty, value)) continue;
      grid[empty] = value;
      total += solve();
      grid[empty] = null;
      if (total > 1) return total;
    }
    return total;
  };
  return solve();
}

describe("sudoku puzzle generation", () => {
  it("deals a match length of three puzzles", () => {
    expect(SUDOKU_PUZZLES_PER_MATCH).toBe(3);
  });

  it("builds a valid full grid whose givens never contradict the solution", () => {
    for (const [index, seed] of [
      [0, 12345],
      [1, 12345],
      [2, 987654],
    ] as const) {
      const puzzle = generateSudokuPuzzle(index, seed);
      assertValidSolution(puzzle.solution);
      expect(puzzle.givens).toHaveLength(SUDOKU_CELLS);
      for (let cell = 0; cell < SUDOKU_CELLS; cell++) {
        const given = puzzle.givens[cell];
        if (given !== null) {
          expect(given).toBe(puzzle.solution[cell]);
        }
      }
      expect(puzzle.givens.filter((value) => value !== null).length).toBeLessThanOrEqual(
        SUDOKU_GIVENS,
      );
    }
  });

  it("has exactly one solution for every dealt puzzle", () => {
    for (let index = 0; index < SUDOKU_PUZZLES_PER_MATCH; index++) {
      for (const seed of [1, 42, 7777, 2147483000]) {
        expect(countSolutions(generateSudokuPuzzle(index, seed))).toBe(1);
      }
    }
  });

  it("is deterministic for the same (index, seed)", () => {
    expect(generateSudokuPuzzle(1, 4242)).toEqual(generateSudokuPuzzle(1, 4242));
  });

  it("deals different puzzles for different indexes", () => {
    const p0 = generateSudokuPuzzle(0, 555);
    const p1 = generateSudokuPuzzle(1, 555);
    const p2 = generateSudokuPuzzle(2, 555);
    expect(p1).not.toEqual(p0);
    expect(p2).not.toEqual(p1);
    expect(p2).not.toEqual(p0);
  });
});

describe("sudoku move scoring (shared client/server helper)", () => {
  const emptyBoard = (): Array<number | null> =>
    new Array<number | null>(SUDOKU_CELLS).fill(null);

  // Board (player entries) with the solution placed on `cells`.
  const boardWith = (puzzle: SudokuPuzzle, cells: number[]) => {
    const board = emptyBoard();
    for (const cell of cells) board[cell] = puzzle.solution[cell];
    return board;
  };

  it("exposes the row/box cell groups", () => {
    expect(sudokuRowCells(5)).toEqual([4, 5, 6, 7]);
    expect(sudokuBoxCells(5)).toEqual([0, 1, 4, 5]);
    expect(sudokuBoxCells(10)).toEqual([10, 11, 14, 15]);
  });

  it("awards +10 for a plain correct cell and flashes only that cell", () => {
    const puzzle = generateSudokuPuzzle(0, 4242);
    // Find a non-given cell whose row and box each still have another
    // non-given cell, so this single move completes neither unit.
    let plainCell = -1;
    for (let cell = 0; cell < SUDOKU_CELLS; cell++) {
      if (puzzle.givens[cell] !== null) continue;
      const rowOpen = sudokuRowCells(cell).some(
        (i) => i !== cell && puzzle.givens[i] === null,
      );
      const boxOpen = sudokuBoxCells(cell).some(
        (i) => i !== cell && puzzle.givens[i] === null,
      );
      if (rowOpen && boxOpen) {
        plainCell = cell;
        break;
      }
    }
    expect(plainCell).toBeGreaterThanOrEqual(0);

    const result = applySudokuMove(
      puzzle,
      emptyBoard(),
      plainCell,
      puzzle.solution[plainCell],
      0,
    );
    expect(result.correct).toBe(true);
    expect(result.gained).toBe(10);
    expect(result.score).toBe(10);
    expect(result.board[plainCell]).toBe(puzzle.solution[plainCell]);
    expect(result.completedUnits).toEqual([]);
    expect(result.flashedCells).toEqual([plainCell]);
    expect(result.puzzleComplete).toBe(false);
  });

  it("awards +25 for completing only a row, +60 when row and box complete together", () => {
    const puzzle = generateSudokuPuzzle(1, 7777);

    // Row-only: board already holds the rest of the row, but the box still
    // has a non-given cell outside that row.
    let rowCell = -1;
    for (let cell = 0; cell < SUDOKU_CELLS; cell++) {
      if (puzzle.givens[cell] !== null) continue;
      const boxOutsideRowOpen = sudokuBoxCells(cell).some(
        (i) =>
          !sudokuRowCells(cell).includes(i) && puzzle.givens[i] === null,
      );
      if (boxOutsideRowOpen) {
        rowCell = cell;
        break;
      }
    }
    expect(rowCell).toBeGreaterThanOrEqual(0);
    const rowBoard = boardWith(
      puzzle,
      sudokuRowCells(rowCell).filter((i) => i !== rowCell),
    );
    const rowResult = applySudokuMove(
      puzzle,
      rowBoard,
      rowCell,
      puzzle.solution[rowCell],
      0,
    );
    expect(rowResult.gained).toBe(35);
    expect(rowResult.completedUnits).toEqual([sudokuRowCells(rowCell)]);
    expect(new Set(rowResult.flashedCells)).toEqual(new Set(sudokuRowCells(rowCell)));

    // Row + box together: the rest of both units are already correct.
    const bothBoard = boardWith(
      puzzle,
      [...sudokuRowCells(rowCell), ...sudokuBoxCells(rowCell)].filter(
        (i) => i !== rowCell,
      ),
    );
    const bothResult = applySudokuMove(
      puzzle,
      bothBoard,
      rowCell,
      puzzle.solution[rowCell],
      0,
    );
    expect(bothResult.gained).toBe(60);
    expect(bothResult.completedUnits).toHaveLength(2);
    expect(new Set(bothResult.flashedCells)).toEqual(
      new Set([...sudokuRowCells(rowCell), ...sudokuBoxCells(rowCell)]),
    );
  });

  it("penalizes a wrong value by 3 (floor 0) and leaves the cell empty", () => {
    const puzzle = generateSudokuPuzzle(2, 99);
    const cell = puzzle.givens.findIndex((g) => g === null);
    expect(cell).toBeGreaterThanOrEqual(0);
    const wrong = puzzle.solution[cell] === 1 ? 2 : 1;
    const board = emptyBoard();

    const penalized = applySudokuMove(puzzle, board, cell, wrong, 10);
    expect(penalized.correct).toBe(false);
    expect(penalized.gained).toBe(-3);
    expect(penalized.score).toBe(7);
    expect(penalized.board).toEqual(board);
    expect(penalized.flashedCells).toEqual([]);

    const floored = applySudokuMove(puzzle, board, cell, wrong, 2);
    expect(floored.score).toBe(0);
    expect(floored.gained).toBe(-2);
  });

  it("reports puzzleComplete on the final correct cell", () => {
    const puzzle = generateSudokuPuzzle(0, 12345);
    const last = puzzle.givens.lastIndexOf(null);
    expect(last).toBeGreaterThanOrEqual(0);
    const board = boardWith(
      puzzle,
      Array.from({ length: SUDOKU_CELLS }, (_, i) => i).filter((i) => i !== last),
    );
    const result = applySudokuMove(puzzle, board, last, puzzle.solution[last], 0);
    expect(result.puzzleComplete).toBe(true);
    // The final cell completes both its row and its box.
    expect(result.gained).toBe(60);
  });

  it("matches independently computed scoring over a full solve", () => {
    for (const [index, seed] of [
      [0, 4242],
      [1, 13579],
      [2, 2147483000],
    ] as const) {
      const puzzle = generateSudokuPuzzle(index, seed);
      // Independent expectation: +10/cell, +25 per newly completed row/box.
      const seen = puzzle.givens.slice();
      let expected = 0;
      let board = emptyBoard();
      let score = 0;
      for (let cell = 0; cell < SUDOKU_CELLS; cell++) {
        if (puzzle.givens[cell] !== null) continue;
        seen[cell] = puzzle.solution[cell];
        const rowComplete = sudokuRowCells(cell).every((i) => seen[i] !== null);
        const boxComplete = sudokuBoxCells(cell).every((i) => seen[i] !== null);
        const want = 10 + (rowComplete ? 25 : 0) + (boxComplete ? 25 : 0);
        expected += want;

        const result = applySudokuMove(puzzle, board, cell, puzzle.solution[cell], score);
        expect(result.gained).toBe(want);
        board = result.board;
        score = result.score;
        expect(result.puzzleComplete).toBe(seen.every((v) => v !== null));
      }
      expect(score).toBe(expected);
    }
  });

  it("finds the next empty cell, wrapping and skipping givens/filled cells", () => {
    const givens = emptyBoard();
    givens[1] = 2;
    const board = emptyBoard();
    board[2] = 3;
    expect(nextSudokuEmptyCell(givens, board)).toBe(0);
    expect(nextSudokuEmptyCell(givens, board, 0)).toBe(3);
    expect(nextSudokuEmptyCell(givens, board, 15)).toBe(0);

    const full = givens.map((g, i) => g ?? board[i] ?? 1);
    expect(nextSudokuEmptyCell(full, board)).toBeNull();
  });
});
