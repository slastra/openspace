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
  /** Which ore that is, as `oreIndex` numbers them. Only told where it shows. */
  readonly kind: Uint8Array;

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
    this.kind = new Uint8Array(w * h);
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

/** Where a part is checked against rock: this far from its middle. */
const FEELER = 14;
/** The field is taken to be at least this steep: on the flat top of a wide
 *  crater's rim it says little of how far the surface is. */
const LEAST_SLOPE = 0.012;
/** One push goes no farther than this, and this share of what it seems to
 *  take. All the way at once overshoots, and a ship in a crater then shakes. */
const MOST_PUSH = 16;
const PUSH_SHARE = 0.5;
const PUSH_PASSES = 14;
/** Overlap left alone, and how near to that is near enough. Only what is
 *  more than it is pushed out, so that a hair's difference in where a hull is
 *  never decides whether it moves. */
const PUSH_SKIN = 0.3;
const SETTLED = 0.02;
/** Farthest a hull lets its own turning shove it off a rock in one tick: next
 *  to nothing. It turns as far as there is room, and no farther until it has
 *  flown clear. Shoved, it would point another way from where it then is,
 *  turn back, and tremble. */
const MAX_TURN_SHOVE = 0.2;
const TURN_PARTS = [1, 0.5, 0.25, 0.125, 0.0625, 0] as const;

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

/** Where a hull is checked against rock: points around its outline, as x and
 *  y in turn on its own grid, and the part each belongs to (-1 for the core). */
interface Outline {
  at: Float64Array;
  part: Int16Array;
}

const DIAGONAL = Math.SQRT1_2;

/**
 * Eight points around each part, less those that face another part. Four to
 * a part left gaps that a spur of rock could slip into unseen, until the hull
 * shifted and one of them was deep inside it: then it was thrown out.
 */
function outlineOf(modules: readonly HullCell[]): Outline {
  const taken = new Set<number>([0]);
  const key = (gx: number, gy: number) => (gx + 512) * 1024 + gy + 512;
  for (const m of modules) taken.add(key(m.gx, m.gy));
  const at: number[] = [];
  const part: number[] = [];
  const around = (gx: number, gy: number, index: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const beside = taken.has(key(gx + dx, gy + dy));
        if (dx === 0 || dy === 0 ? beside : beside && taken.has(key(gx + dx, gy)) && taken.has(key(gx, gy + dy))) continue;
        const far = dx !== 0 && dy !== 0 ? FEELER * DIAGONAL : FEELER;
        at.push(gx * MODULE_CELL + dx * far, gy * MODULE_CELL + dy * far);
        part.push(index);
      }
    }
  };
  around(0, 0, -1);
  modules.forEach((m, i) => around(m.gx, m.gy, i));
  return { at: Float64Array.from(at), part: Int16Array.from(part) };
}

/** Those points for a hull turned to `rotation`, from its middle. */
function feelers(outline: Outline, rotation: number): Float64Array {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const { at } = outline;
  const out = new Float64Array(at.length);
  for (let i = 0; i < at.length; i += 2) {
    out[i] = at[i]! * c - at[i + 1]! * s;
    out[i + 1] = at[i]! * s + at[i + 1]! * c;
  }
  return out;
}

/** Samples this far apart look for the surface. */
const PROBE = 3;

/** How far it is from a point inside a rock out to its surface, going the way
 *  (`nx`, `ny`). Measured, not worked out from how steep the rock is there:
 *  deep in, it is nearly flat, and says the surface is much farther than it
 *  is. A hull put out by that much is thrown clear, flies back in, and shakes. */
function wayOut(rock: RockGrid, x: number, y: number, nx: number, ny: number, here: number): number {
  let last = here;
  for (let t = PROBE; t <= MOST_PUSH; t += PROBE) {
    const v = rock.at(x + nx * t, y + ny * t);
    if (v <= SURFACE) return t - PROBE + (PROBE * (last - SURFACE)) / Math.max(1e-6, last - v);
    last = v;
  }
  return MOST_PUSH;
}

