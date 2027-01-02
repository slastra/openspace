import {
  type Player,
  ROCK_CELL,
  ROCK_OPEN,
  TICK_DT,
  UNIT_KIND_META,
  type Unit,
  lengthOf,
  parseRockSpot,
  rockSpotId,
  droneStats,
} from "@openspace/shared";
import { CONTROL_RANGE, stow } from "./carrier.js";
import type { Hull, SimContext } from "./context.js";
import { rockRoute } from "./rock-routes.js";
import { STONE_COST, leadsNowhere, nextBlock, standingAt } from "./rock-paths.js";
import type { Rock } from "./rocks.js";

/**
 * What a ship's miners do at a rock. They share a lode: the ore that lies open
 * around the place their pilot ordered, or with no order all of it that the
 * ship reaches on the rock nearest to it. Each works a block of its own, so
 * how much comes in depends on how much of the ore has been laid open. Ordered
 * at solid stone they tunnel to it.
 */
export interface Lode {
  rock: Rock;
  /** The block ordered, or the first one found. */
  aim: number;
  ordered: boolean;
  /** The ore to work, or the stone to get to. */
  goals: number[];
  /** Those of them that are the ore their pilot wants first. */
  first: number[];
  /** Ore in sight that still has stone on every side. */
  closed: number[];
  /** How many miners have room there. */
  room: number;
}

/** The block a miner is working on. */
export interface Dig {
  rock: Rock;
  cell: number;
}

/** An ordered lode is the ore this near to its aim, and any lode is no more
 *  blocks than this. */
const LODE_REACH = 9 * ROCK_CELL;
const LODE_BLOCKS = 40;
/** Miners sent at stone: they make a tunnel as wide as there are of them. */
const TUNNELERS = 6;
/** A miner works a block from this far, and keeps at it up to here. */
const DIG_REACH = 50;
const ORE_REACH = 76;
/** Where it holds, from the middle of the block. */
const DIG_STANDOFF = 29;
/** Miners past the number of open blocks that are sent along, to take turns. */
const SPARE_MINERS = 1;
/** And this many more to dig the stone off ore that can be seen. */
const UNCOVERERS = 6;

const isOpen = (rock: Rock, i: number) => rock.grid.fill[i]! <= ROCK_OPEN;
const isOre = (rock: Rock, i: number) => rock.ore[i]! > 0 && rock.isOpenTo(i);

/** The ore around a block: what can be worked, and what is still shut in.
 *  With `from`, the ore is all that lies open within `from.range` of there
 *  instead: a ship's miners spread over what it reaches, and are not kept to
 *  the first of it they found. */
function oreAround(rock: Rock, aim: number, wanted: number, from?: { x: number; y: number; range: number }): { goals: number[]; first: number[]; closed: number[]; room: number } {
  const { grid } = rock;
  const x = grid.cellX(aim);
  const y = grid.cellY(aim);
  const far = (i: number) => lengthOf(grid.cellX(i) - (from?.x ?? x), grid.cellY(i) - (from?.y ?? y));
  const near = rock.faces().filter((i) => far(i) < (from?.range ?? LODE_REACH));
  // Of too many, the nearest: after all there is of the ore wanted first.
  const late = (i: number) => (wanted > 0 && rock.kinds[i] !== wanted ? 1 : 0);
  const goals = near.length > LODE_BLOCKS ? near.sort((a, b) => late(a) - late(b) || far(a) - far(b)).slice(0, LODE_BLOCKS) : near;
  const closed: number[] = [];
  const span = LODE_REACH / ROCK_CELL;
  for (let dy = -span; dy <= span; dy++) {
    for (let dx = -span; dx <= span; dx++) {
      const i = grid.cellAt(x + dx * ROCK_CELL, y + dy * ROCK_CELL);
      if (i >= 0 && rock.shown[i] && !rock.isOpenTo(i)) closed.push(i);
    }
  }
  const first = wanted > 0 ? goals.filter((i) => rock.kinds[i] === wanted) : [];
  // What is dug out is the ore they want too, where some of it is in sight.
  const shut = wanted > 0 ? closed.filter((i) => rock.kinds[i] === wanted) : [];
  return { goals, first, closed: shut.length > 0 ? shut : closed, room: goals.length + SPARE_MINERS + Math.min(closed.length, UNCOVERERS) };
}

/** The lode this ship's miners should be at, given the one they had. An order
 *  that has been seen through is cleared. */
