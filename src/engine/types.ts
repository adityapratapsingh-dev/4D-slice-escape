/**
 * Shared vocabulary for the 4D slice engine. Everything in this file is plain
 * data so the level toolchain can run in Node (see scripts/verify-levels.ts)
 * without touching Three.js or the DOM.
 */

export type GameMode = 'daily' | 'campaign' | 'practice';

export type GameStatus = 'ready' | 'playing' | 'paused' | 'victory';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec4 extends Vec3 {
  w: number;
}

export interface CellRef {
  c: number;
  r: number;
}

/** Second (non-spatial) axis expressed as a band along W. */
export interface SliceBand {
  wCenter: number;
  wHalfWidth: number;
}

/** Oscillation of a block along a planar axis; the player rides the block. */
export interface Drift {
  axis: 'x' | 'z';
  amplitude: number;
  /** radians per second */
  speed: number;
  phase: number;
}

export type BlockKind =
  /** Walkable slab that exists across the whole W axis. */
  | 'platform'
  /** Walkable slab that only exists inside its W band. */
  | 'bridge'
  /** Blocks horizontal movement while it intersects the slice. */
  | 'wall'
  /** A wall that stays solid until its switch is pressed. */
  | 'gate'
  /** Collectible resonance shard. */
  | 'shard'
  /** Level exit portal. */
  | 'exit'
  /** W-locked switch that opens a gate. */
  | 'switch';

export interface HyperBlock extends SliceBand {
  id: string;
  kind: BlockKind;
  center: Vec3;
  half: Vec3;
  drift?: Drift;
  /** Gates and switches that share this id are wired together. */
  gateId?: string;
  cell?: CellRef;
}

export interface LevelData {
  id: string;
  mode: GameMode;
  /** Short label for the HUD, e.g. "Level 03" or "Daily". */
  label: string;
  /** Secondary label, e.g. the level name or the UTC date. */
  sublabel: string;
  seed: number;
  dateKey?: string;
  cols: number;
  rows: number;
  cellSize: number;
  start: Vec3;
  exitCell: CellRef;
  blocks: HyperBlock[];
  /** Minimum number of W-slice changes required, from the BFS solver. */
  par: number;
  parTimeMs: number;
  hint: string;
  difficulty: number;
}

export interface GameState {
  status: GameStatus;
  player: { x: number; z: number };
  w: number;
  shards: number;
  shardTotal: number;
  slices: number;
  elapsedMs: number;
  started: boolean;
}

export interface SliceMarker {
  w: number;
  kind: 'shard' | 'geometry';
}

export interface HudSnapshot {
  status: GameStatus;
  label: string;
  sublabel: string;
  shards: number;
  shardTotal: number;
  slices: number;
  par: number;
  elapsedMs: number;
  w: number;
  markers: SliceMarker[];
  exitOpen: boolean;
  hint: string;
}

export interface SolveReport {
  solvable: boolean;
  /** Minimum slice changes along an optimal route. */
  par: number;
  /** Actions (moves + slice changes) along that route. */
  actions: number;
  shards: number;
}

export const W_MIN = 0;
export const W_MAX = 1;

export const clampW = (w: number): number => Math.min(W_MAX, Math.max(W_MIN, w));
