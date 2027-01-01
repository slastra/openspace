import { MODULE_CELL } from "./constants.js";
import { type HullCell, type HullPose, eachCell, hullRadius } from "./hull.js";
import { lengthOf, shortestAngleDelta } from "./math.js";

/**
 * Rocks. A rock is a grid of blocks as big as a ship's parts, lined up with
 * the world. Each block holds some share of itself, and read between the
 * blocks those shares are a smooth field: the surface is where it crosses a
 * half. Drawing, collisions and shots all go by that one surface, so what
 * you see is what you hit, however it has been dug.
 *
 * The server and the clients keep the same shares, in steps of 1/ROCK_FULL,
 * so that a ship scraping along a rock moves the same on both.
 */

export const ROCK_CELL = MODULE_CELL;
/** A whole block. */
export const ROCK_FULL = 15;
/** The surface, as a share. */
const SURFACE = 0.5;
/** A block with this much of itself left or less is open: drones fly through. */
export const ROCK_OPEN = 4;
/** Ore shows only in blocks this near to open space: the outermost, corners
 *  included. What lies behind them is found by digging. */
export const ORE_SHOWS_THROUGH = 1;
/** Empty blocks around every rock, so that nothing reads past its edge. */
export const ROCK_MARGIN = 3;

export class RockGrid {
  /** What is left of each block, 0 to ROCK_FULL. */
  readonly fill: Uint8Array;
  /** What is left of the ore in it, 0 to ROCK_FULL: none that is known of is 0. */
  readonly ore: Uint8Array;

  constructor(
    readonly id: string,
    /** The world's block that its first one is. */
    readonly gx: number,
    readonly gy: number,
    readonly w: number,
    readonly h: number,
  ) {
    this.fill = new Uint8Array(w * h);
    this.ore = new Uint8Array(w * h);
  }

  /** Middle of a block, in the world. */
  cellX(i: number): number {
    return (this.gx + (i % this.w)) * ROCK_CELL;
  }
  cellY(i: number): number {
    return (this.gy + Math.floor(i / this.w)) * ROCK_CELL;
  }

  /** The block at a point, or -1 off the grid. */
  cellAt(x: number, y: number): number {
    const cx = Math.round(x / ROCK_CELL) - this.gx;
    const cy = Math.round(y / ROCK_CELL) - this.gy;
    return cx < 0 || cy < 0 || cx >= this.w || cy >= this.h ? -1 : cy * this.w + cx;
  }

  /** Whether a circle could reach any of its blocks. */
  isNear(x: number, y: number, reach: number): boolean {
    const left = this.gx * ROCK_CELL;
    const top = this.gy * ROCK_CELL;
    return (
      x + reach > left && y + reach > top && x - reach < left + (this.w - 1) * ROCK_CELL && y - reach < top + (this.h - 1) * ROCK_CELL
    );
  }

  /** How much rock there is at a point, 0 to 1. */
  at(x: number, y: number): number {
    return sample(this, x, y) ? found.v : 0;
  }

  isSolid(x: number, y: number): boolean {
    return this.at(x, y) > SURFACE;
  }
}

/** What `sample` read: the field, and how it changes per unit. */
const found = { v: 0, dx: 0, dy: 0 };

/** Read the field into `found`. False where there is nothing. */
function sample(rock: RockGrid, x: number, y: number): boolean {
  const u = x / ROCK_CELL - rock.gx;
  const v = y / ROCK_CELL - rock.gy;
  const cx = Math.floor(u);
  const cy = Math.floor(v);
  if (cx < 0 || cy < 0 || cx >= rock.w - 1 || cy >= rock.h - 1) return false;
  const i = cy * rock.w + cx;
  const { fill } = rock;
  const a = fill[i]!;
  const b = fill[i + 1]!;
  const c = fill[i + rock.w]!;
  const d = fill[i + rock.w + 1]!;
  if (a + b + c + d === 0) return false;
  const fx = u - cx;
  const fy = v - cy;
  found.v = ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) / ROCK_FULL;
  found.dx = ((b - a) * (1 - fy) + (d - c) * fy) / (ROCK_FULL * ROCK_CELL);
  found.dy = ((c - a) * (1 - fx) + (d - b) * fx) / (ROCK_FULL * ROCK_CELL);
  return true;
}

