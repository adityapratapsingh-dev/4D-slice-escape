import {
  type CellRef,
  type Drift,
  type GameMode,
  type HyperBlock,
  type LevelData,
  type SliceBand,
  type SolveReport,
  type Vec3,
} from './types';
import { dailySeed, dayIndex, mulberry32, type Rng } from './seededRng';

export const CELL_SIZE = 2;
/** Walkable slab thickness. */
const FLOOR_T = 0.5;
/** Collision radius the solver assumes; slightly larger than the engine's. */
const SOLVER_RADIUS = 0.36;
/** Discretised slices used by the reachability solver. */
export const SOLVER_SLICES = 16;

/** Exists across the whole W axis. */
const ALWAYS: SliceBand = { wCenter: 0.5, wHalfWidth: 0.56 };

const band = (wCenter: number, wHalfWidth: number): SliceBand => ({ wCenter, wHalfWidth });

/**
 * Wall bands. Two complementary halves of W mean consecutive walls cannot be
 * crossed at the same slice, which is what forces the player to re-slice.
 */
export const BANDS = {
  /** Solid over the low half of W → cross at a high slice. */
  low: band(0.24, 0.3),
  /** Solid over the high half of W → cross at a low slice. */
  high: band(0.76, 0.3),
  /** Solid in the middle → cross at either end. */
  mid: band(0.5, 0.17),
  /** Narrow laser gate. */
  pin: band(0.5, 0.075),
} as const;

export interface LevelSpec {
  id: string;
  name: string;
  hint: string;
  difficulty: number;
  /** Rows top → bottom. `.` void, `#` platform, `S` start, `X` exit. */
  grid: string[];
  shards?: { at: CellRef; band?: SliceBand }[];
  walls?: { a: CellRef; b: CellRef; band: SliceBand }[];
  bridges?: {
    a: CellRef;
    b: CellRef;
    band: SliceBand;
    drift?: { amplitude?: number; speed?: number; offset?: number };
  }[];
  gates?: { a: CellRef; b: CellRef; gateId: string }[];
  switches?: { at: CellRef; gateId: string; band: SliceBand }[];
  parTimeMs?: number;
}

interface GridCtx {
  cols: number;
  rows: number;
  cellSize: number;
}

const cellPos = (ctx: GridCtx, c: number, r: number): Vec3 => ({
  x: (c - (ctx.cols - 1) / 2) * ctx.cellSize,
  y: 0,
  z: (r - (ctx.rows - 1) / 2) * ctx.cellSize,
});

const cellKey = (c: number, r: number): string => `${c}:${r}`;

const isSolidAt = (block: SliceBand, w: number): boolean =>
  Math.abs(w - block.wCenter) < block.wHalfWidth;

const containsXZ = (block: HyperBlock, x: number, z: number): boolean =>
  Math.abs(x - block.center.x) <= block.half.x && Math.abs(z - block.center.z) <= block.half.z;

const circleHitsBlock = (block: HyperBlock, x: number, z: number, radius: number): boolean => {
  const dx = Math.max(Math.abs(x - block.center.x) - block.half.x, 0);
  const dz = Math.max(Math.abs(z - block.center.z) - block.half.z, 0);
  return dx * dx + dz * dz < radius * radius;
};

/** ---------- level construction ---------- */

function makeWall(
  id: string,
  ctx: GridCtx,
  a: CellRef,
  b: CellRef,
  bnd: SliceBand,
  kind: 'wall' | 'gate',
  gateId?: string,
): HyperBlock {
  const pa = cellPos(ctx, a.c, a.r);
  const pb = cellPos(ctx, b.c, b.r);
  const horizontal = a.r === b.r;
  const overshoot = CELL_SIZE / 2 + 0.22;
  const thickness = kind === 'gate' ? 0.16 : 0.24;
  const height = kind === 'gate' ? 0.9 : 0.72;
  return {
    id,
    kind,
    center: { x: (pa.x + pb.x) / 2, y: height, z: (pa.z + pb.z) / 2 },
    half: {
      x: horizontal ? thickness : overshoot,
      y: height,
      z: horizontal ? overshoot : thickness,
    },
    wCenter: bnd.wCenter,
    wHalfWidth: bnd.wHalfWidth,
    gateId,
    cell: a,
  };
}

function makeBridge(
  id: string,
  ctx: GridCtx,
  a: CellRef,
  b: CellRef,
  bnd: SliceBand,
  driftSpec?: { amplitude?: number; speed?: number; offset?: number },
): HyperBlock {
  const pa = cellPos(ctx, a.c, a.r);
  const pb = cellPos(ctx, b.c, b.r);
  const horizontal = a.r === b.r;
  const span = Math.hypot(pb.x - pa.x, pb.z - pa.z);
  const drift: Drift | undefined = driftSpec
    ? {
        axis: horizontal ? 'x' : 'z',
        amplitude: driftSpec.amplitude ?? 0.45,
        speed: driftSpec.speed ?? 1.05,
        phase: driftSpec.offset ?? 0,
      }
    : undefined;
  return {
    id,
    kind: 'bridge',
    center: { x: (pa.x + pb.x) / 2, y: -0.12, z: (pa.z + pb.z) / 2 },
    half: {
      x: horizontal ? span / 2 + 0.3 : 0.52,
      y: 0.12,
      z: horizontal ? 0.52 : span / 2 + 0.3,
    },
    wCenter: bnd.wCenter,
    wHalfWidth: bnd.wHalfWidth,
    ...(drift ? { drift } : {}),
    cell: b,
  };
}

export interface BuildMeta {
  mode: GameMode;
  label: string;
  sublabel: string;
  seed: number;
  dateKey?: string;
  hint?: string;
  difficulty?: number;
}

