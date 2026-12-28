import { ArenaState, Combatant, firstCellHit, isUnit, lengthOf, teamOf } from "@openspace/shared";
import { hullOf, type SimContext } from "./context.js";

/** Where a shot goes. */

/** What an instant shot at `target` really hits: the first live cell of the
 *  target's ship that is in the way, or the target itself. */
export function lineOfFire(from: { x: number; y: number }, target: Combatant, state: ArenaState, ctx: SimContext): Combatant {
  const ship = state.players.get(teamOf(target));
  if (!ship || ship.hp <= 0) return target;
  const live = hullOf(ctx, ship.id).modules.filter((m) => m.hp > 0);
  const hit = firstCellHit(ship, live, from, target);
  return hit ? (hit.cell ?? ship) : target;
}

/** Where to aim a shot of this speed at something on a moving ship. */
export function leadPoint(
  from: { x: number; y: number },
  target: Combatant,
  speed: number,
  state: ArenaState,
): { x: number; y: number } {
  const ship = isUnit(target) ? undefined : state.players.get(teamOf(target));
  if (!ship) return target;
  const flight = lengthOf(target.x - from.x, target.y - from.y) / speed;
  return { x: target.x + ship.movedVx * flight, y: target.y + ship.movedVy * flight };
}