/** Where a part is checked against rock: this far from its middle, each way. */
const FEELER = 14;
/** The field is taken to be at least this steep: on the flat top of a wide
 *  crater's rim it says little of how far the surface is. */
const LEAST_SLOPE = 0.012;
/** One push goes no farther than this, and this share of what it seems to
 *  take. All the way at once overshoots, and a ship in a crater then shakes. */
const MOST_PUSH = 16;
const PUSH_SHARE = 0.5;
const PUSH_PASSES = 14;
/** Overlap left alone. */
const PUSH_SKIN = 0.3;
/** Farthest a hull lets its own turning shove it off a rock in one tick. */
const MAX_TURN_SHOVE = 10;

/** Where a hull is deepest in rock, and which way is out. */
export interface RockContact {
  /** Index into the hull's modules, -1 for the core. */
  part: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
  depth: number;
}

function feelers(modules: readonly HullCell[], rotation: number): Float64Array {
  const out = new Float64Array((modules.length + 1) * 2);
  let n = 2;
  eachCell({ x: 0, y: 0, rotation }, modules, (_, x, y) => {
    out[n++] = x;
    out[n++] = y;
  });
  return out;
}

function deepest(x: number, y: number, cells: Float64Array, rocks: readonly RockGrid[], out: RockContact): boolean {
  out.depth = 0;
  for (const rock of rocks) {
    for (let c = 0; c < cells.length; c += 2) {
      const cx = x + cells[c]!;
      const cy = y + cells[c + 1]!;
      for (let side = 0; side < 4; side++) {
        const px = cx + (side === 0 ? FEELER : side === 1 ? -FEELER : 0);
        const py = cy + (side === 2 ? FEELER : side === 3 ? -FEELER : 0);
        if (!sample(rock, px, py) || found.v <= SURFACE) continue;
        const slope = Math.sqrt(found.dx * found.dx + found.dy * found.dy);
        if (slope < 1e-4) continue;
        const depth = Math.min(MOST_PUSH, (found.v - SURFACE) / Math.max(slope, LEAST_SLOPE));
        if (depth <= out.depth) continue;
        out.depth = depth;
        out.part = c / 2 - 1;
        out.x = px;
        out.y = py;
        out.nx = -found.dx / slope;
        out.ny = -found.dy / slope;
      }
    }
  }
  return out.depth > 0;
}

const nearHull = (rocks: Iterable<RockGrid>, x: number, y: number, reach: number): RockGrid[] => {
  const out: RockGrid[] = [];
  for (const r of rocks) if (r.isNear(x, y, reach)) out.push(r);
  return out;
};

/** Where this hull touches rock, if it does. */
export function rockContact(pose: HullPose, modules: readonly HullCell[], rocks: Iterable<RockGrid>): RockContact | null {
  const near = nearHull(rocks, pose.x, pose.y, hullRadius(modules));
  if (near.length === 0) return null;
  const contact: RockContact = { part: -1, x: 0, y: 0, nx: 0, ny: 0, depth: 0 };
  return deepest(pose.x, pose.y, feelers(modules, pose.rotation), near, contact) ? contact : null;
}

/** Ask of any number of places whether a hull turned to `rotation` fits there. */
export function rockFitter(modules: readonly HullCell[], rotation: number, rocks: Iterable<RockGrid>): (x: number, y: number) => boolean {
  const all = [...rocks];
  const reach = hullRadius(modules);
  const cells = feelers(modules, rotation);
  return (x, y) => {
    for (const rock of all) {
      if (!rock.isNear(x, y, reach)) continue;
      for (let c = 0; c < cells.length; c += 2) {
        const cx = x + cells[c]!;
        const cy = y + cells[c + 1]!;
        if (rock.isSolid(cx, cy)) return false;
        if (rock.isSolid(cx + FEELER, cy) || rock.isSolid(cx - FEELER, cy) || rock.isSolid(cx, cy + FEELER) || rock.isSolid(cx, cy - FEELER)) return false;
      }
    }
    return true;
  };
}

