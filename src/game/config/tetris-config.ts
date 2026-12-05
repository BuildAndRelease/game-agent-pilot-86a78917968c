/**
 * Data-driven tuning values for the Tetris game.
 * Keep gameplay numbers here so balance changes never require logic edits.
 */
export const TETRIS_CONFIG = {
  board: { width: 10, height: 20 },
  scoring: {
    lineClear: [0, 100, 300, 500, 800] as const,
    softDropPerCell: 1,
    hardDropPerCell: 2,
  },
  level: { linesPerLevel: 10, maxLevel: 20 },
  gravity: { baseMs: 800, stepMs: 60, minMs: 90 },
  lock: { delayMs: 500, maxResets: 15 },
} as const;
