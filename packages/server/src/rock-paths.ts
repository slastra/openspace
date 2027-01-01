import { ROCK_OPEN } from "@openspace/shared";
import type { Rock } from "./rocks.js";

/**
 * Ways through a rock: for every block, how far it is to somewhere. Stone can
 * count as slow ground, and then the shortest way may well go straight through
 * it: that is how miners both find a tunnel and make one.
 *
 * A way is worked out for a whole rock at once and shared by every drone with
 * the same errand, and only a few are worked out per tick.
 */

/** Blocks of open space that digging through one of stone is worth. */
export const STONE_COST = 7;
/** Worked out again no more often than this, */
const REFRESH_TICKS = 9;
/** and forgotten when nobody asked for this long. */
const FORGET_TICKS = 90;
/** At most this many blocks are gone through in a tick, all rocks together. */
const BLOCKS_PER_TICK = 4500;

/** The ways out are worked out for this many sides of a rock. */
const SIDES = 16;

const NOWHERE = 1e9;

export interface Ways {
  /** Per block; NOWHERE or more where there is no way. */
  far: Float32Array;
  ways: number;
  goals: string;
  madeAt: number;
  askedAt: number;
}

export function leadsNowhere(far: number): boolean {
  return far >= NOWHERE;
}

/** A heap kept in two arrays, for speed: nothing is allocated per step. */
let keys = new Float32Array(1024);
let items = new Int32Array(1024);

function findWays(rock: Rock, goals: readonly number[], stone: number): Float32Array {
  const { fill, w, h } = rock.grid;
  const far = new Float32Array(fill.length).fill(NOWHERE);
  if (keys.length < fill.length * 8) {
    keys = new Float32Array(fill.length * 8);
    items = new Int32Array(fill.length * 8);
  }
  let n = 0;
  const push = (d: number, i: number) => {
    let c = n++;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (keys[p]! <= d) break;
      keys[c] = keys[p]!;
      items[c] = items[p]!;
      c = p;
    }
    keys[c] = d;
    items[c] = i;
  };
  for (const g of goals) {
    far[g] = 0;
    push(0, g);
  }
  while (n > 0) {
    const d = keys[0]!;
    const i = items[0]!;
    n--;
    const ld = keys[n]!;
    const li = items[n]!;
    let p = 0;
    for (;;) {
      let c = p * 2 + 1;
      if (c >= n) break;
      if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
      if (ld <= keys[c]!) break;
      keys[p] = keys[c]!;
      items[p] = items[c]!;
      p = c;
    }
    keys[p] = ld;
    items[p] = li;
    if (d > far[i]!) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
        const j = i + dy * w + dx;
        const solid = fill[j]! > ROCK_OPEN;
        if (solid && stone === 0) continue;
        // No cutting corners: a drone would catch on them.
        if (dx !== 0 && dy !== 0 && (solid || fill[i + dx]! > ROCK_OPEN || fill[i + dy * w]! > ROCK_OPEN)) continue;
        let cost = dx !== 0 && dy !== 0 ? 1.414 : 1;
        if (solid) cost *= stone * (0.4 + fill[j]! / 15);
        // Down the middle of a tunnel rather than along its wall.
        else if ((fill[j + 1] ?? 0) > ROCK_OPEN || (fill[j - 1] ?? 0) > ROCK_OPEN || (fill[j + w] ?? 0) > ROCK_OPEN || (fill[j - w] ?? 0) > ROCK_OPEN) cost += 0.4;
        // As it will be stored: compared unrounded, the same way could look
        // shorter than itself, over and over.
        const there = Math.fround(d + cost);
        if (there >= far[j]!) continue;
        far[j] = there;
        push(there, j);
      }
    }
  }
  return far;
}

export class RockPaths {
  private readonly known = new Map<Rock, Map<string, Ways>>();
  private spent = 0;
  private tick = 0;

  start(tick: number) {
    this.tick = tick;
    this.spent = 0;
    if (tick % FORGET_TICKS !== 0) return;
    for (const [rock, all] of this.known) {
      for (const [key, w] of all) if (tick - w.askedAt > FORGET_TICKS) all.delete(key);
      if (all.size === 0) this.known.delete(rock);
    }
  }

  /** The ways to `goals` for errand `key`: perhaps slightly old, or null when
   *  it is not their turn yet. */
  to(rock: Rock, key: string, goals: readonly number[], stone = 0): Float32Array | null {
    let all = this.known.get(rock);
    if (!all) this.known.set(rock, (all = new Map()));
    const kept = all.get(key);
    const wanted = goals.length === 1 ? String(goals[0]) : `${goals.length} ${goals[0]} ${goals[goals.length - 1]}`;
    if (kept) {
      kept.askedAt = this.tick;
      if ((kept.ways === rock.ways && kept.goals === wanted) || this.tick - kept.madeAt < REFRESH_TICKS) return kept.far;
    }
    if (goals.length === 0) return null;
    const size = rock.grid.fill.length;
    if (this.spent > 0 && this.spent + size > BLOCKS_PER_TICK) return kept?.far ?? null;
    this.spent += size;
    const far = findWays(rock, goals, stone);
    all.set(key, { far, ways: rock.ways, goals: wanted, madeAt: this.tick, askedAt: this.tick });
    return far;
  }

  /** The ways out of a rock on the side of (x, y), and around it to there. */
  outToward(rock: Rock, x: number, y: number): Float32Array | null {
    const side = Math.round((Math.atan2(y - rock.y, x - rock.x) / (2 * Math.PI)) * SIDES + SIDES) % SIDES;
    const angle = (side / SIDES) * 2 * Math.PI;
    const { w, h } = rock.grid;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const far = 1 / Math.max(Math.abs(cos), Math.abs(sin));
    const cx = Math.round(((1 + cos * far) / 2) * (w - 1));
    const cy = Math.round(((1 + sin * far) / 2) * (h - 1));
    return this.to(rock, `out ${side}`, [cy * w + cx]);
  }
}

/** The open block to go to next from `i`, or -1 when there is none nearer. */
export function nextBlock(rock: Rock, far: Float32Array, i: number): number {
  const { fill, w, h } = rock.grid;
  const x = i % w;
  const y = (i - x) / w;
  let best = -1;
  let least = far[i]!;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx === 0 && dy === 0) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
      const j = i + dy * w + dx;
      if (far[j]! >= least || fill[j]! > ROCK_OPEN) continue;
      if (dx !== 0 && dy !== 0 && (fill[i + dx]! > ROCK_OPEN || fill[i + dy * w]! > ROCK_OPEN)) continue;
      least = far[j]!;
      best = j;
    }
  }
  return best;
}

/** The block a drone is at: pressed against a wall it may be counted as in
 *  the stone, and then it is the nearest open one. */
export function standingAt(rock: Rock, x: number, y: number): number {
  const { grid } = rock;
  const i = grid.cellAt(x, y);
  if (i < 0 || grid.fill[i]! <= ROCK_OPEN) return i;
  let best = i;
  let least = Infinity;
  const cx = i % grid.w;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const j = i + dy * grid.w + dx;
      if (cx + dx < 0 || cx + dx >= grid.w || j < 0 || j >= grid.fill.length || grid.fill[j]! > ROCK_OPEN) continue;
      const d = (grid.cellX(j) - x) ** 2 + (grid.cellY(j) - y) ** 2;
      if (d >= least) continue;
      least = d;
      best = j;
    }
  }
  return best;
}
