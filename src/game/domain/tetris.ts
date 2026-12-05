import { TETRIS_CONFIG } from "../config/tetris-config";

export const BOARD_WIDTH = TETRIS_CONFIG.board.width;
export const BOARD_HEIGHT = TETRIS_CONFIG.board.height;

export type PieceType = "I" | "O" | "T" | "S" | "Z" | "J" | "L";
export type Cell = PieceType | null;
export type GameStatus = "idle" | "playing" | "paused" | "gameover";

export interface FinishedRun {
  score: number;
  lines: number;
  level: number;
  duration_ms: number;
}

export interface ActiveCell {
  x: number;
  y: number;
  type: PieceType;
}

export interface TetrisSnapshot {
  board: ReadonlyArray<ReadonlyArray<Cell>>;
  active: readonly ActiveCell[];
  ghost: readonly ActiveCell[];
  nextType: PieceType | null;
  score: number;
  level: number;
  lines: number;
  status: GameStatus;
}

interface ActivePiece {
  type: PieceType;
  matrix: number[][];
  x: number;
  y: number;
}

const SHAPES: Record<PieceType, number[][]> = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

const PIECE_TYPES: readonly PieceType[] = ["I", "O", "T", "S", "Z", "J", "L"];

/** Simplified SRS kick offsets: original, then wall/floor nudges. */
const KICKS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-1, 0],
  [1, 0],
  [-2, 0],
  [2, 0],
  [0, -1],
];

export function levelForLines(lines: number): number {
  const { linesPerLevel, maxLevel } = TETRIS_CONFIG.level;
  return Math.min(maxLevel, 1 + Math.floor(Math.max(0, lines) / linesPerLevel));
}

export function gravityMsForLevel(level: number): number {
  const { baseMs, stepMs, minMs } = TETRIS_CONFIG.gravity;
  return Math.max(minMs, baseMs - (Math.max(1, level) - 1) * stepMs);
}

function rotateMatrix(matrix: number[][], direction: 1 | -1): number[][] {
  const size = matrix.length;
  const out = Array.from({ length: size }, () =>
    new Array<number>(size).fill(0),
  );
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (direction === 1) out[x][size - 1 - y] = matrix[y][x];
      else out[size - 1 - x][y] = matrix[y][x];
    }
  }
  return out;
}

function emptyBoard(): Cell[][] {
  return Array.from({ length: BOARD_HEIGHT }, () =>
    new Array<Cell>(BOARD_WIDTH).fill(null),
  );
}

/**
 * Pure Tetris rules engine. Rendering and input stay outside this class so the
 * whole rule set is unit-testable.
 */
export class TetrisEngine {
  onGameOver: ((result: FinishedRun) => void) | null = null;

  private board: Cell[][] = emptyBoard();
  private current: ActivePiece | null = null;
  private nextType: PieceType | null = null;
  private bag: PieceType[] = [];
  private status: GameStatus = "idle";
  private scoreValue = 0;
  private linesValue = 0;
  private levelValue = 1;
  private elapsedMs = 0;
  private dropTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;

  constructor(private readonly random: () => number = Math.random) {}

  get statusNow(): GameStatus {
    return this.status;
  }

  start(): void {
    this.board = emptyBoard();
    this.current = null;
    this.bag = [];
    this.nextType = null;
    this.scoreValue = 0;
    this.linesValue = 0;
    this.levelValue = 1;
    this.elapsedMs = 0;
    this.dropTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.status = "playing";
    this.nextType = this.drawType();
    this.spawn();
  }

  togglePause(): boolean {
    if (this.status === "playing") {
      this.status = "paused";
      return true;
    }
    if (this.status === "paused") {
      this.status = "playing";
      return true;
    }
    return false;
  }

  pause(): void {
    if (this.status === "playing") this.status = "paused";
  }

  update(deltaMs: number): void {
    if (this.status !== "playing" || !this.current) return;
    const delta = Math.max(0, Math.min(deltaMs, 1000));
    this.elapsedMs += delta;

    if (!this.canPlace(0, 1)) {
      this.lockTimer += delta;
      if (this.lockTimer >= TETRIS_CONFIG.lock.delayMs) this.lockPiece();
      return;
    }

    this.dropTimer += delta;
    const interval = gravityMsForLevel(this.levelValue);
    while (this.dropTimer >= interval && this.current) {
      this.dropTimer -= interval;
      if (this.canPlace(0, 1)) this.moveCurrent(0, 1);
      else break;
    }
    if (this.current && !this.canPlace(0, 1)) this.lockTimer = 0;
  }

  moveLeft(): boolean {
    return this.tryMove(-1, 0);
  }

  moveRight(): boolean {
    return this.tryMove(1, 0);
  }

  softDrop(): boolean {
    if (this.status !== "playing" || !this.current) return false;
    if (!this.canPlace(0, 1)) return false;
    this.moveCurrent(0, 1);
    this.scoreValue += TETRIS_CONFIG.scoring.softDropPerCell;
    this.dropTimer = 0;
    this.lockTimer = 0;
    return true;
  }

  hardDrop(): boolean {
    if (this.status !== "playing" || !this.current) return false;
    let distance = 0;
    while (this.canPlace(0, 1)) {
      this.moveCurrent(0, 1);
      distance += 1;
    }
    this.scoreValue += distance * TETRIS_CONFIG.scoring.hardDropPerCell;
    this.lockPiece();
    return true;
  }

