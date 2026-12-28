import { type CorePart, coreBonus, subCoreReach } from "./cores.js";
import {
  BULK_FREE,
  BULK_WEIGHT,
  CONTACT_STEPS_MAX,
  CONTACT_STEPS_MIN,
  CONTACT_STEP_REACH,
  CORE_REACH,
  ENGINE_CARRIES,
  ENGINE_HURT_THRUST,
  LIGHTEST_WEIGHT,
  LIGHT_MASS,
  LIMP_WEIGHT,
  MAX_ENGINE_WEIGHT,
  MODULE_CELL,
  MODULE_RADIUS,
  OVERLOAD_WEIGHT,
  PLAYER_CONTACT_RADIUS,
} from "./constants.js";
import { clamp, clamp01, lengthOf, lerp, shortestAngleDelta } from "./math.js";
import { MODULE_KIND_META, type LeveledPart, modulePower } from "./modules.js";

/**
 * Hull geometry. A ship is a core at cell (0, 0) with modules on the square
 * cells around it, all turning together with the ship. The server (physics,
 * combat, build checks) and the client (prediction, placement ghost) both
 * work from these functions, so the two can't disagree about a hull's shape.
 */

/** A cell on the ship's own grid; +gx is toward the bow. */
export interface HullCell {
  gx: number;
  gy: number;
}

/** Where a ship is and which way its hull points. */
export interface HullPose {
  x: number;
  y: number;
  rotation: number;
}

/** World position of the center of a cell. */
export function cellToWorld(pose: HullPose, gx: number, gy: number): { x: number; y: number } {
  const c = Math.cos(pose.rotation) * MODULE_CELL;
  const s = Math.sin(pose.rotation) * MODULE_CELL;
  return { x: pose.x + gx * c - gy * s, y: pose.y + gx * s + gy * c };
}

/** `cellToWorld` for a whole hull at once. */
export function eachCell<T extends HullCell>(pose: HullPose, cells: Iterable<T>, each: (cell: T, x: number, y: number) => void) {
  const c = Math.cos(pose.rotation) * MODULE_CELL;
  const s = Math.sin(pose.rotation) * MODULE_CELL;
  for (const cell of cells) each(cell, pose.x + cell.gx * c - cell.gy * s, pose.y + cell.gx * s + cell.gy * c);
}

/** The cell containing a world point (it may lie outside the buildable area). */
export function worldToCell(pose: HullPose, x: number, y: number): HullCell {
  const dx = x - pose.x;
  const dy = y - pose.y;
  const c = Math.cos(pose.rotation) / MODULE_CELL;
  const s = Math.sin(pose.rotation) / MODULE_CELL;
  // `+ 0` turns -0 into 0, so cells compare and print cleanly.
  return { gx: Math.round(dx * c + dy * s) + 0, gy: Math.round(dy * c - dx * s) + 0 };
}

const NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const keyOf = (gx: number, gy: number) => `${gx},${gy}`;

/** A module as far as the hull's rules care. */
export interface HullPart extends HullCell {
  kind: string;
  /** A sub core reaches farther with each. */
  level?: number;
  /** Which way a cannon points (gunHeading). */
  facing?: number;
}

/** A core that holds modules around it, out to `reach` cells. */
export interface HullCore extends HullCell {
  reach: number;
}

/** The ship's core, and every sub core that is itself within reach of a core
 *  on this list. */
export function liveCores(modules: Iterable<HullPart>): HullCore[] {
  const cores: HullCore[] = [{ gx: 0, gy: 0, reach: CORE_REACH }];
  let waiting = [...modules].filter((m) => m.kind === "subcore");
  for (let i = 0; i < cores.length && waiting.length > 0; i++) {
    const core = cores[i]!;
    waiting = waiting.filter((m) => {
      if (!reaches(core, m.gx, m.gy)) return true;
      cores.push({ gx: m.gx, gy: m.gy, reach: subCoreReach(m.level) });
      return false;
    });
  }
  return cores;
}

function reaches(core: HullCore, gx: number, gy: number): boolean {
  return lengthOf(core.gx - gx, core.gy - gy) <= core.reach;
}

export function inReach(cores: readonly HullCore[], gx: number, gy: number): boolean {
  return cores.some((core) => reaches(core, gx, gy));
}

