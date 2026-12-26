import {
  ArenaState,
  Asteroid,
  Combatant,
  Module,
  WORLD_WIDTH,
  isInert,
  teamOf,
} from "@openspace/shared";
import type { Unit } from "@openspace/shared";
import { mayAttack } from "./grudges.js";

/** Cell edge length in world units. Sized just above the largest aggro
 *  radius (~460u) so most queries (target acquire, separation) only touch
 *  a 3×3 cell window. Powers of two are mildly cheaper for the integer
 *  divide, and 512 keeps the 24000² world to ~47×47 = 2209 cells — small
 *  enough that a full clear/rebuild is microseconds. */
const CELL_SIZE = 512;
const INV_CELL = 1 / CELL_SIZE;
const COLS = Math.ceil(WORLD_WIDTH / CELL_SIZE) + 2;

/**
 * Uniform spatial grid for coarse "what's near (x,y)?" queries. Holds
 * references to live entities only; rebuilt fresh each tick (cheaper than
 * incremental insert/remove given how often entities move). Generic over
 * item type so the same class serves combatants, units-only, and asteroids.
 *
 * The class never distance-checks — it returns candidates in the cells
 * overlapping the query AABB. Callers do the radius check on the (small)
 * candidate list. This keeps the grid agnostic to query semantics
 * (nearest-enemy vs. neighbors-for-separation vs. mining-reach).
 */
export class SpatialGrid<T extends { x: number; y: number }> {
  private cells = new Map<number, Cell<T>>();

  /** `teamOf`, when given, lets the grid answer team-filtered queries a cell
   *  at a time (see `forEachOtherTeamInRadius`). */
  constructor(private readonly teamOf?: (item: T) => string) {}

  clear() {
    // Drop the buckets; reusing the inner arrays is tempting but a fresh
    // Map outpaces walking + truncating every bucket from last tick.
    this.cells.clear();
  }

  insert(item: T) {
    const cx = (item.x * INV_CELL) | 0;
    const cy = (item.y * INV_CELL) | 0;
    const key = cy * COLS + cx;
    const team = this.teamOf ? this.teamOf(item) : null;
    const cell = this.cells.get(key);
    if (!cell) {
      this.cells.set(key, { items: [item], team });
      return;
    }
    cell.items.push(item);
    if (cell.team !== team) cell.team = null;
  }

  /** Yield every item in cells overlapping a circle of `radius` around (x,y).
   *  May surface items just outside the radius (cell-AABB grain) — caller
   *  does the precise distance check. */
  forEachInRadius(x: number, y: number, radius: number, cb: (item: T) => void) {
    this.scan(x, y, radius, null, false, cb);
  }

  /** Like `forEachInRadius`, but skips whole cells that hold only `team`.
   *  A swarm packs its own cells, so an enemy search inside it costs a
   *  comparison per cell instead of a callback per teammate. Mixed cells
   *  still yield teammates: callers keep their own team check. */
  forEachOtherTeamInRadius(team: string, x: number, y: number, radius: number, cb: (item: T) => void) {
    this.scan(x, y, radius, team, false, cb);
  }

  /** Like `forEachInRadius`, but skips whole cells that hold only one other
   *  team. Callers keep their own team check for mixed cells. */
  forEachSameTeamInRadius(team: string, x: number, y: number, radius: number, cb: (item: T) => void) {
    this.scan(x, y, radius, team, true, cb);
  }

  private scan(
    x: number,
    y: number,
    radius: number,
    team: string | null,
    same: boolean,
    cb: (item: T) => void,
  ) {
    const minCx = ((x - radius) * INV_CELL) | 0;
    const maxCx = ((x + radius) * INV_CELL) | 0;
    const minCy = ((y - radius) * INV_CELL) | 0;
    const maxCy = ((y + radius) * INV_CELL) | 0;
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const cell = this.cells.get(cy * COLS + cx);
        if (!cell) continue;
        if (team !== null && cell.team !== null && (cell.team === team) !== same) continue;
        const items = cell.items;
        for (let i = 0; i < items.length; i++) cb(items[i]!);
      }
    }
  }
}

