export type TttSymbol = "X" | "O";
export type TttCell = TttSymbol | null;
export type TttBoard = TttCell[];

export const WIN_LINES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function createBoard(): TttBoard {
  return Array<TttCell>(9).fill(null);
}

export function getWinningLine(board: TttBoard): readonly [number, number, number] | null {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    const v = board[a];
    if (v && v === board[b] && v === board[c]) {
      return line;
    }
  }
  return null;
}

export function getRoundWinner(board: TttBoard): TttSymbol | "draw" | null {
  const line = getWinningLine(board);
  if (line) {
    return board[line[0]] as TttSymbol;
  }
  if (board.length === 9 && board.every((cell) => cell !== null)) {
    return "draw";
  }
  return null;
}

export function applyMove(board: TttBoard, cell: number, symbol: TttSymbol): TttBoard | null {
  if (!Number.isInteger(cell) || cell < 0 || cell > 8) {
    return null;
  }
  if (!board || board.length !== 9) {
    return null;
  }
  if (board[cell] !== null) {
    return null;
  }
  if (getRoundWinner(board) !== null) {
    return null;
  }
  const next = [...board];
  next[cell] = symbol;
  return next;
}
