import Phaser from "phaser";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  TetrisEngine,
  type FinishedRun,
  type PieceType,
  type TetrisSnapshot,
} from "../domain/tetris";

const CELL = 27;
const ORIGIN_X = 18;
const ORIGIN_Y = 16;
const PANEL_X = 306;
const PANEL_Y = 16;
const CANVAS_WIDTH = 420;
const CANVAS_HEIGHT = 580;

const COLORS: Record<PieceType, number> = {
  I: 0x45c6d6,
  O: 0xf2cf5b,
  T: 0xb07fd8,
  S: 0x68c26a,
  Z: 0xe06b62,
  J: 0x5b7fd4,
  L: 0xe79a4b,
};

/** Compact shapes used only for the NEXT preview. */
const PREVIEW_SHAPES: Record<PieceType, number[][]> = {
  I: [[1, 1, 1, 1]],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
  ],
};

export interface TetrisCallbacks {
  onReady(): void;
  onUpdate(snapshot: TetrisSnapshot): void;
  onPause(paused: boolean): void;
  onGameOver(result: FinishedRun): void;
}

class TetrisScene extends Phaser.Scene {
  private graphics!: Phaser.GameObjects.Graphics;
  private lastScore = -1;
  private lastLevel = -1;
  private lastLines = -1;
  private lastStatus = "";

  constructor(
    private readonly engine: TetrisEngine,
    private readonly callbacks: TetrisCallbacks,
  ) {
    super("tetris");
  }

  create(): void {
    this.graphics = this.add.graphics();
    this.add.text(PANEL_X, PANEL_Y, "NEXT", {
      fontFamily: "sans-serif",
      fontSize: "12px",
      color: "#9fb3a7",
      fontStyle: "bold",
    });
    this.callbacks.onReady();
    this.callbacks.onUpdate(this.engine.getSnapshot());
    this.render();
  }

  update(_time: number, delta: number): void {
    this.engine.update(delta);
    this.render();
  }

  private render(): void {
    const snapshot = this.engine.getSnapshot();
    const g = this.graphics;
    g.clear();
    g.fillStyle(0x101d19, 1);
    g.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    g.fillStyle(0x152622, 1);
    g.fillRoundedRect(
      ORIGIN_X - 6,
      ORIGIN_Y - 6,
      CELL * BOARD_WIDTH + 12,
      CELL * BOARD_HEIGHT + 12,
      8,
    );
    g.lineStyle(1, 0x233832, 1);
    for (let x = 1; x < BOARD_WIDTH; x += 1) {
      g.lineBetween(
        ORIGIN_X + x * CELL,
        ORIGIN_Y,
        ORIGIN_X + x * CELL,
        ORIGIN_Y + CELL * BOARD_HEIGHT,
      );
    }
    for (let y = 1; y < BOARD_HEIGHT; y += 1) {
      g.lineBetween(
        ORIGIN_X,
        ORIGIN_Y + y * CELL,
        ORIGIN_X + CELL * BOARD_WIDTH,
        ORIGIN_Y + y * CELL,
      );
    }
    for (let y = 0; y < BOARD_HEIGHT; y += 1) {
      for (let x = 0; x < BOARD_WIDTH; x += 1) {
        const type = snapshot.board[y][x];
        if (type) this.drawCell(x, y, type, 1);
      }
    }
    for (const cell of snapshot.ghost) {
      g.lineStyle(1, COLORS[cell.type], 0.45);
      g.strokeRect(
        ORIGIN_X + cell.x * CELL + 2,
        ORIGIN_Y + cell.y * CELL + 2,
        CELL - 4,
        CELL - 4,
      );
    }
    for (const cell of snapshot.active) {
      this.drawCell(cell.x, cell.y, cell.type, 1);
    }

    this.drawNextPanel(snapshot.nextType);

    if (snapshot.status !== "playing" && snapshot.status !== "idle") {
      g.fillStyle(0x0a1512, 0.55);
      g.fillRect(
        ORIGIN_X - 6,
        ORIGIN_Y - 6,
        CELL * BOARD_WIDTH + 12,
        CELL * BOARD_HEIGHT + 12,
      );
    }

    if (
      snapshot.score !== this.lastScore ||
      snapshot.level !== this.lastLevel ||
      snapshot.lines !== this.lastLines ||
      snapshot.status !== this.lastStatus
    ) {
      this.lastScore = snapshot.score;
      this.lastLevel = snapshot.level;
      this.lastLines = snapshot.lines;
      this.lastStatus = snapshot.status;
      this.callbacks.onUpdate(snapshot);
    }
  }

