import {
  ArenaState,
  DRONE_SCRAP_SHARE,
  FINE_ORES,
  type Price,
  type Unit,
  UNIT_KIND_META,
  addOre,
  droneMaxHp,
  droneMaxShield,
  dronePrice,
  fleetLevel,
  fleetPrice,
  isFleetKind,
  payPrice,
  shortOf,
  withFleetLevel,
} from "@openspace/shared";
import { cargoOf } from "./carrier.js";
import type { SimContext } from "./context.js";
import { BodyRef, PhysicsWorld, removeBody } from "./physics.js";
import { dropWreckage, sizeWreck } from "./wreckage.js";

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
  if (owner && unit.cargo > 0) {
    const had = cargoOf(unit);
    const wreck = dropWreckage(state, ctx, owner, unit.x, unit.y, had.gold, 0);
    for (const ore of FINE_ORES) addOre(wreck, ore, had[ore]);
    sizeWreck(wreck);
  }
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
): Price | null {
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
  // The same share of its ore as of its gold. One taken from a wreck was free.
  const share = pick.captured ? 0 : DRONE_SCRAP_SHARE * (pick.hp / pick.maxHp);
  const price = dronePrice(kind);
  const back = { gold: Math.floor(price.gold * share), ore: price.ore, amount: Math.floor(price.amount * share) };
  ship.credits += back.gold;
  if (back.ore) addOre(ship, back.ore, back.amount);
  ship.invested = Math.max(0, ship.invested - back.gold);
  removeUnit(state, pick, bodyRefs, phys, ctx);
  return back;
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

/** Make a drone what one of its kind is at a level. HP it gains comes on top
 *  of what it has; losing a level never kills it. */
export function fitDrone(unit: Unit, level: number) {
  const maxHp = droneMaxHp(unit.kind, level);
  const maxShield = droneMaxShield(unit.kind, level);
  if (unit.hp > 0) unit.hp = Math.max(1, Math.min(maxHp, unit.hp + Math.max(0, maxHp - unit.maxHp)));
  unit.maxHp = maxHp;
  unit.shield = Math.min(maxShield, unit.shield + Math.max(0, maxShield - unit.maxShield));
  unit.maxShield = maxShield;
  if (unit.level !== level) unit.level = level;
}

/** Pay for the next level of all of `id`'s drones of a kind. Those that are
 *  flying or aboard are of it at once, and so is every one bought or taken
 *  from a wreck after. Returns the new level, or null if it wasn't to be had. */
export function upgradeFleet(state: ArenaState, id: string, kind: string): number | null {
  const ship = state.players.get(id);
  if (!ship || ship.hp <= 0 || !isFleetKind(kind)) return null;
  const price = fleetPrice(ship.fleet, kind);
  if (!price || shortOf(ship, price) !== null) return null;
  payPrice(ship, price);
  ship.invested += price.gold;
  const level = fleetLevel(ship.fleet, kind) + 1;
  ship.fleet = withFleetLevel(ship.fleet, kind, level);
  for (const u of state.units.values()) {
    if (u.ownerId === id && u.kind === kind && u.wreckageId === "" && u.hp > 0) fitDrone(u, level);
  }
  return level;
}