function deepest(x: number, y: number, points: Float64Array, parts: Int16Array, rocks: readonly RockGrid[], out: RockContact): boolean {
  out.depth = 0;
  for (const rock of rocks) {
    for (let c = 0; c < points.length; c += 2) {
      const px = x + points[c]!;
      const py = y + points[c + 1]!;
      if (!sample(rock, px, py) || found.v <= SURFACE) continue;
      const slope = Math.sqrt(found.dx * found.dx + found.dy * found.dy);
      if (slope < 1e-4) continue;
      const nx = -found.dx / slope;
      const ny = -found.dy / slope;
      const depth = wayOut(rock, px, py, nx, ny, found.v);
      if (depth <= out.depth) continue;
      out.depth = depth;
      out.part = parts[c / 2]!;
      out.x = px;
      out.y = py;
      out.nx = nx;
      out.ny = ny;
    }
  }
  return out.depth > 0;
}

/** A feeler this near to the surface may reach it in one step: as far as a
 *  ship flies in a tick, and a little. */
const TOUCH = 13;
/** A hull flying at a rock comes to rest this far off it, so that a small
 *  turn there touches nothing. Touching, it would be put out, which changes
 *  where its bow points, which turns it back: a tremble. */
const REST = 0.6;
/** Two ways out closer together than this count as one. */
const SAME_WAY = 0.995;
/** No more surfaces than this are weighed against a step: the nearest. */
const MOST_WAYS = 14;
/** How much of the push into a surface is lost from the slide along it. */
const GRIP = 0.15;
/** A step longer than this was no flying: a jump, or a shove. */
const LONGEST_STEP = 40;

/** The ways out of the rock that a hull lies against: x, y, and how far it
 *  still is to the surface, in turn. */
function touching(x: number, y: number, points: Float64Array, rocks: readonly RockGrid[]): number[] {
  const out: number[] = [];
  for (const rock of rocks) {
    for (let c = 0; c < points.length; c += 2) {
      if (!sample(rock, x + points[c]!, y + points[c + 1]!)) continue;
      const slope = Math.sqrt(found.dx * found.dx + found.dy * found.dy);
      if (slope < 1e-4) continue;
      const gap = Math.max(0, (SURFACE - found.v) / Math.max(slope, LEAST_SLOPE) - REST);
      if (gap > TOUCH) continue;
      const nx = -found.dx / slope;
      const ny = -found.dy / slope;
      let known = false;
      for (let i = 0; i < out.length && !known; i += 3) {
        known = out[i]! * nx + out[i + 1]! * ny > SAME_WAY;
        if (known) out[i + 2] = Math.min(out[i + 2]!, gap);
      }
      if (!known) out.push(nx, ny, gap);
    }
  }
  if (out.length <= MOST_WAYS * 3) return out;
  const order = Array.from({ length: out.length / 3 }, (_, i) => i * 3).sort((a, b) => out[a + 2]! - out[b + 2]!);
  return order.slice(0, MOST_WAYS).flatMap((i) => [out[i]!, out[i + 1]!, out[i + 2]!]);
}

/**
 * What is left of a step for a hull that lies against rock: the part of it
 * that doesn't go in. Along one surface it slides, and in a corner it stays.
 * Without this a ship held against a rock steps in and is put back out every
 * tick, by another way each time, and shakes.
 */