/** Turns an authored spec into concrete 4D geometry and solves it for par. */
export function buildLevelFromSpec(spec: LevelSpec, meta: BuildMeta): LevelData {
  const rows = spec.grid.length;
  const cols = Math.max(...spec.grid.map((line) => line.length));
  const ctx: GridCtx = { cols, rows, cellSize: CELL_SIZE };
  const half = CELL_SIZE / 2;
  const blocks: HyperBlock[] = [];

  let startCell: CellRef | null = null;
  let exitCell: CellRef | null = null;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const ch = spec.grid[r][c] ?? '.';
      if (ch === '.') continue;
      const p = cellPos(ctx, c, r);
      blocks.push({
        id: `floor:${c}:${r}`,
        kind: 'platform',
        center: { x: p.x, y: -FLOOR_T / 2, z: p.z },
        half: { x: half, y: FLOOR_T / 2, z: half },
        ...ALWAYS,
        cell: { c, r },
      });
      if (ch === 'S') startCell = { c, r };
      if (ch === 'X') exitCell = { c, r };
    }
  }

  if (!startCell || !exitCell) throw new Error(`level "${spec.id}" is missing a start or exit cell`);
  const start: CellRef = startCell;
  const exit: CellRef = exitCell;
  const startPos = cellPos(ctx, start.c, start.r);
  const exitPos = cellPos(ctx, exit.c, exit.r);

  blocks.push({
    id: 'exit:portal',
    kind: 'exit',
    center: { x: exitPos.x, y: 1.05, z: exitPos.z },
    half: { x: 0.92, y: 1.05, z: 0.92 },
    ...ALWAYS,
    cell: exit,
  });

  (spec.shards ?? []).forEach((shard, i) => {
    const p = cellPos(ctx, shard.at.c, shard.at.r);
    blocks.push({
      id: `shard:${i}`,
      kind: 'shard',
      center: { x: p.x, y: 0.95, z: p.z },
      half: { x: 0.34, y: 0.34, z: 0.34 },
      ...(shard.band ?? ALWAYS),
      cell: shard.at,
    });
  });

  (spec.walls ?? []).forEach((wall, i) => {
    blocks.push(makeWall(`wall:${i}`, ctx, wall.a, wall.b, wall.band, 'wall'));
  });

  (spec.gates ?? []).forEach((gate, i) => {
    blocks.push(makeWall(`gate:${i}`, ctx, gate.a, gate.b, ALWAYS, 'gate', gate.gateId));
  });

  (spec.switches ?? []).forEach((sw, i) => {
    const p = cellPos(ctx, sw.at.c, sw.at.r);
    blocks.push({
      id: `switch:${i}`,
      kind: 'switch',
      center: { x: p.x, y: 0.16, z: p.z },
      half: { x: 0.4, y: 0.16, z: 0.4 },
      ...sw.band,
      gateId: sw.gateId,
      cell: sw.at,
    });
  });

  (spec.bridges ?? []).forEach((bridge, i) => {
    blocks.push(makeBridge(`bridge:${i}`, ctx, bridge.a, bridge.b, bridge.band, bridge.drift));
  });

  const level: LevelData = {
    id: spec.id,
    mode: meta.mode,
    label: meta.label,
    sublabel: meta.sublabel,
    seed: meta.seed,
    ...(meta.dateKey ? { dateKey: meta.dateKey } : {}),
    cols,
    rows,
    cellSize: CELL_SIZE,
    start: { x: startPos.x, y: 0, z: startPos.z },
    exitCell: exit,
    blocks,
    par: 0,
    parTimeMs: spec.parTimeMs ?? 30_000,
    hint: meta.hint ?? spec.hint,
    difficulty: meta.difficulty ?? spec.difficulty,
  };

  const report = solveLevel(level);
  level.par = report.solvable ? report.par : -1;
  if (!spec.parTimeMs) level.parTimeMs = estimateParTime(level, report);
  return level;
}

export function estimateParTime(level: LevelData, report: SolveReport): number {
  const walkable = level.blocks.filter((b) => b.kind === 'platform').length;
  const shards = level.blocks.filter((b) => b.kind === 'shard').length;
  const base = 9_000 + walkable * 320 + shards * 1_400 + Math.max(report.par, 1) * 4_200;
  return Math.round(base / 500) * 500;
}

/** ---------- reachability solver (Dijkstra over cell × slice × flags) ---------- */

interface Link {
  a: number;
  b: number;
  /** For every sampled point along the link, the blocks that could support it. */
  supports: number[][];
  walls: number[];
  gates: { idx: number; bit: number }[];
}

interface Adjacency {
  to: number;
  bits: number;
}

class MinHeap<T> {
  private items: T[] = [];

