import { HULL_MAX_CELL, MAX_MODULES_PER_SHIP, MODULE_CELL, MODULE_RADIUS, PLAYER_CONTACT_RADIUS } from "./constants.js";
import { MODULE_KIND_META } from "./modules.js";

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

function inBuildArea(gx: number, gy: number): boolean {
  return (
    Number.isInteger(gx) &&
    Number.isInteger(gy) &&
    Math.abs(gx) <= HULL_MAX_CELL &&
    Math.abs(gy) <= HULL_MAX_CELL
  );
}

/** Why a cell can't take a new module. */
export type CellProblem = "range" | "occupied" | "detached" | "full";

/** What stops a module going at (gx, gy) on this hull, or null if it fits.
 *  Also rejects anything that isn't a pair of integers. */
export function cellProblem(modules: Iterable<HullCell>, gx: number, gy: number): CellProblem | null {
  if (!inBuildArea(gx, gy)) return "range";
  if (gx === 0 && gy === 0) return "occupied";
  let count = 0;
  let touching = Math.abs(gx) + Math.abs(gy) === 1; // next to the core
  for (const m of modules) {
    count++;
    const d = Math.abs(m.gx - gx) + Math.abs(m.gy - gy);
    if (d === 0) return "occupied";
    if (d === 1) touching = true;
  }
  if (count >= MAX_MODULES_PER_SHIP) return "full";
  return touching ? null : "detached";
}

/** Every cell a new module could go on. */
export function openCells(modules: readonly HullCell[]): HullCell[] {
  const out: HullCell[] = [];
  for (let gx = -HULL_MAX_CELL; gx <= HULL_MAX_CELL; gx++) {
    for (let gy = -HULL_MAX_CELL; gy <= HULL_MAX_CELL; gy++) {
      if (cellProblem(modules, gx, gy) === null) out.push({ gx, gy });
    }
  }
  return out;
}

/** The modules with no edge-to-edge path back to the core. */
export function disconnectedModules<T extends HullCell>(modules: readonly T[]): T[] {
  const loose = new Map<string, T>();
  for (const m of modules) loose.set(keyOf(m.gx, m.gy), m);
  const frontier: HullCell[] = [{ gx: 0, gy: 0 }];
  for (let cell = frontier.pop(); cell; cell = frontier.pop()) {
    for (const [dx, dy] of NEIGHBORS) {
      const key = keyOf(cell.gx + dx, cell.gy + dy);
      const next = loose.get(key);
      if (!next) continue;
      loose.delete(key);
      frontier.push(next);
    }
  }
  return [...loose.values()];
}

/** Where the engines go: the rearmost cell of each row, for the rows that
 *  reach within a cell of the stern. A bare core is its own stern. */
export function sternCells(modules: Iterable<HullCell>): HullCell[] {
  const rows = new Map([[0, 0]]);
  let stern = 0;
  for (const m of modules) {
    rows.set(m.gy, Math.min(m.gx, rows.get(m.gy) ?? m.gx));
    stern = Math.min(stern, m.gx);
  }
  const out: HullCell[] = [];
  for (const [gy, gx] of rows) if (gx <= stern + 1) out.push({ gx, gy });
  return out;
}

/** Distance from the core's center to the hull's farthest edge. */
export function hullRadius(modules: Iterable<HullCell>): number {
  let r = PLAYER_CONTACT_RADIUS;
  for (const m of modules) r = Math.max(r, Math.hypot(m.gx, m.gy) * MODULE_CELL + MODULE_RADIUS);
  return r;
}

/** Total module weight; it slows the ship's flight and turning (movement.ts). */
export function hullWeight(modules: Iterable<{ kind: string }>): number {
  let w = 0;
  for (const m of modules) w += MODULE_KIND_META[m.kind]?.weight ?? 0;
  // Engines carry weight, but can't lift a hull past weightless.
  return Math.max(0, w);
}

/** Whether any part of the hull comes within `reach` of a point. */
export function hullReaches(
  pose: HullPose,
  modules: Iterable<HullCell>,
  x: number,
  y: number,
  reach: number,
): boolean {
  if (Math.hypot(pose.x - x, pose.y - y) <= PLAYER_CONTACT_RADIUS + reach) return true;
  for (const m of modules) {
    const p = cellToWorld(pose, m.gx, m.gy);
    if (Math.hypot(p.x - x, p.y - y) <= MODULE_RADIUS + reach) return true;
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
  let best = Infinity;
  let cell: T | null = null;
  const test = (gx: number, gy: number, hit: T | null) => {
    const x = slab(a.x - gx, b.x - gx);
    const y = slab(a.y - gy, b.y - gy);
    const enter = Math.max(x[0], y[0], 0);
    if (enter > Math.min(x[1], y[1], 1) || enter >= best) return;
    best = enter;
    cell = hit;
  };
  test(0, 0, null);
  for (const m of modules) test(m.gx, m.gy, m);
  if (best === Infinity) return null;
  return { cell, x: from.x + (to.x - from.x) * best, y: from.y + (to.y - from.y) * best };
}

/** When a line going from `a` to `b` is within half a unit of zero, as
 *  fractions of its length. */
function slab(a: number, b: number): [number, number] {
  const d = b - a;
  if (Math.abs(d) < 1e-9) return Math.abs(a) <= 0.5 ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const t0 = (-0.5 - a) / d;
  const t1 = (0.5 - a) / d;
  return t0 < t1 ? [t0, t1] : [t1, t0];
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
/** Push-out passes: enough to settle a hull wedged between two rocks. */
const RESOLVE_PASSES = 4;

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
    if (Math.hypot(o.x - x, o.y - y) < reach * 2 + o.radius) near.push(o);
  }
  if (near.length === 0) return { x, y };

  const circles = [{ dx: 0, dy: 0, r: PLAYER_CONTACT_RADIUS }];
  for (const m of modules) {
    const p = cellToWorld({ x: 0, y: 0, rotation: pose.rotation }, m.gx, m.gy);
    circles.push({ dx: p.x, dy: p.y, r: MODULE_RADIUS });
  }
  // Each pass clears the deepest overlap; several cells may touch one rock.
  for (let i = 0; i < RESOLVE_PASSES * near.length; i++) {
    let depth = CONTACT_SKIN + 1e-6;
    let nx = 0;
    let ny = 0;
    for (const o of near) {
      for (const c of circles) {
        const dx = x + c.dx - o.x;
        const dy = y + c.dy - o.y;
        const dist = Math.hypot(dx, dy);
        const overlap = c.r + o.radius - dist;
        if (overlap <= depth) continue;
        depth = overlap;
        nx = dist > 1e-4 ? dx / dist : 1;
        ny = dist > 1e-4 ? dy / dist : 0;
      }
    }
    if (nx === 0 && ny === 0) break;
    x += nx * (depth - CONTACT_SKIN);
    y += ny * (depth - CONTACT_SKIN);
  }
  return { x, y };
}