export function findLode(ctx: SimContext, ship: Player, hull: Hull, last: Lode | null): Lode | null {
  const { rocks } = ctx.grids;
  const inRange = (rock: Rock, i: number, range: number) =>
    rocks.byId.get(rock.id) === rock && lengthOf(rock.grid.cellX(i) - ship.x, rock.grid.cellY(i) - ship.y) <= range;
  const spot = parseRockSpot(ship.focusTargetId);
  // A pirate and the derelict are named the same way ("pirate:3"), so an order
  // is only this one's to clear when it names a rock. One whose rock is gone
  // goes with the other stale orders (`dropStaleFocus`).
  const ordered = spot && rocks.byId.get(spot.rockId);
  if (spot && ordered) {
    const rock = ordered;
    if (spot.cell >= rock.ore.length) ship.focusTargetId = "";
    // Out of range it stands, and they see to what is near meanwhile.
    else if (inRange(rock, spot.cell, CONTROL_RANGE)) {
      const aim = spot.cell;
      if (!isOpen(rock, aim) && !isOre(rock, aim)) return { rock, aim, ordered: true, goals: [aim], first: [], closed: [], room: TUNNELERS };
      const ore = oreAround(rock, aim, ship.oreFirst);
      if (ore.goals.length > 0) return { rock, aim, ordered: true, ...ore };
      ship.focusTargetId = "";
    }
  }
  const range = (UNIT_KIND_META.miner?.miningRange ?? 0) + hull.radius;
  const reach = { x: ship.x, y: ship.y, range };
  const nearest = (rock: Rock, goals: readonly number[]) => {
    let best = goals[0]!;
    for (const i of goals) if (lengthOf(rock.grid.cellX(i) - ship.x, rock.grid.cellY(i) - ship.y) < lengthOf(rock.grid.cellX(best) - ship.x, rock.grid.cellY(best) - ship.y)) best = i;
    return best;
  };
  // They stay with a rock for as long as the ship reaches ore on it, rather
  // than go back and forth between two: unless it has none of the ore their
  // pilot wants first, and another in reach does.
  const wanted = ship.oreFirst;
  const elsewhere = wanted > 0 ? rocks.nearestOre(ship.x, ship.y, range, wanted) : null;
  if (last && !last.ordered && rocks.byId.get(last.rock.id) === last.rock) {
    const aim = isOre(last.rock, last.aim) && inRange(last.rock, last.aim, range) ? last.aim : -1;
    const ore = oreAround(last.rock, aim >= 0 ? aim : last.aim, wanted, reach);
    if (ore.goals.length > 0 && (ore.first.length > 0 || !elsewhere)) return { rock: last.rock, aim: aim >= 0 ? aim : nearest(last.rock, ore.goals), ordered: false, ...ore };
  }
  const found = elsewhere ?? rocks.nearestOre(ship.x, ship.y, range);
  if (!found) return null;
  return { rock: found.rock, aim: found.cell, ordered: false, ...oreAround(found.rock, found.cell, wanted, reach) };
}

/** What a miner sent to this lode is after until it gets there. */
export function lodeTarget(lode: Lode): string {
  return rockSpotId(lode.rock.id, lode.aim);
}

export function stopDigging(ctx: SimContext, unitId: string) {
  const dig = ctx.digs.get(unitId);
  if (!dig) return;
  if (dig.rock.claims.get(dig.cell) === unitId) dig.rock.claims.delete(dig.cell);
  ctx.digs.delete(unitId);
}

function startDigging(ctx: SimContext, unitId: string, rock: Rock, cell: number) {
  const dig = ctx.digs.get(unitId);
  if (dig?.rock === rock && dig.cell === cell) return;
  stopDigging(ctx, unitId);
  rock.claims.set(cell, unitId);
  ctx.digs.set(unitId, { rock, cell });
}

/** The ore nearest to a miner that is within its reach and nobody else's:
 *  of kind `only`, when that is given. */
function freeOre(rock: Rock, unit: Unit, from: number, only = 0): number {
  const { grid, claims } = rock;
  let best = -1;
  let least = ORE_REACH;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const i = from + dy * grid.w + dx;
      if (i < grid.w || i >= grid.fill.length - grid.w || !isOre(rock, i) || (only > 0 && rock.kinds[i] !== only)) continue;
      const taken = claims.get(i);
      if (taken !== undefined && taken !== unit.id) continue;
      const d = lengthOf(grid.cellX(i) - unit.x, grid.cellY(i) - unit.y);
      if (d >= least) continue;
      least = d;
      best = i;
    }
  }
  return best;
}

/** The stone a miner at `from` should dig at: what lies ahead, or beside that
 *  if somebody is at it already, which makes for a wider tunnel. */
function freeStone(rock: Rock, unit: Unit, far: Float32Array, from: number): number {
  const { grid, claims } = rock;
  let best = -1;
  let least = far[from]! + 1.5;
  for (const i of [from - 1, from + 1, from - grid.w, from + grid.w]) {
    if (i < 0 || i >= grid.fill.length || isOpen(rock, i) || far[i]! >= least) continue;
    const taken = claims.get(i);
    if (taken !== undefined && taken !== unit.id) continue;
    least = far[i]!;
    best = i;
  }
  return best;
}

/** A miner's speed on its way to the stone and back. */
const cruise = (unit: Unit) => droneStats(unit.kind, unit.level).speed;
/** How quickly (1/s) a miner settles where it is going. */
const SETTLE = 9;