  private drawNextPanel(next: PieceType | null): void {
    const g = this.graphics;
    const x = PANEL_X;
    const y = PANEL_Y + 22;
    g.fillStyle(0x152622, 1);
    g.fillRoundedRect(x, y, 96, 96, 8);
    if (!next) return;
    const shape = PREVIEW_SHAPES[next];
    const size = 18;
    const shapeWidth = shape[0].length * size;
    const shapeHeight = shape.length * size;
    const startX = x + (96 - shapeWidth) / 2;
    const startY = y + (96 - shapeHeight) / 2;
    shape.forEach((row, rowIndex) => {
      row.forEach((filled, colIndex) => {
        if (!filled) return;
        g.fillStyle(COLORS[next], 1);
        g.fillRect(
          startX + colIndex * size,
          startY + rowIndex * size,
          size - 2,
          size - 2,
        );
      });
    });
  }

  private drawCell(x: number, y: number, type: PieceType, alpha: number): void {
    const g = this.graphics;
    g.fillStyle(COLORS[type], alpha);
    g.fillRect(
      ORIGIN_X + x * CELL + 1,
      ORIGIN_Y + y * CELL + 1,
      CELL - 2,
      CELL - 2,
    );
    g.fillStyle(0xffffff, 0.16 * alpha);
    g.fillRect(ORIGIN_X + x * CELL + 1, ORIGIN_Y + y * CELL + 1, CELL - 2, 3);
  }
}

export class TetrisGame {
  private readonly engine = new TetrisEngine();
  private readonly game: Phaser.Game;
  private readonly scene: TetrisScene;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  constructor(parent: HTMLElement, private readonly callbacks: TetrisCallbacks) {
    this.engine.onGameOver = (result) => {
      this.callbacks.onUpdate(this.engine.getSnapshot());
      this.callbacks.onGameOver(result);
    };
    this.scene = new TetrisScene(this.engine, callbacks);
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: CANVAS_WIDTH,
      height: CANVAS_HEIGHT,
      backgroundColor: "#101d19",
      scene: [this.scene],
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      render: { antialias: true, pixelArt: false },
    });
    this.onKeyDown = (event) => this.handleKey(event);
    window.addEventListener("keydown", this.onKeyDown);
  }

  start(): void {
    this.engine.start();
    this.callbacks.onUpdate(this.engine.getSnapshot());
    this.callbacks.onPause(false);
  }

  togglePause(): void {
    if (!this.engine.togglePause()) return;
    this.callbacks.onPause(this.engine.statusNow === "paused");
  }

  pause(): void {
    if (this.engine.statusNow !== "playing") return;
    this.engine.pause();
    this.callbacks.onUpdate(this.engine.getSnapshot());
    this.callbacks.onPause(true);
  }

  get isPlaying(): boolean {
    return this.engine.statusNow === "playing";
  }

  moveLeft(): void {
    this.engine.moveLeft();
  }

  moveRight(): void {
    this.engine.moveRight();
  }

  softDrop(): void {
    this.engine.softDrop();
  }

  rotate(): void {
    this.engine.rotate(1);
  }

  hardDrop(): void {
    this.engine.hardDrop();
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    this.game.destroy(true);
  }

  private handleKey(event: KeyboardEvent): void {
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    const codes = [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Space",
    ];
    if (codes.includes(event.code)) event.preventDefault();
    switch (event.code) {
      case "ArrowLeft":
        this.engine.moveLeft();
        break;
      case "ArrowRight":
        this.engine.moveRight();
        break;
      case "ArrowDown":
        this.engine.softDrop();
        break;
      case "ArrowUp":
        if (!event.repeat) this.engine.rotate(1);
        break;
      case "Space":
        if (!event.repeat) this.engine.hardDrop();
        break;
      case "KeyP":
      case "Escape":
        if (!event.repeat) this.togglePause();
        break;
      default:
        break;
    }
  }
}