  constructor(private readonly less: (a: T, b: T) => boolean) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(this.items[i], this.items[parent])) break;
      const tmp = this.items[i];
      this.items[i] = this.items[parent];
      this.items[parent] = tmp;
      i = parent;
    }
  }

  pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.items.length && this.less(this.items[l], this.items[smallest])) smallest = l;
        if (r < this.items.length && this.less(this.items[r], this.items[smallest])) smallest = r;
        if (smallest === i) break;
        const tmp = this.items[i];
        this.items[i] = this.items[smallest];
        this.items[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * Proves a room is completable and returns the minimum number of W-slice
 * changes. The physical geometry is sampled, so the result describes the room
 * the player actually walks through — not an abstract graph.
 */
export function solveLevel(level: LevelData, sliceCount = SOLVER_SLICES): SolveReport {
  const empty: SolveReport = { solvable: false, par: 0, actions: 0, shards: 0 };
  const S = Math.max(4, Math.floor(sliceCount));
  const blocks = level.blocks;
  const ctx: GridCtx = { cols: level.cols, rows: level.rows, cellSize: level.cellSize };

  const cellRefs: CellRef[] = [];
  const cellIndex = new Map<string, number>();
  blocks.forEach((b) => {
    if (b.kind !== 'platform' || !b.cell) return;
    const key = cellKey(b.cell.c, b.cell.r);
    if (cellIndex.has(key)) return;
    cellIndex.set(key, cellRefs.length);
    cellRefs.push(b.cell);
  });
  const nodeCount = cellRefs.length;
  if (nodeCount === 0) return empty;
  const nodePos = cellRefs.map((cell) => cellPos(ctx, cell.c, cell.r));

  const shardList: { cell: number; idx: number }[] = [];
  const switchList: { cell: number; idx: number; bit: number }[] = [];
  const gateBits = new Map<string, number>();
  const gateBitFor = (id: string): number => {
    const known = gateBits.get(id);
    if (known !== undefined) return known;
    const bit = 1 << gateBits.size;
    gateBits.set(id, bit);
    return bit;
  };

  blocks.forEach((b, idx) => {
    if (!b.cell) return;
    const cell = cellIndex.get(cellKey(b.cell.c, b.cell.r));
    if (cell === undefined) return;
    if (b.kind === 'shard') shardList.push({ cell, idx });
    if (b.kind === 'switch' && b.gateId) switchList.push({ cell, idx, bit: gateBitFor(b.gateId) });
    if (b.kind === 'gate' && b.gateId) gateBitFor(b.gateId);
  });

  // Candidate links: orthogonal neighbours, plus straight two-cell spans (bridges).
  const links: Link[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    for (let j = i + 1; j < nodeCount; j += 1) {
      const a = cellRefs[i];
      const b = cellRefs[j];
      const dc = Math.abs(a.c - b.c);
      const dr = Math.abs(a.r - b.r);
      const straight = (dc === 0 && dr > 0 && dr <= 2) || (dr === 0 && dc > 0 && dc <= 2);
      if (!straight) continue;

      const from = nodePos[i];
      const to = nodePos[j];
      const dist = Math.hypot(to.x - from.x, to.z - from.z);
      const steps = Math.max(2, Math.ceil(dist / 0.25));
      const supports: number[][] = [];
      const wallSet = new Set<number>();
      const gateSet = new Set<number>();
      let impossible = false;

      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const x = from.x + (to.x - from.x) * t;
        const z = from.z + (to.z - from.z) * t;
        const support: number[] = [];
        blocks.forEach((block, idx) => {
          if (block.kind === 'platform' || block.kind === 'bridge') {
            if (containsXZ(block, x, z)) support.push(idx);
          } else if (block.kind === 'wall' || block.kind === 'gate') {
            if (circleHitsBlock(block, x, z, SOLVER_RADIUS)) {
              if (block.kind === 'wall') wallSet.add(idx);
              else gateSet.add(idx);
            }
          }
        });
        if (support.length === 0) {
          impossible = true;
          break;
        }
        supports.push(support);
      }
      if (impossible) continue;

      links.push({
        a: i,
        b: j,
        supports,
        walls: [...wallSet],
        gates: [...gateSet].map((idx) => ({
          idx,
          bit: gateBitFor(blocks[idx].gateId ?? `gate-${idx}`),
        })),
      });
    }
  }

  const sliceW = (s: number): number => (s + 0.5) / S;

  // adj[slice][cell] — links that are physically traversable at that slice.
  const adj: Adjacency[][][] = [];
  for (let s = 0; s < S; s += 1) {
    const w = sliceW(s);
    const perCell: Adjacency[][] = Array.from({ length: nodeCount }, () => []);
    links.forEach((link) => {
      let ok = true;
      for (let k = 0; k < link.supports.length && ok; k += 1) {
        const options = link.supports[k];
        let solid = false;
        for (let o = 0; o < options.length; o += 1) {
          if (isSolidAt(blocks[options[o]], w)) {
            solid = true;
            break;
          }
        }
        if (!solid) ok = false;
      }
      if (!ok) return;
      for (let k = 0; k < link.walls.length; k += 1) {
        if (isSolidAt(blocks[link.walls[k]], w)) return;
      }
      let bits = 0;
      for (let k = 0; k < link.gates.length; k += 1) bits |= link.gates[k].bit;
      perCell[link.a].push({ to: link.b, bits });
      perCell[link.b].push({ to: link.a, bits });
    });
    adj.push(perCell);
  }

  const shardCount = shardList.length;
  const shardFull = shardCount === 0 ? 0 : (1 << shardCount) - 1;
  const shardMul = 1 << Math.max(shardCount, 1);
  const switchMul = 1 << Math.max(gateBits.size, 1);

  // What a given cell/slice does to the flag masks.
  const effects: { shard: number; sw: number }[][] = Array.from({ length: nodeCount }, () =>
    Array.from({ length: S }, () => ({ shard: 0, sw: 0 })),
  );
  for (let s = 0; s < S; s += 1) {
    const w = sliceW(s);
    shardList.forEach((shard, bit) => {
      if (isSolidAt(blocks[shard.idx], w)) effects[shard.cell][s].shard |= 1 << bit;
    });
    switchList.forEach((sw) => {
      if (isSolidAt(blocks[sw.idx], w)) effects[sw.cell][s].sw |= sw.bit;
    });
  }

  const exitNode = cellIndex.get(cellKey(level.exitCell.c, level.exitCell.r));
  if (exitNode === undefined) return empty;

  let startNode = exitNode;
  let bestStart = Number.POSITIVE_INFINITY;
  for (let i = 0; i < nodeCount; i += 1) {
    const d = Math.hypot(nodePos[i].x - level.start.x, nodePos[i].z - level.start.z);
    if (d < bestStart) {
      bestStart = d;
      startNode = i;
    }
  }
  if (bestStart > level.cellSize) return empty;

  const startSlice = Math.min(S - 1, Math.max(0, Math.round(0.5 * S - 0.5)));
  const encode = (cell: number, slice: number, shard: number, sw: number): number =>
    ((cell * S + slice) * shardMul + shard) * switchMul + sw;

  interface SearchNode {
    key: number;
    cell: number;
    slice: number;
    shard: number;
    sw: number;
    slices: number;
    actions: number;
  }

  const best = new Map<number, { slices: number; actions: number }>();
  const heap = new MinHeap<SearchNode>((a, b) =>
    a.slices !== b.slices ? a.slices < b.slices : a.actions < b.actions,
  );

  const relax = (node: SearchNode): void => {
    const known = best.get(node.key);
    if (known) {
      if (known.slices < node.slices) return;
      if (known.slices === node.slices && known.actions <= node.actions) return;
    }
    best.set(node.key, { slices: node.slices, actions: node.actions });
    heap.push(node);
  };

  const startEffect = effects[startNode][startSlice];
  relax({
    key: encode(startNode, startSlice, startEffect.shard, startEffect.sw),
    cell: startNode,
    slice: startSlice,
    shard: startEffect.shard,
    sw: startEffect.sw,
    slices: 0,
    actions: 0,
  });

  let guard = 0;
  while (heap.size > 0 && guard < 400_000) {
    guard += 1;
    const node = heap.pop();
    if (!node) break;
    const known = best.get(node.key);
    if (!known) continue;
    if (known.slices !== node.slices || known.actions !== node.actions) continue;

    if (node.cell === exitNode && node.shard === shardFull) {
      return { solvable: true, par: node.slices, actions: node.actions, shards: shardCount };
    }

    const here = adj[node.slice][node.cell];
    for (let i = 0; i < here.length; i += 1) {
      const next = here[i];
      if (next.bits !== 0 && (node.sw & next.bits) !== next.bits) continue;
      const eff = effects[next.to][node.slice];
      relax({
        key: encode(next.to, node.slice, node.shard | eff.shard, node.sw | eff.sw),
        cell: next.to,
        slice: node.slice,
        shard: node.shard | eff.shard,
        sw: node.sw | eff.sw,
        slices: node.slices,
        actions: node.actions + 1,
      });
    }

    for (let s = 0; s < S; s += 1) {
      if (s === node.slice) continue;
      const eff = effects[node.cell][s];
      relax({
        key: encode(node.cell, s, node.shard | eff.shard, node.sw | eff.sw),
        cell: node.cell,
        slice: s,
        shard: node.shard | eff.shard,
        sw: node.sw | eff.sw,
        slices: node.slices + 1,
        actions: node.actions + 1,
      });
    }
  }

  return { solvable: false, par: 0, actions: 0, shards: shardCount };
}