function slide(ways: number[], sx: number, sy: number): { x: number; y: number } {
  // How far past the surface a step would go, that way.
  const past = (i: number, x: number, y: number) => -(x * ways[i]! + y * ways[i + 1]!) - ways[i + 2]!;
  const fits = (x: number, y: number) => {
    for (let i = 0; i < ways.length; i += 3) if (past(i, x, y) > 1e-6) return false;
    return true;
  };
  if (fits(sx, sy)) return { x: sx, y: sy };
  // The nearest step to it that goes into none of them. Staying put always
  // does; better is to stop at one surface, or in the corner between two.
  let x = 0;
  let y = 0;
  let off = sx * sx + sy * sy;
  const offer = (px: number, py: number) => {
    const d = (px - sx) ** 2 + (py - sy) ** 2;
    if (d >= off || !fits(px, py)) return;
    off = d;
    x = px;
    y = py;
  };
  for (let i = 0; i < ways.length; i += 3) {
    const into = past(i, sx, sy);
    if (into > 0) offer(sx + into * ways[i]!, sy + into * ways[i + 1]!);
  }
  for (let i = 0; i < ways.length; i += 3) {
    for (let j = i + 3; j < ways.length; j += 3) {
      const det = ways[i]! * ways[j + 1]! - ways[i + 1]! * ways[j]!;
      if (Math.abs(det) < 1e-6) continue;
      offer((-ways[i + 2]! * ways[j + 1]! + ways[j + 2]! * ways[i + 1]!) / det, (-ways[i]! * ways[j + 2]! + ways[j]! * ways[i + 2]!) / det);
    }
  }
  // Rock grips: the harder the hull is pressed on, the less it slides, and
  // head on not at all. Otherwise it rocks in every dimple of the surface.
  const lx = x - sx;
  const ly = y - sy;
  const lost = Math.sqrt(off);
  const toward = (x * lx + y * ly) / lost;
  const ax = (lx / lost) * toward;
  const ay = (ly / lost) * toward;
  const along = lengthOf(x - ax, y - ay);
  const kept = along < 1e-9 ? 0 : Math.max(0, 1 - (GRIP * lost) / along);
  return { x: ax + (x - ax) * kept, y: ay + (y - ay) * kept };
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
  const outline = outlineOf(modules);
  return deepest(pose.x, pose.y, feelers(outline, pose.rotation), outline.part, near, contact) ? contact : null;
}

/** How near the surface a hull is scraping along it. */
const GRAZE = 1.6;

/**
 * Where this hull runs along rock: the place on the surface nearest its
 * outline, and the way out of the rock there. Null when it is clear of it.
 * Only for show: a ship at rest against a rock is this near too.
 */
export function rockGraze(pose: HullPose, modules: readonly HullCell[], rocks: Iterable<RockGrid>): { x: number; y: number; nx: number; ny: number } | null {
  const near = nearHull(rocks, pose.x, pose.y, hullRadius(modules));
  if (near.length === 0) return null;
  const points = feelers(outlineOf(modules), pose.rotation);
  let least = GRAZE;
  let at: { x: number; y: number; nx: number; ny: number } | null = null;
  for (const rock of near) {
    for (let c = 0; c < points.length; c += 2) {
      const x = pose.x + points[c]!;
      const y = pose.y + points[c + 1]!;
      if (!sample(rock, x, y)) continue;
      const slope = Math.sqrt(found.dx * found.dx + found.dy * found.dy);
      if (slope < 1e-4) continue;
      const off = (SURFACE - found.v) / Math.max(slope, LEAST_SLOPE);
      if (off - REST >= least) continue;
      least = off - REST;
      const nx = -found.dx / slope;
      const ny = -found.dy / slope;
      at = { x: x - nx * off, y: y - ny * off, nx, ny };
    }
  }
  return at;
}