/**
 * Clear a hull at (`at.x`, `at.y`) of rocks as it turns from one rotation to
 * another, and return where it ends up. A wide ship swings its wings faster
 * than it flies, so against a rock it turns only as far as doesn't fling it
 * away. Shared, so the server and the predictor agree.
 */
export function clearRocks(
  at: { x: number; y: number },
  from: number,
  to: number,
  modules: readonly HullCell[],
  rocks: Iterable<RockGrid>,
): HullPose {
  const near = nearHull(rocks, at.x, at.y, hullRadius(modules) + MOST_PUSH);
  let best: HullPose = { x: at.x, y: at.y, rotation: to };
  if (near.length === 0) return best;
  const turn = shortestAngleDelta(from, to);
  let least = Infinity;
  const contact: RockContact = { part: -1, x: 0, y: 0, nx: 0, ny: 0, depth: 0 };
  for (const part of turn === 0 ? [1] : [1, 0.5, 0.25, 0]) {
    const rotation = part === 1 ? to : from + turn * part;
    const cells = feelers(modules, rotation);
    let { x, y } = at;
    for (let pass = 0; pass < PUSH_PASSES; pass++) {
      if (!deepest(x, y, cells, near, contact) || contact.depth < PUSH_SKIN) break;
      x += contact.nx * contact.depth * PUSH_SHARE;
      y += contact.ny * contact.depth * PUSH_SHARE;
    }
    const shove = lengthOf(x - at.x, y - at.y);
    if (shove < least - 1) {
      least = shove;
      best = { x, y, rotation };
    }
    if (shove <= MAX_TURN_SHOVE) break;
  }
  return best;
}

/** A drone is held off a little before the surface. No more than this: it has
 *  to fit through every opening a way through the rock can lead through. */
const DRONE_LEVEL = 0.42;

/** Move a drone out of a rock. Null when it is clear of it. */
export function pushOut(rock: RockGrid, x: number, y: number): { x: number; y: number; nx: number; ny: number } | null {
  let hit: { x: number; y: number; nx: number; ny: number } | null = null;
  for (let pass = 0; pass < 3; pass++) {
    if (!sample(rock, x, y) || found.v <= DRONE_LEVEL) break;
    const slope = Math.sqrt(found.dx * found.dx + found.dy * found.dy);
    if (slope < 1e-4) break;
    const depth = Math.min(MOST_PUSH, (found.v - DRONE_LEVEL) / Math.max(slope, LEAST_SLOPE)) * 0.7;
    const nx = -found.dx / slope;
    const ny = -found.dy / slope;
    x += nx * depth;
    y += ny * depth;
    hit = { x, y, nx, ny };
  }
  return hit;
}

const SIGHT_STEP = 10;

/** How far along the way from one point to another rock begins, 0 to 1, or
 *  null when nothing of this one is in the way. */
export function rockBetween(rock: RockGrid, ax: number, ay: number, bx: number, by: number): number | null {
  const dx = bx - ax;
  const dy = by - ay;
  // Only the stretch over its grid.
  let t0 = 0;
  let t1 = 1;
  const clip = (a: number, d: number, lo: number, hi: number) => {
    if (Math.abs(d) < 1e-9) {
      if (a < lo || a > hi) t1 = -1;
      return;
    }
    const p = (lo - a) / d;
    const q = (hi - a) / d;
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
  };
  clip(ax, dx, rock.gx * ROCK_CELL, (rock.gx + rock.w - 1) * ROCK_CELL);
  clip(ay, dy, rock.gy * ROCK_CELL, (rock.gy + rock.h - 1) * ROCK_CELL);
  if (t0 > t1) return null;
  const length = lengthOf(dx, dy);
  const step = length > 0 ? SIGHT_STEP / length : 1;
  for (let t = t0; t < t1; t += step) if (rock.isSolid(ax + dx * t, ay + dy * t)) return t;
  return rock.isSolid(ax + dx * t1, ay + dy * t1) ? t1 : null;
}