/** Why a cell can't take a new module. */
export type CellProblem = "range" | "occupied" | "detached";

/** What stops a module going at (gx, gy) on this hull, or null if it fits.
 *  Also rejects anything that isn't a pair of integers. */
export function cellProblem(modules: readonly HullPart[], gx: number, gy: number): CellProblem | null {
  if (!Number.isInteger(gx) || !Number.isInteger(gy)) return "range";
  if (gx === 0 && gy === 0) return "occupied";
  let touching = Math.abs(gx) + Math.abs(gy) === 1; // next to the core
  for (const m of modules) {
    const d = Math.abs(m.gx - gx) + Math.abs(m.gy - gy);
    if (d === 0) return "occupied";
    if (d === 1) touching = true;
  }
  if (!inReach(liveCores(modules), gx, gy)) return "range";
  return touching ? null : "detached";
}

/** The hull piece that a module of this kind would take the place of at
 *  (gx, gy), if there is one. Anything else has to be recycled first. */
export function hullUnder<T extends HullPart>(modules: readonly T[], kind: string, gx: number, gy: number): T | undefined {
  if (kind === "hull") return undefined;
  return modules.find((m) => m.kind === "hull" && m.gx === gx && m.gy === gy);
}

/** The ship once these are built on it, in place of what was in their cells. */
export function withBuilt<T extends HullPart, U extends HullPart>(modules: readonly T[], added: readonly U[]): (T | U)[] {
  const taken = new Set(added.map((m) => keyOf(m.gx, m.gy)));
  return [...modules.filter((m) => !taken.has(keyOf(m.gx, m.gy))), ...added];
}

/** Every cell a new module could go on. */
export function openCells(modules: readonly HullPart[]): HullCell[] {
  const cores = liveCores(modules);
  const seen = new Set([keyOf(0, 0), ...modules.map((m) => keyOf(m.gx, m.gy))]);
  const out: HullCell[] = [];
  for (const m of [{ gx: 0, gy: 0 }, ...modules]) {
    for (const [dx, dy] of NEIGHBORS) {
      const gx = m.gx + dx;
      const gy = m.gy + dy;
      const key = keyOf(gx, gy);
      if (seen.has(key)) continue;
      seen.add(key);
      if (inReach(cores, gx, gy)) out.push({ gx, gy });
    }
  }
  return out;
}

/** The modules that can't stay on: those with no edge-to-edge path back to
 *  the core, and those no live core reaches. One can lead to the other, so
 *  this goes round until nothing more comes off. */
export function looseModules<T extends HullPart>(modules: readonly T[]): T[] {
  let kept: T[] = [...modules];
  for (;;) {
    const cores = liveCores(kept);
    const joined = joinedToCore(kept.filter((m) => inReach(cores, m.gx, m.gy)));
    if (joined.length === kept.length) break;
    kept = joined;
  }
  const stays = new Set(kept);
  return modules.filter((m) => !stays.has(m));
}

/** The modules with no path back to the core, whatever a core's reach. */
export function severedModules<T extends HullPart>(modules: readonly T[]): T[] {
  const stays = new Set(joinedToCore(modules));
  return modules.filter((m) => !stays.has(m));
}

function joinedToCore<T extends HullCell>(modules: readonly T[]): T[] {
  const left = new Map<string, T>();
  for (const m of modules) left.set(keyOf(m.gx, m.gy), m);
  const joined: T[] = [];
  const frontier: HullCell[] = [{ gx: 0, gy: 0 }];
  for (let cell = frontier.pop(); cell; cell = frontier.pop()) {
    for (const [dx, dy] of NEIGHBORS) {
      const key = keyOf(cell.gx + dx, cell.gy + dy);
      const next = left.get(key);
      if (!next) continue;
      left.delete(key);
      joined.push(next);
      frontier.push(next);
    }
  }
  return joined;
}

/** Distance from the core's center to the hull's farthest edge. */
export function hullRadius(modules: Iterable<HullCell>): number {
  let far = 0;
  for (const m of modules) far = Math.max(far, m.gx * m.gx + m.gy * m.gy);
  return far === 0 ? PLAYER_CONTACT_RADIUS : Math.sqrt(far) * MODULE_CELL + MODULE_RADIUS;
}