/** Ask of any number of places whether a hull turned to `rotation` fits there. */
export function rockFitter(modules: readonly HullCell[], rotation: number, rocks: Iterable<RockGrid>): (x: number, y: number) => boolean {
  const all = [...rocks];
  const reach = hullRadius(modules);
  const cells = new Float64Array((modules.length + 1) * 2);
  let n = 2;
  eachCell({ x: 0, y: 0, rotation }, modules, (_, cx, cy) => {
    cells[n++] = cx;
    cells[n++] = cy;
  });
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
 * Clear a hull of rocks as it moves from `was` to `to` and turns from one
 * rotation to another, and return where it ends up. Against a rock it takes
 * only the part of its step that doesn't go in (`slide`). A wide ship swings
 * its wings faster than it flies, so it turns only as far as doesn't fling it
 * away. Shared, so the server and the predictor agree.
 */
export function clearRocks(
  was: { x: number; y: number },
  toward: { x: number; y: number },
  from: number,
  to: number,
  modules: readonly HullCell[],
  rocks: Iterable<RockGrid>,
): HullPose {
  const near = nearHull(rocks, toward.x, toward.y, hullRadius(modules) + MOST_PUSH);
  let best: HullPose = { x: toward.x, y: toward.y, rotation: to };
  if (near.length === 0) return best;
  const outline = outlineOf(modules);
  let at = toward;
  const sx = toward.x - was.x;
  const sy = toward.y - was.y;
  if ((sx !== 0 || sy !== 0) && lengthOf(sx, sy) < LONGEST_STEP) {
    const ways = touching(was.x, was.y, feelers(outline, from), near);
    if (ways.length > 0) {
      const step = slide(ways, sx, sy);
      at = { x: was.x + step.x, y: was.y + step.y };
      best = { x: at.x, y: at.y, rotation: to };
    }
  }
  const turn = shortestAngleDelta(from, to);
  let least = Infinity;
  const contact: RockContact = { part: -1, x: 0, y: 0, nx: 0, ny: 0, depth: 0 };
  for (const part of turn === 0 ? [1] : TURN_PARTS) {
    const rotation = part === 1 ? to : from + turn * part;
    const points = feelers(outline, rotation);
    let { x, y } = at;
    for (let pass = 0; pass < PUSH_PASSES; pass++) {
      if (!deepest(x, y, points, outline.part, near, contact) || contact.depth < PUSH_SKIN + SETTLED) break;
      x += contact.nx * (contact.depth - PUSH_SKIN) * PUSH_SHARE;
      y += contact.ny * (contact.depth - PUSH_SKIN) * PUSH_SHARE;
    }
    const shove = lengthOf(x - at.x, y - at.y);
    if (shove < least - MAX_TURN_SHOVE) {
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

/** One block as two bytes: what is left of it and of the ore in it, and which
 *  ore that is. */
export function packBlock(fill: number, ore: number, kind = 0): number {
  return (kind << 8) | (fill << 4) | ore;
}

function unpackBlock(rock: RockGrid, i: number, low: number, kind: number) {
  rock.fill[i] = low >> 4;
  rock.ore[i] = low & 15;
  rock.kind[i] = kind;
}

/** All blocks, as runs of the same one. Rocks are mostly solid stone. */
export function packRock(blocks: (i: number) => number, count: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < count; ) {
    const value = blocks(i);
    let run = 1;
    while (run < 255 && i + run < count && blocks(i + run) === value) run++;
    out.push(run, value & 255, value >> 8);
    i += run;
  }
  return Uint8Array.from(out);
}

/** Fill in a rock from what `packRock` made. False if it doesn't fit. */
export function unpackRock(rock: RockGrid, data: Uint8Array): boolean {
  let at = 0;
  for (let n = 0; n + 2 < data.length; n += 3) {
    const end = at + data[n]!;
    if (end > rock.fill.length) return false;
    for (let i = at; i < end; i++) unpackBlock(rock, i, data[n + 1]!, data[n + 2]!);
    at = end;
  }
  return at === rock.fill.length;
}

/** Blocks that changed: four bytes each. */
export function packBlocks(cells: Iterable<number>, blocks: (i: number) => number): Uint8Array {
  const out: number[] = [];
  for (const i of cells) {
    const value = blocks(i);
    out.push(i >> 8, i & 255, value & 255, value >> 8);
  }
  return Uint8Array.from(out);
}

export function unpackBlocks(rock: RockGrid, data: Uint8Array, each?: (i: number, fillWas: number, oreWas: number, kindWas: number) => void) {
  for (let n = 0; n + 3 < data.length; n += 4) {
    const i = (data[n]! << 8) | data[n + 1]!;
    if (i >= rock.fill.length) continue;
    const was = rock.fill[i]!;
    const oreWas = rock.ore[i]!;
    const kindWas = rock.kind[i]!;
    unpackBlock(rock, i, data[n + 2]!, data[n + 3]!);
    each?.(i, was, oreWas, kindWas);
  }
}

/** A rock that comes into a pilot's sight, and what is known of it. */
export interface RockMessage {
  id: string;
  gx: number;
  gy: number;
  w: number;
  h: number;
  /** The ore it has besides gold, as `oreIndex` numbers them: 0 for none. */
  ore: number;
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
  giants: { id: string; x: number; y: number; radius: number; ore: number }[];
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
