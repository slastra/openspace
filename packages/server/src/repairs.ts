import { type ArenaState, type Combatant, type Module, type Player, MODULE_BUILD_START_HP_FRAC, MODULE_KIND_META, alliesOf, isInert, isModule, isPirate, teamOf } from "@openspace/shared";
import type { Hull } from "./simulation.js";
import { type SpatialGrid, gridNearestFriendly } from "./spatial.js";

/**
 * What repairs may spend. Work on a pilot's finished modules costs minerals.
 * Without an engine, the price of one is kept back: medbays would otherwise
 * use up each mineral as it comes in, and the ship could never fly again.
 */
export function reserveForEngine(player: Player, hull: Hull | undefined) {
  const has = hull?.modules.some((m) => m.kind === "engine" && m.hp > 0) ?? false;
  player.repairReserve = has ? 0 : MODULE_KIND_META.engine!.cost;
}

/** Whether mending `c` costs its owner minerals. The core and drones are free,
 *  so nobody is stuck for lack of them, and so is all of a pirate. */
export function isPaidRepair(c: Combatant): boolean {
  return isModule(c) && c.completesAt <= 0 && !isPirate(c.ownerId);
}

/** Whether `c` can be mended now, or would only keep a repair drone waiting. */
export function canMend(state: ArenaState, c: Combatant): boolean {
  if (!isModule(c) || !isPaidRepair(c)) return true;
  const owner = state.players.get(c.ownerId);
  return !!owner && owner.credits >= owner.repairReserve + 1;
}

/** Being built or upgraded: repair drones speed that up. */
export function isSite(c: Combatant): c is Module {
  return isModule(c) && (c.completesAt > 0 || c.upgradesAt > 0);
}

/** Hurt, and mendable. A site isn't: its HP comes with the work. */
export function isPatient(state: ArenaState, c: Combatant): boolean {
  return c.hp < c.maxHp && !isSite(c) && canMend(state, c);
}

/** What a repair drone of `team` sees to first: its own ship before an ally's,
 *  and on each, what is hurt before what is being built. */
export function workRank(state: ArenaState, team: string, c: Combatant): number {
  return (teamOf(c) === team ? 0 : 2) + (isPatient(state, c) ? 0 : 1);
}

/** The nearest of the most pressing work for a repair drone of `team`. */
export function nearestWork(
  state: ArenaState,
  grid: SpatialGrid<Combatant>,
  team: string,
  selfId: string,
  x: number,
  y: number,
  radius: number,
): Combatant | null {
  for (const side of [team, ...alliesOf(state, team)]) {
    const work =
      gridNearestFriendly(grid, side, selfId, x, y, radius, (c) => !isInert(c) && isPatient(state, c)) ??
      gridNearestFriendly(grid, side, selfId, x, y, radius, isSite);
    if (work) return work;
  }
  return null;
}

/** Each repair drone at a site adds this share of the normal pace. */
const BUILD_HELP = 0.5;

/** Bring a site `drones` drones' worth of `seconds` nearer to done. */
export function helpBuild(site: Module, drones: number, seconds: number) {
  const saved = drones * seconds * BUILD_HELP;
  // 0 stands for finished, which is for the simulation to say.
  if (site.completesAt > 0) {
    site.completesAt = Math.max(1, site.completesAt - saved * 1000);
    site.hp = Math.min(site.maxHp, site.hp + buildHpPerSecond(site) * saved);
  } else site.upgradesAt = Math.max(1, site.upgradesAt - saved * 1000);
}

/** How fast a module gains HP while it is built, at the normal pace. */
export function buildHpPerSecond(m: Module): number {
  const seconds = MODULE_KIND_META[m.kind]?.buildSeconds ?? 0;
  return seconds > 0 ? (m.maxHp * (1 - MODULE_BUILD_START_HP_FRAC)) / seconds : 0;
}