/** One block as a byte: what is left of it, and of the ore in it. */
/** How much ore a block began with: a trace, a vein's worth, or a deposit's. */
export type OreGrade = 1 | 2 | 3;
const GRADE_STEPS = 5;

/** What is shown of a block of ore, 1 to 15: five steps of how much is left for
 *  each grade, so that one number tells both. */
export function oreLevel(grade: OreGrade, share: number): number {
  return (grade - 1) * GRADE_STEPS + Math.max(1, Math.ceil(Math.min(1, share) * GRADE_STEPS));
}

/** The grade a level stands for, or 0 for no ore. */
export function oreGrade(level: number): OreGrade | 0 {
  return level === 0 ? 0 : level <= GRADE_STEPS ? 1 : level <= GRADE_STEPS * 2 ? 2 : 3;
}

/** The share that is left, 0 to 1. */
export function oreShare(level: number): number {
  return level === 0 ? 0 : (((level - 1) % GRADE_STEPS) + 1) / GRADE_STEPS;
}

export function packBlock(fill: number, ore: number): number {
  return (fill << 4) | ore;
}

/** All blocks, as runs of the same one. Rocks are mostly solid stone. */
export function packRock(blocks: (i: number) => number, count: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < count; ) {
    const value = blocks(i);
    let run = 1;
    while (run < 255 && i + run < count && blocks(i + run) === value) run++;
    out.push(run, value);
    i += run;
  }
  return Uint8Array.from(out);
}

/** Fill in a rock from what `packRock` made. False if it doesn't fit. */
export function unpackRock(rock: RockGrid, data: Uint8Array): boolean {
  let at = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    const end = at + data[i]!;
    if (end > rock.fill.length) return false;
    rock.fill.fill(data[i + 1]! >> 4, at, end);
    rock.ore.fill(data[i + 1]! & 15, at, end);
    at = end;
  }
  return at === rock.fill.length;
}

/** Blocks that changed: three bytes each. */
export function packBlocks(cells: Iterable<number>, blocks: (i: number) => number): Uint8Array {
  const out: number[] = [];
  for (const i of cells) out.push(i >> 8, i & 255, blocks(i));
  return Uint8Array.from(out);
}

export function unpackBlocks(rock: RockGrid, data: Uint8Array, each?: (i: number, fillWas: number, oreWas: number) => void) {
  for (let n = 0; n + 2 < data.length; n += 3) {
    const i = (data[n]! << 8) | data[n + 1]!;
    if (i >= rock.fill.length) continue;
    const was = rock.fill[i]!;
    const oreWas = rock.ore[i]!;
    rock.fill[i] = data[n + 2]! >> 4;
    rock.ore[i] = data[n + 2]! & 15;
    each?.(i, was, oreWas);
  }
}

/** A rock that comes into a pilot's sight, and what is known of it. */
export interface RockMessage {
  id: string;
  gx: number;
  gy: number;
  w: number;
  h: number;
  blocks: Uint8Array;
}

/** Blocks of one in sight that changed. */
export interface RockBlocksMessage {
  id: string;
  blocks: Uint8Array;
}

/** One that is out of sight again. */
export interface RockGoneMessage {
  id: string;
  /** It was used up, rather than left behind. */
  mined: boolean;
}

/** Where the giant rocks are. */
export interface GiantsMessage {
  giants: { id: string; x: number; y: number; radius: number }[];
}

export const ROCK_MESSAGES = { rock: "rock", blocks: "rock-blocks", gone: "rock-gone", giants: "giants" } as const;

/** What a miner or an order is after: one block of a rock. */
export function rockSpotId(rockId: string, cell: number): string {
  return `${rockId}:${cell}`;
}

export function parseRockSpot(id: string): { rockId: string; cell: number } | null {
  const at = id.indexOf(":");
  if (at <= 0) return null;
  const cell = Number(id.slice(at + 1));
  return Number.isInteger(cell) && cell >= 0 ? { rockId: id.slice(0, at), cell } : null;
}