/** A module as far as moving the ship goes. One without HP is whole. */
export interface MassPart extends CorePart, LeveledPart {
  kind: string;
  hp?: number;
  maxHp?: number;
  /** 0 or missing once it is built. */
  completesAt?: number;
}

/** What this module pushes: 1 for a sound engine, more for an upgraded one, less for a hurt one, and
 *  nothing for one still being built or anything else. */
export function engineThrust(m: MassPart): number {
  if (m.kind !== "engine" || (m.completesAt ?? 0) > 0) return 0;
  const health = m.maxHp ? clamp01((m.hp ?? m.maxHp) / m.maxHp) : 1;
  return health > 0 ? lerp(ENGINE_HURT_THRUST, 1, health) * modulePower(m) : 0;
}

/**
 * How heavy the ship is to its engines, which is what slows its flight, its
 * turning (movement.ts) and its jump drive: the weight each engine carries
 * past ENGINE_CARRIES, and on top of that the mass of a big ship, which no
 * number of engines makes up for. A light ship comes out below zero, which is
 * faster than normal. A Rift core takes a share of the weight off.
 */
export function hullWeight(modules: readonly MassPart[]): number {
  let mass = 0;
  let thrust = 0;
  for (const m of modules) {
    mass += MODULE_KIND_META[m.kind]?.weight ?? 0;
    thrust += engineThrust(m);
  }
  if (thrust === 0) return LIMP_WEIGHT;
  mass *= 1 - coreBonus(modules, "rift");
  const overload = Math.max(0, mass / thrust - ENGINE_CARRIES) * OVERLOAD_WEIGHT;
  const bulk = Math.max(0, mass - BULK_FREE) * BULK_WEIGHT;
  const light = clamp01(1 - mass / LIGHT_MASS) * LIGHTEST_WEIGHT;
  return Math.min(overload + bulk + light, MAX_ENGINE_WEIGHT);
}

/** Whether any part of the hull comes within `reach` of a point. */
export function hullReaches(
  pose: HullPose,
  modules: Iterable<HullCell>,
  x: number,
  y: number,
  reach: number,
): boolean {
  if (lengthOf(pose.x - x, pose.y - y) <= PLAYER_CONTACT_RADIUS + reach) return true;
  for (const m of modules) {
    const p = cellToWorld(pose, m.gx, m.gy);
    if (lengthOf(p.x - x, p.y - y) <= MODULE_RADIUS + reach) return true;
  }
  return false;
}

/**
 * Line of fire: the first cell of a hull that a straight shot from one point
 * to another enters, and where. Cells block with their full square, as they
 * are drawn, so a shot can't slip between two neighbors. `cell` is null when
 * the core is hit; the whole result is null when the shot misses the hull.
 */
