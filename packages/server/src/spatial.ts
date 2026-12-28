import {
  ArenaState,
  Asteroid,
  Combatant,
  Module,
  WORLD_WIDTH,
  teamOf,
} from "@openspace/shared";
import type { Unit } from "@openspace/shared";
import { mayAttack } from "./grudges.js";

/** Cell edge length in world units. Sized just above the largest aggro
 *  radius (~460u) so most queries (target acquire, separation) only touch
 *  a 3×3 cell window. Powers of two are mildly cheaper for the integer
 *  divide, and 512 keeps the 72000² world to ~143×143 cells, of which only the
 *  occupied ones are ever visited or cleared. */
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
  private readonly cells: (Cell<T> | undefined)[] = new Array(COLS * COLS).fill(undefined);
  /** The cells with anything in them. */
  private used: Cell<T>[] = [];

  clear() {
    // The buckets stay: making new ones was most of the cost of a rebuild.
    for (const cell of this.used) cell.items.length = 0;
    this.used.length = 0;
  }

  /** Given each item's `team`, the grid can answer team-filtered queries a
   *  cell at a time (see `forEachOtherTeamInRadius`). */
  insert(item: T, team: string | null = null) {
    const cx = (item.x * INV_CELL) | 0;
    const cy = (item.y * INV_CELL) | 0;
    const key = cy * COLS + cx;
    const cell = (this.cells[key] ??= { items: [], team });
    if (cell.items.length === 0) {
      cell.team = team;
      this.used.push(cell);
    } else if (cell.team !== team) cell.team = null;
    cell.items.push(item);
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
        const cell = this.cells[cy * COLS + cx];
        if (!cell || cell.items.length === 0) continue;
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
   *  items have none). */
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
  /** How many rocks there were when they were last indexed, or -1 to have it
   *  done again: whoever adds or removes one says so. */
  rocksIndexed: number;
  /** Live modules. Used for formation obstacle avoidance. */
  modules: SpatialGrid<Module>;
}

export function createTickGrids(): TickGrids {
  return {
    combatants: new SpatialGrid<Combatant>(),
    units: new SpatialGrid<Unit>(),
    asteroids: new SpatialGrid<Asteroid>(),
    rocksIndexed: -1,
    modules: new SpatialGrid<Module>(),
  };
}

/** Index everything there is, at the start of a tick. */
export function rebuildTickGrids(grids: TickGrids, state: ArenaState) {
  // Rocks never move, and there are thousands.
  if (grids.rocksIndexed !== state.asteroids.size) {
    grids.asteroids.clear();
    for (const a of state.asteroids.values()) {
      if (a.hp > 0) grids.asteroids.insert(a);
    }
    grids.rocksIndexed = state.asteroids.size;
  }
  reindexMovers(grids, state);
}

/** Index what moved during a tick again. Rocks stay put. */
export function reindexMovers(grids: TickGrids, state: ArenaState) {
  grids.combatants.clear();
  grids.units.clear();
  grids.modules.clear();
  for (const p of state.players.values()) {
    if (p.hp > 0) grids.combatants.insert(p, p.id);
  }
  for (const u of state.units.values()) {
    if (u.hp <= 0) continue;
    if (u.docked || u.wreckageId !== "") continue; // inert
    grids.combatants.insert(u, u.ownerId);
    grids.units.insert(u, u.ownerId);
  }
  for (const s of state.modules.values()) {
    if (s.hp <= 0) continue;
    grids.combatants.insert(s, s.ownerId);
    grids.modules.insert(s, s.ownerId);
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
export function gridNearestFriendly(
  grid: SpatialGrid<Combatant>,
  team: string,
  selfId: string,
  x: number,
  y: number,
  radius: number,
  accept: (c: Combatant) => boolean,
): Combatant | null {
  let best: Combatant | null = null;
  let bestD2 = radius * radius;
  grid.forEachSameTeamInRadius(team, x, y, radius, (c) => {
    if (c.hp <= 0) return;
    if (c.id === selfId || !accept(c)) return;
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
    if (a.hp <= 0) return;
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
