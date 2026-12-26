import { type ArenaState, type Combatant, type Player, MODULE_KIND_META, isModule, isPirate } from "@openspace/shared";
import type { Hull } from "./simulation.js";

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