export function firstCellHit<T extends HullCell>(
  pose: HullPose,
  modules: Iterable<T>,
  from: { x: number; y: number },
  to: { x: number; y: number },
): { cell: T | null; x: number; y: number } | null {
  // Work in the hull's frame with one cell = 1 unit; cells are then boxes.
  const c = Math.cos(pose.rotation) / MODULE_CELL;
  const s = Math.sin(pose.rotation) / MODULE_CELL;
  const local = (p: { x: number; y: number }) => {
    const dx = p.x - pose.x;
    const dy = p.y - pose.y;
    return { x: dx * c + dy * s, y: dy * c - dx * s };
  };
  const a = local(from);
  const b = local(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let best = Infinity;
  let cell: T | null = null;
  const test = (gx: number, gy: number, hit: T | null) => {
    const x = slab(a.x - gx, dx);
    if (x > 1 || x >= best) return;
    const y = slab(a.y - gy, dy);
    const enter = Math.max(x, y, 0);
    if (enter >= best || enter > Math.min(slabEnd(a.x - gx, dx), slabEnd(a.y - gy, dy), 1)) return;
    best = enter;
    cell = hit;
  };
  test(0, 0, null);
  for (const m of modules) test(m.gx, m.gy, m);
  if (best === Infinity) return null;
  return { cell, x: from.x + (to.x - from.x) * best, y: from.y + (to.y - from.y) * best };
}

/** When a line that starts at `a` and goes on for `d` comes within half a unit
 *  of zero, as a fraction of its length: Infinity if it never does. */
function slab(a: number, d: number): number {
  if (Math.abs(d) < 1e-9) return Math.abs(a) <= 0.5 ? -Infinity : Infinity;
  return ((d > 0 ? -0.5 : 0.5) - a) / d;
}

/** And when it leaves again. */
function slabEnd(a: number, d: number): number {
  if (Math.abs(d) < 1e-9) return Math.abs(a) <= 0.5 ? Infinity : -Infinity;
  return ((d > 0 ? 0.5 : -0.5) - a) / d;
}

export interface CircleObstacle {
  x: number;
  y: number;
  radius: number;
}

/** Overlap left in place when resting against a rock. It keeps the contact
 *  alive: exactly touching, it would break and re-form (and deal impact
 *  damage) every tick. */
const CONTACT_SKIN = 0.25;
/** Any deeper than this and it is pushed out to CONTACT_SKIN. */
const LEAST_DEPTH = CONTACT_SKIN + 1e-6;
interface HullCircle {
  dx: number;
  dy: number;
  r: number;
}

/** A hull's contact circles around its core, turned to `rotation`. */
function hullCircles(modules: readonly HullCell[], rotation: number): HullCircle[] {
  const circles = [{ dx: 0, dy: 0, r: PLAYER_CONTACT_RADIUS }];
  eachCell({ x: 0, y: 0, rotation }, modules, (_, dx, dy) => circles.push({ dx, dy, r: MODULE_RADIUS }));
  return circles;
}

/**
 * Ask of any number of places whether a hull turned to `rotation` fits there,
 * which is to say `resolveHull` would leave it alone. Far cheaper than calling
 * that for each.
 */
export function hullFitter(
  modules: readonly HullCell[],
  rotation: number,
  obstacles: readonly CircleObstacle[],
): (x: number, y: number) => boolean {
  const circles = hullCircles(modules, rotation);
  const reach = hullRadius(modules);
  return (x, y) => {
    for (const o of obstacles) {
      const ox = o.x - x;
      const oy = o.y - y;
      const far = reach + o.radius;
      if (ox * ox + oy * oy > far * far) continue;
      for (const c of circles) {
        const touch = c.r + o.radius - CONTACT_SKIN;
        const dx = c.dx - ox;
        const dy = c.dy - oy;
        if (dx * dx + dy * dy < touch * touch) return false;
      }
    }
    return true;
  };
}

/** How many steps to cut a tick into for ships in contact, given how far the
 *  fastest part of each travels in it. The tip of a turning Dreadnought's wing
 *  covers more than a cell: in one go it would end up behind what it hits, and
 *  be pushed out on the wrong side. */
export function contactSteps(travel: number): number {
  return clamp(Math.ceil(travel / CONTACT_STEP_REACH), CONTACT_STEPS_MIN, CONTACT_STEPS_MAX);
}

/** Gap (units) within which a cell and an obstacle are checked against each
 *  other: at first, and once a hull has been pushed farther than that. */
const TOUCH_SLACK = 6;
const PAIR_SLACK = 2 * MODULE_CELL;
/** Push-out passes: enough to settle a hull wedged between two rocks. */
const RESOLVE_PASSES = 4;
/** And the most in all. Almost every hull is clear within a few. One wedged
 *  between two ships goes back and forth between them and never is, and with
 *  four passes for each of their cells that could cost the browser 100 ms a snapshot. */
const RESOLVE_PASSES_MAX = 64;

/** A cell of a hull, from its core, and an obstacle it may touch. */
interface ContactPair {
  cx: number;
  cy: number;
  ox: number;
  oy: number;
  touch: number;
}

/** Those of a hull at `at` with no more than `slack` between them. */
function contactPairs(
  circles: readonly HullCircle[],
  obstacles: readonly CircleObstacle[],
  at: { x: number; y: number },
  reach: number,
  slack: number,
): ContactPair[] {
  const { x, y } = at;
  const pairs: ContactPair[] = [];
  for (const o of obstacles) {
    const { x: ox, y: oy, radius } = o;
    if ((ox - x) ** 2 + (oy - y) ** 2 > (reach + radius + slack) ** 2) continue;
    for (const c of circles) {
      const touch = c.r + radius;
      const dx = x + c.dx - ox;
      const dy = y + c.dy - oy;
      if (dx * dx + dy * dy < (touch + slack) ** 2) pairs.push({ cx: c.dx, cy: c.dy, ox, oy, touch });
    }
  }
  return pairs;
}

/**
 * Move a hull out of every obstacle it overlaps, deepest contact first, and
 * return the ship's corrected position. The
 * server and the client's predictor both run this, so a hull scraping along
 * a rock moves the same on both.
 */
export function resolveHull(
  pose: HullPose,
  modules: readonly HullCell[],
  obstacles: Iterable<CircleObstacle>,
): { x: number; y: number } {
  let { x, y } = pose;
  const reach = hullRadius(modules);
  const near: CircleObstacle[] = [];
  for (const o of obstacles) {
    // One hull radius of slack: a push-out can carry the ship into a neighbor.
    if (lengthOf(o.x - x, o.y - y) < reach * 2 + o.radius) near.push(o);
  }
  if (near.length === 0) return { x, y };

  const circles = hullCircles(modules, pose.rotation);
  // Only what is about to touch can matter, until the pushes add up to more
  // than that: then it looks wider, once. What is past that too gets its turn
  // on the next tick.
  const from = { x, y };
  let slack = TOUCH_SLACK;
  let pairs = contactPairs(circles, near, from, reach, slack);
  // Each pass clears the deepest overlap; several cells may touch one rock.
  const passes = Math.min(RESOLVE_PASSES * near.length, RESOLVE_PASSES_MAX);
  for (let i = 0; i < passes; i++) {
    let depth = LEAST_DEPTH;
    let nx = 0;
    let ny = 0;
    for (const p of pairs) {
      const dx = x + p.cx - p.ox;
      const dy = y + p.cy - p.oy;
      const apart = dx * dx + dy * dy;
      if (apart >= (p.touch - depth) ** 2) continue;
      const dist = Math.sqrt(apart);
      depth = p.touch - dist;
      nx = dist > 1e-4 ? dx / dist : 1;
      ny = dist > 1e-4 ? dy / dist : 0;
    }
    if (nx === 0 && ny === 0) break;
    x += nx * (depth - CONTACT_SKIN);
    y += ny * (depth - CONTACT_SKIN);
    if (slack < PAIR_SLACK && (x - from.x) ** 2 + (y - from.y) ** 2 > slack * slack) {
      slack = PAIR_SLACK;
      pairs = contactPairs(circles, near, from, reach, slack);
    }
  }
  return { x, y };
}

/** Farthest a hull lets its own turning shove it off a rock in one tick. */
const MAX_TURN_SHOVE = 10;

/**
 * How far a hull lying against other ships gets with a turn from one rotation
 * to another: as far as doesn't swing it more than `give` deeper into them
 * than it already is. Without this a ship turned freely through its neighbor
 * and was shoved back out, every tick. It turns slowly while
 * they touch, either way, and faster as they part. `ahead` is where it flies
 * to this tick. Shared, so the server and the predictor agree.
 */
export function turnBeside(
  at: { x: number; y: number },
  from: number,
  to: number,
  modules: readonly HullCell[],
  cells: readonly CircleObstacle[],
  give: number,
  ahead: { x: number; y: number } = at,
): number {
  let turn = shortestAngleDelta(from, to);
  if (turn === 0 || cells.length === 0) return to;
  // Against them it grinds around no faster than its rim may travel in a tick,
  // and faster only as a gap opens. Looking just at where the turn ends let a
  // held turn go all at once, the hulls still touching: a lurch. Where it is
  // flying to counts too, so it is already slow as it arrives.
  const reach = hullRadius(modules);
  const rim = Math.abs(turn) * reach;
  // More room than this changes nothing: the turn is free, and too short to touch them.
  const room = Math.max(rim, (rim - TURN_GRIND) / TURN_OPENS);
  let gap = hullGap({ x: at.x, y: at.y, rotation: from }, modules, cells, reach, room);
  const clear = gap >= rim;
  if (rim > TURN_GRIND) {
    gap = hullGap({ x: ahead.x, y: ahead.y, rotation: to }, modules, cells, reach, gap);
    const most = TURN_GRIND + gap * TURN_OPENS;
    if (rim > most) {
      turn *= most / rim;
      to = from + turn;
    }
  }
  if (clear) return to;
  const sunk = (rotation: number) => {
    const clear = resolveHull({ x: at.x, y: at.y, rotation }, modules, cells);
    return lengthOf(clear.x - at.x, clear.y - at.y);
  };
  const most = sunk(from) + give + TURN_SLACK;
  if (sunk(to) <= most) return to;
  // The most of the turn that fits, to an eighth of it at first and then finer:
  // a turn held in coarse steps is a twitch of its own.
  let fits = 0;
  for (const part of [0.5, 0.25, 0.125]) {
    if (sunk(from + turn * part) > most) continue;
    fits = part;
    break;
  }
  let over = fits === 0 ? 0.125 : fits * 2;
  for (let i = 0; i < 3; i++) {
    const mid = (fits + over) / 2;
    if (sunk(from + turn * mid) <= most) fits = mid;
    else over = mid;
  }
  return fits === 0 ? from : from + turn * fits;
}

/** The room between a hull and the nearest of these, 0 when they touch and `most` at the most. */
function hullGap(pose: HullPose, modules: readonly HullCell[], cells: readonly CircleObstacle[], reach: number, most: number): number {
  const near = cells.filter((o) => {
    const far = reach + o.radius + most;
    return (o.x - pose.x) ** 2 + (o.y - pose.y) ** 2 < far * far;
  });
  if (near.length === 0) return most;
  let gap = most;
  for (const c of hullCircles(modules, pose.rotation)) {
    for (const o of near) {
      const touch = c.r + o.radius;
      const dx = pose.x + c.dx - o.x;
      const dy = pose.y + c.dy - o.y;
      const apart = dx * dx + dy * dy;
      if (apart >= (touch + gap) ** 2) continue;
      gap = Math.sqrt(apart) - touch;
      if (gap <= 0) return 0;
    }
  }
  return gap;
}

/** Parts of another ship this far past a hull's reach still count for its turn (`turnBeside`). */
export const TURN_LOOKOUT = 40;
/** How much farther the rim may travel in a tick for each unit of room. */
const TURN_OPENS = 1;
/** How far the rim of a hull against another ship may travel in a tick of turning. */
const TURN_GRIND = 7;
/** A turn may swing a hull this much deeper in for nothing: less is noise. */
const TURN_SLACK = 0.25;
/** The deepest a turn may swing the heavier of two ships into the other, per tick. */
const TURN_SWEEP = 3;

/** How deep a turn may swing a ship of `own` parts into one of `other` parts
 *  (`turnBeside`). Nothing, unless it is the heavier: then it sweeps the other
 *  aside, the more slowly the nearer they are in size. */
export function turnGive(own: number, other: number): number {
  return (TURN_SWEEP * Math.max(0, own - other)) / (own + other + 2);
}

/**
 * Clear a hull at (`at.x`, `at.y`) of rocks as it turns from one rotation to
 * another, and return where it ends up. A wide ship swings its wings faster
 * than it flies, so against a rock it turns only as far as doesn't fling it
 * away. Shared, so the server and the predictor agree.
 */
export function turnClear(
  at: { x: number; y: number },
  from: number,
  to: number,
  modules: readonly HullCell[],
  obstacles: Iterable<CircleObstacle>,
): HullPose {
  const turn = shortestAngleDelta(from, to);
  const rocks = [...obstacles];
  let best: HullPose = { x: at.x, y: at.y, rotation: to };
  let least = Infinity;
  for (const part of [1, 0.5, 0.25, 0.125, 0]) {
    const rotation = part === 1 ? to : from + turn * part;
    const clear = resolveHull({ x: at.x, y: at.y, rotation }, modules, rocks);
    const shove = lengthOf(clear.x - at.x, clear.y - at.y);
    if (shove < least - 1) {
      least = shove;
      best = { ...clear, rotation };
    }
    if (shove <= MAX_TURN_SHOVE || turn === 0) break;
  }
  return best;
}