function toward(unit: Unit, x: number, y: number, speed: number): { vx: number; vy: number } {
  const dx = x - unit.x;
  const dy = y - unit.y;
  const d = lengthOf(dx, dy);
  if (d < 1e-3) return { vx: 0, vy: 0 };
  const v = Math.min(speed, d * SETTLE);
  return { vx: (dx / d) * v, vy: (dy / d) * v };
}

/** Hold off `cell`, facing it from where the miner is now. */
function holdAt(rock: Rock, unit: Unit, cell: number): { vx: number; vy: number } {
  const x = rock.grid.cellX(cell);
  const y = rock.grid.cellY(cell);
  const d = lengthOf(unit.x - x, unit.y - y) || 1;
  return toward(unit, x + ((unit.x - x) / d) * DIG_STANDOFF, y + ((unit.y - y) / d) * DIG_STANDOFF, cruise(unit));
}

/** One tick of a miner at its ship's lode: what it works on and how it flies. */
export function steerMiner(ctx: SimContext, unit: Unit, lode: Lode): { vx: number; vy: number } {
  const { rock } = lode;
  const { grid } = rock;
  const dig = ctx.digs.get(unit.id);
  if (dig) {
    const ore = isOre(dig.rock, dig.cell);
    const reach = ore ? ORE_REACH : DIG_REACH;
    const near = lengthOf(grid.cellX(dig.cell) - unit.x, grid.cellY(dig.cell) - unit.y) <= reach;
    // Stone is left for ore as soon as some comes within reach.
    if (dig.rock === rock && !isOpen(rock, dig.cell) && near && (ore || lode.goals.length > 0)) {
      if (ore) return holdAt(rock, unit, dig.cell);
    } else stopDigging(ctx, unit.id);
  }
  unit.targetId = lodeTarget(lode);
  // The ore their pilot wants first, for as long as a block of it is free:
  // a miner on its way there doesn't stop at other ore it passes.
  const wanted = lode.first.filter((i) => !rock.claims.has(i));
  const here = standingAt(rock, unit.x, unit.y);
  if (here >= 0) {
    const ore = freeOre(rock, unit, here, wanted.length > 0 ? rock.kinds[wanted[0]!]! : 0);
    if (ore >= 0) {
      startDigging(ctx, unit.id, rock, ore);
      return holdAt(rock, unit, ore);
    }
  }
  // For the open ore nobody is at: a lode can be wide, and waiting beside a
  // block that is taken would leave the rest of it unworked. With every open
  // block taken, the rest dig out more.
  const free = wanted.length > 0 ? wanted : lode.goals.filter((i) => !rock.claims.has(i));
  const taken = free.length === 0 && lode.closed.length > 0;
  const errand = taken ? "closed" : wanted.length > 0 ? "first" : free.length > 0 ? "free" : "lode";
  const far = ctx.paths.to(rock, `${errand} ${unit.ownerId}`, taken ? lode.closed : free.length > 0 ? free : lode.goals, STONE_COST);
  if (far && here >= 0 && !leadsNowhere(far[here]!)) {
    const next = nextBlock(rock, far, here);
    const stone = freeStone(rock, unit, far, here);
    if (stone >= 0 && (next < 0 || far[stone]! <= far[next]!)) {
      startDigging(ctx, unit.id, rock, stone);
      return holdAt(rock, unit, stone);
    }
    stopDigging(ctx, unit.id);
    if (next >= 0) return toward(unit, grid.cellX(next), grid.cellY(next), cruise(unit));
    // Everything here is taken: wait for a turn, out of the others' way.
    return { vx: 0, vy: 0 };
  }
  stopDigging(ctx, unit.id);
  const aim = { x: grid.cellX(lode.aim), y: grid.cellY(lode.aim), vx: 0, vy: 0 };
  return rockRoute(ctx, unit, aim, null, cruise(unit)) ?? toward(unit, aim.x, aim.y, cruise(unit));
}

/** Every miner takes its tick's worth out of the block it is at. */
export function runDigs(ctx: SimContext, units: { get(id: string): Unit | undefined }) {
  for (const [id, { rock, cell }] of ctx.digs) {
    const unit = units.get(id);
    if (!unit || unit.hp <= 0 || unit.docked || unit.returning || unit.wreckageId) {
      stopDigging(ctx, id);
      continue;
    }
    const spot = rockSpotId(rock.id, cell);
    if (unit.targetId !== spot) unit.targetId = spot;
    const reach = rock.ore[cell]! > 0 ? ORE_REACH : DIG_REACH;
    if (lengthOf(rock.grid.cellX(cell) - unit.x, rock.grid.cellY(cell) - unit.y) > reach) continue;
    const stats = droneStats(unit.kind, unit.level);
    const room = stats.cargo - unit.hold;
    const ore = rock.kinds[cell]!;
    const got = rock.dig(cell, TICK_DT, stats.dig, room);
    if (got > 0) stow(unit, ore, got);
  }
}