interface Cell<T> {
  items: T[];
  /** The team every item shares, or null once the cell is mixed (or the
   *  grid has no team function). */
  team: string | null;
}

/**
 * Per-tick spatial grids threaded through SimContext. Allocated once by
 * ArenaRoom and rebuilt at the top of every `simulateTick`.
 */
export interface TickGrids {
  /** All hostile-targetable entities (live players + non-orphan units +
   *  live modules). Used for target acquisition. */
  combatants: SpatialGrid<Combatant>;
  /** Live non-orphan units only. Used for unit-vs-unit separation. */
  units: SpatialGrid<Unit>;
  /** Live asteroids. Used for miner targeting + ship mining reach. */
  asteroids: SpatialGrid<Asteroid>;
  /** Live modules. Used for formation obstacle avoidance. */
  modules: SpatialGrid<Module>;
}

export function createTickGrids(): TickGrids {
  return {
    combatants: new SpatialGrid<Combatant>(teamOf),
    units: new SpatialGrid<Unit>(teamOf),
    asteroids: new SpatialGrid<Asteroid>(),
    modules: new SpatialGrid<Module>(),
  };
}

export function rebuildTickGrids(grids: TickGrids, state: ArenaState) {
  grids.combatants.clear();
  grids.units.clear();
  grids.asteroids.clear();
  grids.modules.clear();
  for (const p of state.players.values()) {
    if (p.hp > 0) grids.combatants.insert(p);
  }
  for (const u of state.units.values()) {
    if (u.hp <= 0) continue;
    if (isInert(u)) continue;
    grids.combatants.insert(u);
    grids.units.insert(u);
  }
  for (const s of state.modules.values()) {
    if (s.hp <= 0) continue;
    grids.combatants.insert(s);
    grids.modules.insert(s);
  }
  for (const a of state.asteroids.values()) {
    if (a.hp > 0) grids.asteroids.insert(a);
  }
}

/** Grid-accelerated equivalent of `nearestEnemy` from shared/combat.ts. */
export function gridNearestEnemy(
  state: ArenaState,
  grid: SpatialGrid<Combatant>,
  team: string,
  x: number,
  y: number,
  radius: number,
  /** Passed over when this says no. */
  accept?: (c: Combatant) => boolean,
): Combatant | null {
  let best: Combatant | null = null;
  let bestD2 = radius * radius;
  grid.forEachOtherTeamInRadius(team, x, y, radius, (c) => {
    if (c.hp <= 0) return;
    const dx = c.x - x;
    const dy = c.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2 && mayAttack(state, team, teamOf(c)) && (!accept || accept(c))) {
      bestD2 = d2;
      best = c;
    }
  });
  return best;
}

/** Grid-accelerated equivalent of `nearestFriendlyDamaged` (repair drone target). */
export function gridNearestFriendlyDamaged(
  grid: SpatialGrid<Combatant>,
  team: string,
  selfId: string,
  x: number,
  y: number,
  radius: number,
): Combatant | null {
  let best: Combatant | null = null;
  let bestD2 = radius * radius;
  grid.forEachSameTeamInRadius(team, x, y, radius, (c) => {
    if (c.hp <= 0) return;
    if (c.hp >= c.maxHp) return;
    if (c.id === selfId) return;
    if (teamOf(c) !== team) return;
    const dx = c.x - x;
    const dy = c.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = c;
    }
  });
  return best;
}

/** Grid-accelerated equivalent of `nearestAsteroid`. */
export function gridNearestAsteroid(
  grid: SpatialGrid<Asteroid>,
  x: number,
  y: number,
  radius: number,
): Asteroid | null {
  let best: Asteroid | null = null;
  let bestD2 = radius * radius;
  grid.forEachInRadius(x, y, radius, (a) => {
    if (a.hp <= 0 || a.rich) return;
    const dx = a.x - x;
    const dy = a.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = a;
    }
  });
  return best;
}