export const isLevelSolvable = (level: LevelData, slices = SOLVER_SLICES): boolean =>
  solveLevel(level, slices).solvable;

/** Distinct W bands worth marking on the slider. */
export function computeSliceMarkers(level: LevelData): { w: number; kind: 'shard' | 'geometry' }[] {
  const out: { w: number; kind: 'shard' | 'geometry' }[] = [];
  const seen = new Set<string>();
  level.blocks.forEach((b) => {
    if (b.kind === 'platform' || b.kind === 'exit') return;
    if (b.wHalfWidth > 0.3) return;
    const kind: 'shard' | 'geometry' = b.kind === 'shard' ? 'shard' : 'geometry';
    const key = `${kind}:${b.wCenter.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ w: b.wCenter, kind });
  });
  return out.sort((a, b) => a.w - b.w);
}

/** ---------- procedural rooms (Daily / Practice) ---------- */

type CR = [number, number];

const toRef = ([c, r]: CR): CellRef => ({ c, r });

const cellKeyOf = (cell: CellRef): string => cellKey(cell.c, cell.r);

interface Carved {
  cells: CellRef[];
  path: CellRef[];
  start: CellRef;
  exit: CellRef;
}

/** Carves a monotone, winding corridor from the left edge to the right edge. */
function carveCorridor(rng: Rng, size: number): Carved {
  const start: CellRef = { c: 0, r: 1 + rng.int(Math.max(1, size - 2)) };
  const exit: CellRef = { c: size - 1, r: 1 + rng.int(Math.max(1, size - 2)) };
  const seen = new Set<string>([cellKeyOf(start)]);
  const path: CellRef[] = [start];
  const cells: CellRef[] = [start];
  let cur = start;
  let guard = 0;

  const add = (cell: CellRef): void => {
    seen.add(cellKeyOf(cell));
    cells.push(cell);
    path.push(cell);
    cur = cell;
  };

  while (!(cur.c === size - 1 && cur.r === exit.r) && guard < 400) {
    guard += 1;
    const right = cur.c + 1 < size ? { c: cur.c + 1, r: cur.r } : null;
    const up = cur.r > 0 ? { c: cur.c, r: cur.r - 1 } : null;
    const down = cur.r < size - 1 ? { c: cur.c, r: cur.r + 1 } : null;
    const vertical = [up, down].filter(
      (v): v is CellRef => v !== null && !seen.has(cellKeyOf(v)),
    );
    const canRight = right !== null && !seen.has(cellKeyOf(right));

    if (cur.c === size - 1) {
      const toward = vertical.filter((v) => Math.abs(v.r - exit.r) < Math.abs(cur.r - exit.r));
      const pick = toward[0] ?? vertical[0];
      if (!pick) break;
      add(pick);
      continue;
    }

    if (canRight && (rng.chance(0.6) || vertical.length === 0)) {
      add(right as CellRef);
      continue;
    }
    if (vertical.length > 0) {
      const toward = vertical.filter((v) => Math.abs(v.r - exit.r) < Math.abs(cur.r - exit.r));
      const pick = toward.length > 0 && rng.chance(0.75) ? toward[0] : vertical[rng.int(vertical.length)];
      add(pick);
      continue;
    }
    if (canRight) {
      add(right as CellRef);
      continue;
    }
    break;
  }

  while (cur.c < size - 1) add({ c: cur.c + 1, r: cur.r });
  while (cur.r !== exit.r) add({ c: cur.c, r: cur.r + (exit.r > cur.r ? 1 : -1) });

  return { cells, path, start, exit };
}

/** A procedurally assembled room spec. Retried until it meets its par target. */
function buildProceduralSpec(rng: Rng, size: number, shardCount: number, targetPar: number): LevelSpec {
  const { cells, path, start, exit } = carveCorridor(rng, size);
  const occupied = new Set(cells.map(cellKeyOf));

  // Widen a few bends into small rooms.
  const baseLen = cells.length;
  for (let i = 1; i < baseLen; i += 1) {
    if (!rng.chance(0.3)) continue;
    const cell = cells[i];
    const dirs: CR[] = rng.shuffle<CR>([
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]);
    for (const [dc, dr] of dirs) {
      const c = cell.c + dc;
      const r = cell.r + dr;
      if (c < 0 || r < 0 || c >= size || r >= size) continue;
      if (occupied.has(cellKey(c, r))) continue;
      occupied.add(cellKey(c, r));
      cells.push({ c, r });
      break;
    }
  }

  // Short dead-end alcoves for shards.
  const branchTips: CellRef[] = [];
  const branchCount = 2 + rng.int(2);
  for (let i = 0; i < branchCount; i += 1) {
    const base = path[1 + rng.int(Math.max(1, path.length - 2))];
    const dirs: CR[] = rng.shuffle<CR>([
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]);
    for (const [dc, dr] of dirs) {
      const c = base.c + dc;
      const r = base.r + dr;
      if (c < 0 || r < 0 || c >= size || r >= size) continue;
      if (occupied.has(cellKey(c, r))) continue;
      occupied.add(cellKey(c, r));
      cells.push({ c, r });
      branchTips.push({ c, r });
      if (rng.chance(0.45)) {
        const c2 = c + dc;
        const r2 = r + dr;
        if (c2 >= 0 && r2 >= 0 && c2 < size && r2 < size && !occupied.has(cellKey(c2, r2))) {
          occupied.add(cellKey(c2, r2));
          cells.push({ c: c2, r: r2 });
          branchTips.push({ c: c2, r: r2 });
        }
      }
      break;
    }
  }

  const neighboursOf = (cell: CellRef): CellRef[] =>
    [
      { c: cell.c + 1, r: cell.r },
      { c: cell.c - 1, r: cell.r },
      { c: cell.c, r: cell.r + 1 },
      { c: cell.c, r: cell.r - 1 },
    ].filter((n) => occupied.has(cellKey(n.c, n.r)));

  // Replace a straight, single-degree path cell with a bridge across a chasm.
  const bridges: NonNullable<LevelSpec['bridges']> = [];
  const bridgeMax = rng.chance(0.55) ? 2 : 1;
  const bridgeBands = [band(0.3, 0.085), band(0.5, 0.085), band(0.7, 0.085)];
  for (let i = 0; i < path.length - 2 && bridges.length < bridgeMax; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const c = path[i + 2];
    if (!occupied.has(cellKeyOf(a)) || !occupied.has(cellKeyOf(b)) || !occupied.has(cellKeyOf(c))) continue;
    const straight = (a.r === b.r && b.r === c.r) || (a.c === b.c && b.c === c.c);
    if (!straight) continue;
    if (Math.abs(a.c - c.c) + Math.abs(a.r - c.r) !== 2) continue;
    if (neighboursOf(b).length !== 2) continue;
    if (cellKeyOf(b) === cellKeyOf(start) || cellKeyOf(b) === cellKeyOf(exit)) continue;
    if (branchTips.some((tip) => cellKeyOf(tip) === cellKeyOf(b))) continue;
    occupied.delete(cellKeyOf(b));
    const idx = cells.findIndex((cell) => cellKeyOf(cell) === cellKeyOf(b));
    if (idx >= 0) cells.splice(idx, 1);
    bridges.push({
      a,
      b: c,
      band: bridgeBands[rng.int(bridgeBands.length)],
      ...(rng.chance(0.35)
        ? { drift: { amplitude: 0.45, speed: 0.9, offset: rng.range(0, 6.28) } }
        : {}),
    });
  }

  // Slice doors along the spine, alternating bands so one slice can never do it all.
  const walls: NonNullable<LevelSpec['walls']> = [];
  const wallMax = 1 + targetPar;
  for (let i = 0; i < path.length - 1 && walls.length < wallMax; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    if (!occupied.has(cellKeyOf(a)) || !occupied.has(cellKeyOf(b))) continue;
    if (Math.abs(a.c - b.c) + Math.abs(a.r - b.r) !== 1) continue;
    if (!rng.chance(0.66)) continue;
    const bnd = walls.length === 0 ? BANDS.mid : walls.length % 2 === 1 ? BANDS.low : BANDS.high;
    walls.push({ a, b, band: bnd });
  }

  // Shards: distant alcoves first, then any far cell that is not start/exit.
  const used = new Set<string>([cellKeyOf(start), cellKeyOf(exit)]);
  const shardCells: CellRef[] = [];
  const distanceFromStart = (cell: CellRef): number =>
    Math.hypot(cell.c - start.c, cell.r - start.r);
  const tipsFirst = [...branchTips].sort((a, b) => distanceFromStart(b) - distanceFromStart(a));
  const rest = [...cells].sort((a, b) => distanceFromStart(b) - distanceFromStart(a));
  for (const candidate of [...tipsFirst, ...rest]) {
    if (shardCells.length >= shardCount) break;
    const k = cellKeyOf(candidate);
    if (used.has(k)) continue;
    used.add(k);
    shardCells.push(candidate);
  }

  const shardBands = [ALWAYS, band(0.5, 0.09), band(0.32, 0.09), band(0.7, 0.09)];
  const shards = shardCells.map((at, i) => ({
    at,
    band: i === 0 ? ALWAYS : shardBands[1 + (i % 3)],
  }));

  const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => '.'));
  cells.forEach((cell) => {
    grid[cell.r][cell.c] = '#';
  });
  grid[start.r][start.c] = 'S';
  grid[exit.r][exit.c] = 'X';

  return {
    id: 'generated',
    name: 'Generated Room',
    hint: 'Drag the W slider until the walls dissolve, then walk through.',
    difficulty: targetPar,
    grid: grid.map((row) => row.join('')),
    shards,
    walls,
    bridges,
  };
}

export interface GeneratedLevelOptions {
  seed: number;
  mode: 'daily' | 'practice';
  label: string;
  sublabel: string;
  dateKey?: string;
  size: number;
  shardCount: number;
  targetPar: number;
  difficulty: number;
}

const FALLBACK_SPEC: LevelSpec = {
  id: 'fallback',
  name: 'Fallback',
  hint: 'Slice through.',
  difficulty: 1,
  grid: ['.....', 'S###X', '.....'],
  walls: [{ a: { c: 1, r: 1 }, b: { c: 2, r: 1 }, band: BANDS.mid }],
  shards: [{ at: { c: 3, r: 1 } }],
};

export function generateLevel(options: GeneratedLevelOptions): LevelData {
  const rng = mulberry32(options.seed);
  const meta: BuildMeta = {
    mode: options.mode,
    label: options.label,
    sublabel: options.sublabel,
    seed: options.seed,
    ...(options.dateKey ? { dateKey: options.dateKey } : {}),
    difficulty: options.difficulty,
  };
  let best: LevelData | null = null;

  for (let attempt = 0; attempt < 26; attempt += 1) {
    const spec = buildProceduralSpec(rng, options.size, options.shardCount, options.targetPar);
    const level = buildLevelFromSpec(spec, meta);
    if (level.par < 0) continue;
    if (level.par >= options.targetPar) return level;
    if (!best || level.par > best.par) best = level;
  }

  return best ?? buildLevelFromSpec(FALLBACK_SPEC, meta);
}

export function getDailyLevel(dateKey: string): LevelData {
  const seed = dailySeed(dateKey);
  const day = dayIndex(dateKey);
  return generateLevel({
    seed,
    mode: 'daily',
    label: 'Daily Escape',
    sublabel: dateKey,
    dateKey,
    size: day % 2 === 0 ? 7 : 9,
    shardCount: 3,
    targetPar: 2 + (day % 3),
    difficulty: 2 + (day % 3),
  });
}

export function getPracticeLevel(seed: number = Math.floor(Math.random() * 0xffffffff)): LevelData {
  const rng = mulberry32(seed);
  const targetPar = 2 + rng.int(3);
  return generateLevel({
    seed,
    mode: 'practice',
    label: 'Practice',
    sublabel: `Seed ${seed.toString(36).toUpperCase().slice(0, 6)}`,
    size: rng.chance(0.5) ? 7 : 9,
    shardCount: 3,
    targetPar,
    difficulty: targetPar,
  });
}

/** ---------- campaign ---------- */

interface CampaignInput {
  id: string;
  name: string;
  hint: string;
  difficulty: number;
  cols: number;
  rows: number;
  path: CR[];
  extras?: CR[];
  start: CR;
  exit: CR;
  shards?: { at: CR; band?: SliceBand }[];
  walls?: { a: CR; b: CR; band: SliceBand }[];
  bridges?: {
    a: CR;
    b: CR;
    band: SliceBand;
    drift?: { amplitude?: number; speed?: number; offset?: number };
  }[];
  gates?: { a: CR; b: CR; gateId: string }[];
  switches?: { at: CR; gateId: string; band: SliceBand }[];
  parTimeMs?: number;
}

function campaignSpec(input: CampaignInput): LevelSpec {
  const cells = new Set<string>();
  const add = ([c, r]: CR): void => {
    cells.add(cellKey(c, r));
  };
  input.path.forEach(add);
  (input.extras ?? []).forEach(add);
  add(input.start);
  add(input.exit);

  const grid = Array.from({ length: input.rows }, () =>
    Array.from({ length: input.cols }, () => '.'),
  );
  cells.forEach((key) => {
    const [c, r] = key.split(':').map(Number);
    if (r >= 0 && r < input.rows && c >= 0 && c < input.cols) grid[r][c] = '#';
  });
  grid[input.start[1]][input.start[0]] = 'S';
  grid[input.exit[1]][input.exit[0]] = 'X';

  return {
    id: input.id,
    name: input.name,
    hint: input.hint,
    difficulty: input.difficulty,
    grid: grid.map((row) => row.join('')),
    shards: (input.shards ?? []).map((s) => ({
      at: toRef(s.at),
      ...(s.band ? { band: s.band } : {}),
    })),
    walls: (input.walls ?? []).map((w) => ({ a: toRef(w.a), b: toRef(w.b), band: w.band })),
    bridges: (input.bridges ?? []).map((b) => ({
      a: toRef(b.a),
      b: toRef(b.b),
      band: b.band,
      ...(b.drift ? { drift: b.drift } : {}),
    })),
    gates: (input.gates ?? []).map((g) => ({ a: toRef(g.a), b: toRef(g.b), gateId: g.gateId })),
    switches: (input.switches ?? []).map((s) => ({
      at: toRef(s.at),
      gateId: s.gateId,
      band: s.band,
    })),
    ...(input.parTimeMs ? { parTimeMs: input.parTimeMs } : {}),
  };
}

const CAMPAIGN_SPECS: LevelSpec[] = [
  campaignSpec({
    id: 'c01',
    name: 'Cold Open',
    hint: 'One door. Drag the W slider until it phases out, then walk through.',
    difficulty: 1,
    cols: 7,
    rows: 3,
    start: [0, 1],
    exit: [6, 1],
    path: [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
    ],
    shards: [{ at: [4, 1] }],
    walls: [{ a: [1, 1], b: [2, 1], band: BANDS.mid }],
  }),
  campaignSpec({
    id: 'c02',
    name: 'Two Doors',
    hint: 'The walls occupy opposite halves of W. No single slice opens both.',
    difficulty: 2,
    cols: 9,
    rows: 3,
    start: [0, 1],
    exit: [8, 1],
    path: [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
    ],
    shards: [{ at: [3, 1] }, { at: [7, 1] }],
    walls: [
      { a: [1, 1], b: [2, 1], band: BANDS.low },
      { a: [5, 1], b: [6, 1], band: BANDS.high },
    ],
  }),
  campaignSpec({
    id: 'c03',
    name: 'Elbow',
    hint: 'Solids matter in W and in space. Detour for the shard in the alcove.',
    difficulty: 3,
    cols: 6,
    rows: 5,
    start: [0, 1],
    exit: [5, 4],
    path: [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [3, 2],
      [3, 3],
      [3, 4],
      [4, 4],
      [5, 4],
    ],
    extras: [
      [4, 3],
      [5, 3],
    ],
    shards: [{ at: [2, 1] }, { at: [5, 3], band: { wCenter: 0.5, wHalfWidth: 0.09 } }],
    walls: [
      { a: [1, 1], b: [2, 1], band: BANDS.low },
      { a: [3, 2], b: [3, 3], band: BANDS.high },
    ],
  }),
  campaignSpec({
    id: 'c04',
    name: 'Chasm',
    hint: 'The span only exists near the middle of W. The door beyond wants a low slice.',
    difficulty: 3,
    cols: 7,
    rows: 3,
    start: [0, 1],
    exit: [6, 1],
    path: [
      [0, 1],
      [1, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
    ],
    extras: [[6, 0]],
    bridges: [{ a: [1, 1], b: [3, 1], band: { wCenter: 0.5, wHalfWidth: 0.085 } }],
    shards: [{ at: [4, 1] }, { at: [6, 0], band: { wCenter: 0.8, wHalfWidth: 0.09 } }],
    walls: [{ a: [4, 1], b: [5, 1], band: BANDS.high }],
  }),
  campaignSpec({
    id: 'c05',
    name: 'Switchback',
    hint: 'Left, then up, then left again. Each turn flips the slice you need.',
    difficulty: 4,
    cols: 7,
    rows: 5,
    start: [0, 4],
    exit: [6, 1],
    path: [
      [0, 4],
      [1, 4],
      [2, 4],
      [3, 4],
      [3, 3],
      [3, 2],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
    ],
    extras: [
      [2, 1],
      [1, 1],
    ],
    shards: [{ at: [2, 4] }, { at: [1, 1], band: { wCenter: 0.35, wHalfWidth: 0.09 } }],
    walls: [
      { a: [1, 4], b: [2, 4], band: BANDS.low },
      { a: [3, 3], b: [3, 2], band: BANDS.high },
      { a: [3, 1], b: [4, 1], band: BANDS.low },
      { a: [5, 1], b: [6, 1], band: BANDS.high },
    ],
  }),
  campaignSpec({
    id: 'c06',
    name: 'Needles',
    hint: 'Two shards, two narrow bands, opposite ends of W. Plan the order.',
    difficulty: 5,
    cols: 7,
    rows: 5,
    start: [0, 2],
    exit: [6, 2],
    path: [
      [0, 2],
      [1, 2],
      [2, 2],
      [4, 2],
      [5, 2],
      [6, 2],
    ],
    extras: [
      [1, 1],
      [1, 3],
      [5, 1],
      [5, 3],
    ],
    bridges: [{ a: [2, 2], b: [4, 2], band: { wCenter: 0.5, wHalfWidth: 0.08 } }],
    shards: [
      { at: [1, 1], band: { wCenter: 0.2, wHalfWidth: 0.09 } },
      { at: [5, 1], band: { wCenter: 0.8, wHalfWidth: 0.09 } },
    ],
    walls: [{ a: [4, 2], b: [5, 2], band: BANDS.high }],
  }),
  campaignSpec({
    id: 'c07',
    name: 'Vault',
    hint: 'The switch is W-locked. Press it in its own slice to open the gate.',
    difficulty: 4,
    cols: 9,
    rows: 5,
    start: [0, 2],
    exit: [8, 2],
    path: [
      [0, 2],
      [1, 2],
      [2, 2],
      [3, 2],
      [4, 2],
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
    ],
    extras: [
      [2, 1],
      [2, 0],
      [4, 3],
      [4, 4],
    ],
    gates: [{ a: [5, 2], b: [6, 2], gateId: 'vault' }],
    switches: [{ at: [2, 0], gateId: 'vault', band: { wCenter: 0.5, wHalfWidth: 0.09 } }],
    shards: [{ at: [1, 2] }, { at: [4, 4], band: { wCenter: 0.3, wHalfWidth: 0.09 } }],
    walls: [{ a: [3, 2], b: [4, 2], band: BANDS.low }],
  }),
  campaignSpec({
    id: 'c08',
    name: 'Drift',
    hint: 'The span drifts along its own axis. Ride it — it never lets go of either shore.',
    difficulty: 5,
    cols: 9,
    rows: 5,
    start: [0, 2],
    exit: [8, 2],
    path: [
      [0, 2],
      [1, 2],
      [2, 2],
      [4, 2],
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
    ],
    extras: [
      [1, 1],
      [1, 0],
    ],
    bridges: [
      {
        a: [2, 2],
        b: [4, 2],
        band: { wCenter: 0.42, wHalfWidth: 0.09 },
        drift: { amplitude: 0.5, speed: 0.8, offset: 1.3 },
      },
    ],
    shards: [{ at: [1, 0], band: { wCenter: 0.75, wHalfWidth: 0.09 } }, { at: [5, 2] }],
    walls: [{ a: [6, 2], b: [7, 2], band: BANDS.high }],
  }),
  campaignSpec({
    id: 'c09',
    name: 'Twin Spans',
    hint: 'Two bridges, two distant bands. The shard between them sits in the middle.',
    difficulty: 5,
    cols: 9,
    rows: 5,
    start: [0, 2],
    exit: [8, 2],
    path: [
      [0, 2],
      [1, 2],
      [3, 2],
      [4, 2],
      [6, 2],
      [7, 2],
      [8, 2],
    ],
    bridges: [
      { a: [1, 2], b: [3, 2], band: { wCenter: 0.28, wHalfWidth: 0.085 } },
      { a: [4, 2], b: [6, 2], band: { wCenter: 0.72, wHalfWidth: 0.085 } },
    ],
    shards: [{ at: [3, 2], band: { wCenter: 0.5, wHalfWidth: 0.09 } }],
  }),
  campaignSpec({
    id: 'c10',
    name: 'Lattice',
    hint: 'Two gates, two switches, and a shard tucked above the corridor.',
    difficulty: 6,
    cols: 9,
    rows: 7,
    start: [0, 3],
    exit: [8, 3],
    path: [
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
      [4, 3],
      [5, 3],
      [6, 3],
      [7, 3],
      [8, 3],
    ],
    extras: [
      [1, 2],
      [1, 1],
      [1, 0],
      [4, 2],
      [4, 1],
      [4, 0],
      [7, 2],
      [7, 1],
      [7, 0],
    ],
    gates: [
      { a: [4, 3], b: [5, 3], gateId: 'a' },
      { a: [7, 3], b: [8, 3], gateId: 'b' },
    ],
    switches: [
      { at: [1, 0], gateId: 'a', band: { wCenter: 0.2, wHalfWidth: 0.09 } },
      { at: [7, 0], gateId: 'b', band: { wCenter: 0.8, wHalfWidth: 0.09 } },
    ],
    shards: [{ at: [4, 0], band: { wCenter: 0.2, wHalfWidth: 0.09 } }, { at: [1, 2] }],
    walls: [
      { a: [2, 3], b: [3, 3], band: BANDS.mid },
      { a: [6, 3], b: [7, 3], band: BANDS.low },
    ],
  }),
  campaignSpec({
    id: 'c11',
    name: 'Spiral',
    hint: 'A long way round. Five doors, alternating bands, one narrow shard.',
    difficulty: 7,
    cols: 9,
    rows: 7,
    start: [0, 0],
    exit: [8, 5],
    path: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [8, 1],
      [8, 2],
      [8, 3],
      [7, 3],
      [6, 3],
      [5, 3],
      [4, 3],
      [3, 3],
      [2, 3],
      [1, 3],
      [1, 4],
      [1, 5],
      [2, 5],
      [3, 5],
      [4, 5],
      [5, 5],
      [6, 5],
      [7, 5],
      [8, 5],
    ],
    shards: [
      { at: [4, 0] },
      { at: [6, 3] },
      { at: [3, 5], band: { wCenter: 0.65, wHalfWidth: 0.09 } },
    ],
    walls: [
      { a: [2, 0], b: [3, 0], band: BANDS.low },
      { a: [6, 0], b: [7, 0], band: BANDS.high },
      { a: [8, 1], b: [8, 2], band: BANDS.low },
      { a: [3, 3], b: [2, 3], band: BANDS.high },
      { a: [2, 3], b: [1, 3], band: BANDS.low },
    ],
  }),
  campaignSpec({
    id: 'c12',
    name: 'Terminus',
    hint: 'Everything at once: a switch, a drifting span, a gate, and four shards.',
    difficulty: 8,
    cols: 9,
    rows: 5,
    start: [0, 2],
    exit: [8, 2],
    path: [
      [0, 2],
      [1, 2],
      [2, 2],
      [3, 2],
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
    ],
    extras: [
      [1, 1],
      [1, 0],
      [7, 1],
      [7, 0],
      [5, 3],
      [5, 4],
    ],
    bridges: [
      {
        a: [3, 2],
        b: [5, 2],
        band: { wCenter: 0.45, wHalfWidth: 0.085 },
        drift: { amplitude: 0.4, speed: 0.7, offset: 2.1 },
      },
    ],
    gates: [{ a: [6, 2], b: [7, 2], gateId: 'g1' }],
    switches: [{ at: [1, 0], gateId: 'g1', band: { wCenter: 0.3, wHalfWidth: 0.09 } }],
    shards: [
      { at: [2, 2] },
      { at: [7, 1] },
      { at: [5, 4], band: { wCenter: 0.3, wHalfWidth: 0.09 } },
      { at: [0, 2] },
    ],
    walls: [
      { a: [1, 2], b: [2, 2], band: BANDS.low },
      { a: [5, 2], b: [6, 2], band: BANDS.high },
    ],
  }),
];

export const CAMPAIGN_COUNT = CAMPAIGN_SPECS.length;

export const CAMPAIGN_INDEX = CAMPAIGN_SPECS.map((spec, index) => ({
  index,
  id: spec.id,
  name: spec.name,
  hint: spec.hint,
  difficulty: spec.difficulty,
}));

export function getCampaignLevel(index: number): LevelData {
  const clamped = Math.min(CAMPAIGN_SPECS.length - 1, Math.max(0, index));
  const spec = CAMPAIGN_SPECS[clamped];
  return buildLevelFromSpec(spec, {
    mode: 'campaign',
    label: `Level ${String(clamped + 1).padStart(2, '0')}`,
    sublabel: spec.name,
    seed: 0xc0ffee + clamped * 7919,
    hint: spec.hint,
    difficulty: spec.difficulty,
  });
}

export function getAllCampaignLevels(): LevelData[] {
  return CAMPAIGN_SPECS.map((_, index) => getCampaignLevel(index));
}