  rotate(direction: 1 | -1 = 1): boolean {
    if (this.status !== "playing" || !this.current) return false;
    if (this.current.type === "O") return true;
    const matrix = rotateMatrix(this.current.matrix, direction);
    const piece = this.current;
    for (const [dx, dy] of KICKS) {
      if (this.canPlaceWith(piece.x + dx, piece.y + dy, matrix)) {
        piece.matrix = matrix;
        piece.x += dx;
        piece.y += dy;
        this.resetLock();
        return true;
      }
    }
    return false;
  }

  getSnapshot(): TetrisSnapshot {
    const active: ActiveCell[] = [];
    if (this.current) {
      this.eachCell(this.current.matrix, this.current.x, this.current.y, (x, y) => {
        if (y >= 0) active.push({ x, y, type: this.current!.type });
      });
    }
    const ghost: ActiveCell[] = [];
    if (this.current) {
      let distance = 0;
      while (this.canPlace(0, distance + 1)) distance += 1;
      this.eachCell(this.current.matrix, this.current.x, this.current.y + distance, (x, y) => {
        if (y >= 0) ghost.push({ x, y, type: this.current!.type });
      });
    }
    return {
      board: this.board.map((row) => [...row]),
      active,
      ghost,
      nextType: this.nextType,
      score: this.scoreValue,
      level: this.levelValue,
      lines: this.linesValue,
      status: this.status,
    };
  }

  private tryMove(dx: number, dy: number): boolean {
    if (this.status !== "playing" || !this.current) return false;
    if (!this.canPlace(dx, dy)) return false;
    this.moveCurrent(dx, dy);
    this.resetLock();
    return true;
  }

  private moveCurrent(dx: number, dy: number): void {
    if (!this.current) return;
    this.current.x += dx;
    this.current.y += dy;
  }

  private resetLock(): void {
    if (!this.current) return;
    if (this.canPlace(0, 1)) {
      this.lockTimer = 0;
      this.lockResets = 0;
      return;
    }
    if (this.lockResets < TETRIS_CONFIG.lock.maxResets) {
      this.lockResets += 1;
      this.lockTimer = 0;
    }
  }

  private canPlace(dx: number, dy: number): boolean {
    if (!this.current) return false;
    return this.canPlaceWith(
      this.current.x + dx,
      this.current.y + dy,
      this.current.matrix,
    );
  }

  private canPlaceWith(x: number, y: number, matrix: number[][]): boolean {
    let ok = true;
    this.eachCell(matrix, x, y, (cellX, cellY) => {
      if (!ok) return;
      if (
        cellX < 0 ||
        cellX >= BOARD_WIDTH ||
        cellY >= BOARD_HEIGHT ||
        (cellY >= 0 && this.board[cellY][cellX] !== null)
      ) {
        ok = false;
      }
    });
    return ok;
  }

  private eachCell(
    matrix: number[][],
    originX: number,
    originY: number,
    visit: (x: number, y: number) => void,
  ): void {
    for (let row = 0; row < matrix.length; row += 1) {
      for (let col = 0; col < matrix[row].length; col += 1) {
        if (matrix[row][col]) visit(originX + col, originY + row);
      }
    }
  }

  private drawType(): PieceType {
    if (this.bag.length === 0) {
      this.bag = [...PIECE_TYPES];
      for (let i = this.bag.length - 1; i > 0; i -= 1) {
        const j = Math.min(i, Math.floor(this.random() * (i + 1)));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop()!;
  }

  private spawn(): void {
    if (!this.nextType) this.nextType = this.drawType();
    const type = this.nextType;
    this.nextType = this.drawType();
    const matrix = SHAPES[type].map((row) => [...row]);
    const size = matrix.length;
    const piece: ActivePiece = {
      type,
      matrix,
      x: Math.floor((BOARD_WIDTH - size) / 2),
      y: 0,
    };
    this.current = piece;
    this.dropTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (!this.canPlaceWith(piece.x, piece.y, piece.matrix)) {
      this.current = null;
      this.status = "gameover";
      this.onGameOver?.({
        score: this.scoreValue,
        lines: this.linesValue,
        level: this.levelValue,
        duration_ms: Math.round(this.elapsedMs),
      });
    }
  }

  private lockPiece(): void {
    if (!this.current) return;
    const piece = this.current;
    this.eachCell(piece.matrix, piece.x, piece.y, (x, y) => {
      if (y >= 0 && y < BOARD_HEIGHT && x >= 0 && x < BOARD_WIDTH) {
        this.board[y][x] = piece.type;
      }
    });
    const cleared = this.clearLines();
    if (cleared > 0) {
      this.scoreValue +=
        TETRIS_CONFIG.scoring.lineClear[cleared] * this.levelValue;
      this.linesValue += cleared;
      this.levelValue = levelForLines(this.linesValue);
    }
    this.current = null;
    this.spawn();
  }

  private clearLines(): number {
    const kept = this.board.filter((row) => row.some((cell) => cell === null));
    const cleared = BOARD_HEIGHT - kept.length;
    while (kept.length < BOARD_HEIGHT) {
      kept.unshift(new Array<Cell>(BOARD_WIDTH).fill(null));
    }
    this.board = kept;
    return cleared;
  }
}
