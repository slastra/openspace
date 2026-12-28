import { ArenaState, DRONE_SCRAP_SHARE, type Unit, UNIT_KIND_META } from "@openspace/shared";
import type { SimContext } from "./context.js";
import { BodyRef, PhysicsWorld, removeBody } from "./physics.js";
import { dropWreckage } from "./wreckage.js";

/** The drones a ship owns: their slots, scrapping one, and taking one out of
 *  the arena. */

/** Take a drone out of the arena, and out of its owner's supply. */
export function removeUnit(state: ArenaState, unit: Unit, bodyRefs: Map<string, BodyRef>, phys: PhysicsWorld, ctx: SimContext) {
  const owner = state.players.get(unit.ownerId);
  // Orphans (wreckageId set) left these counts when their owner died.
  if (owner && unit.wreckageId === "") {
    owner.supplyUsed = Math.max(0, owner.supplyUsed - (UNIT_KIND_META[unit.kind]?.supplyCost ?? 0));
    owner.ownedUnitCount = Math.max(0, owner.ownedUnitCount - 1);
  }
  // A miner drops what it had aboard, for whoever gets there first.
  if (owner && unit.cargo > 0) dropWreckage(state, ctx, owner, unit.x, unit.y, unit.cargo, 0);
  const ref = bodyRefs.get(unit.id);
  if (ref) removeBody(phys, ref);
  bodyRefs.delete(unit.id);
  state.units.delete(unit.id);
  forgetUnit(ctx, unit.id);
}

/** Scrap the drone of this kind `id` will miss least: one that has no room to
 *  launch, else one carrying nothing, else the most hurt. Returns what it paid,
 *  or null with none to scrap. Those taken from a wreck pay nothing. */
export function scrapDrone(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
  id: string,
  kind: string,
): number | null {
  const ship = state.players.get(id);
  if (!ship || ship.hp <= 0) return null;
  let pick: Unit | null = null;
  let best = Infinity;
  for (const u of state.units.values()) {
    if (u.ownerId !== id || u.kind !== kind || u.wreckageId || u.hp <= 0) continue;
    const score = (u.grounded ? 0 : 4) + (u.hold > 0 || u.cargo > 0 ? 2 : 0) + u.hp / u.maxHp;
    if (score >= best) continue;
    best = score;
    pick = u;
  }
  if (!pick) return null;
  const refund = pick.captured ? 0 : Math.floor((UNIT_KIND_META[kind]?.cost ?? 0) * DRONE_SCRAP_SHARE * (pick.hp / pick.maxHp));
  ship.credits += refund;
  ship.invested = Math.max(0, ship.invested - refund);
  removeUnit(state, pick, bodyRefs, phys, ctx);
  return refund;
}

/** Drop every per-unit side-table entry for a unit leaving the world. */
export function forgetUnit(ctx: SimContext, id: string) {
  ctx.unitCooldownById.delete(id);
  ctx.bubbleHitAt.delete(id);
}

/** The `slotIndex` values held by `ownerId`'s units (orphans included,
 *  since they keep their dead owner's id until claimed). */
export function ownerSlotIndexes(state: ArenaState, ownerId: string): Set<number> {
  const taken = new Set<number>();
  for (const u of state.units.values()) {
    if (u.ownerId === ownerId) taken.add(u.slotIndex);
  }
  return taken;
}

/** Take (and mark taken) the lowest index not in `taken`. */
export function takeLowestFreeSlot(taken: Set<number>): number {
  let i = 0;
  while (taken.has(i)) i++;
  taken.add(i);
  return i;
}
