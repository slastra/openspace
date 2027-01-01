import {
  ArenaState,
  cellToWorld,
  CORE_HEAL,
  CORE_LEVEL_HP,
  coreLevelPrice,
  FACINGS,
  fleetOf,
  hullRadius,
  hullWeight,
  isFixedGun,
  MAX_CORE_LEVEL,
  type Module,
  MODULE_KIND_META,
  moduleLevel,
  moduleMaxHp,
  type Player,
  TICK_DT,
  upgradeSeconds,
  upgradePrice,
  shortOf,
  payPrice,
  CORE_RESEARCH_SECONDS,
} from "@openspace/shared";
import { type Hull, hullOf, type SimContext } from "./context.js";
import { BodyRef, PhysicsWorld, removeBody } from "./physics.js";
import { buildHpPerSecond } from "./repairs.js";

/** A ship's parts: putting them up, improving them, turning them, using a
 *  core, and taking them off again. */

export function rebuildHulls(state: ArenaState, hulls: Map<string, Hull>) {
  hulls.clear();
  for (const m of state.modules.values()) {
    const hull = hulls.get(m.ownerId);
    if (hull) hull.modules.push(m);
    else hulls.set(m.ownerId, { modules: [m], weight: 0, radius: 0, fleet: 0 });
  }
  for (const hull of hulls.values()) {
    hull.weight = hullWeight(hull.modules);
    hull.radius = hullRadius(hull.modules);
    hull.fleet = fleetOf(hull.modules);
  }
}

/** Put a module at its cell of its ship, in world coordinates. */
export function positionModule(m: Module, ship: Player) {
  const p = cellToWorld(ship, m.gx, m.gy);
  m.x = p.x;
  m.y = p.y;
}

/**
 * Construction. An unfinished module (completesAt > 0) gains HP at the
 * rate that takes it from MODULE_BUILD_START_HP_FRAC to full over its
 * build time; damage taken along the way stays taken. At completesAt it is
 * finished: it starts working and adds its supply to the owner's cap.
 */
export function advanceConstruction(state: ArenaState) {
  const now = state.serverTime;
  for (const s of state.modules.values()) {
    if (s.hp <= 0) continue;
    if (s.upgradesAt > 0 && now >= s.upgradesAt) {
      if (s.kind === "subcore") raiseCore(s);
      else setModuleLevel(s, moduleLevel(s) + 1);
    }
    if (s.completesAt <= 0) continue;
    const meta = MODULE_KIND_META[s.kind];
    if (meta && meta.buildSeconds > 0) {
      const perTick = buildHpPerSecond(s) * TICK_DT;
      s.hp = Math.min(s.maxHp, s.hp + perTick);
      // Rounding leaves an undamaged module a sliver short of full.
      if (now >= s.completesAt && s.maxHp - s.hp < perTick * 2) s.hp = s.maxHp;
    }
    if (!meta || meta.buildSeconds <= 0 || now >= s.completesAt) completeModule(state, s);
  }
}

function completeModule(state: ArenaState, s: Module) {
  s.completesAt = 0;
  const meta = MODULE_KIND_META[s.kind];
  if (s.core) s.level = 1;
  if (!meta || meta.supplyContribution <= 0) return;
  const owner = state.players.get(s.ownerId);
  if (owner) owner.supplyCap += meta.supplyContribution;
}

/** Raise a module to `level`: the HP it gains comes on top of what it has. */
export function setModuleLevel(m: Module, level: number) {
  const maxHp = moduleMaxHp(m.kind, level);
  m.hp += maxHp - m.maxHp;
  m.maxHp = maxHp;
  m.level = level;
  m.upgradesAt = 0;
}

/** Pay for the next level of one of `id`'s modules. */
export function upgradeModule(state: ArenaState, id: string, moduleId: string): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !m || m.ownerId !== id || m.hp <= 0) return false;
  const price = upgradePrice(m);
  if (price === null || m.completesAt > 0 || m.upgradesAt > 0 || shortOf(ship, price) !== null) return false;
  payPrice(ship, price);
  ship.invested += price.gold;
  m.upgradesAt = state.serverTime + upgradeSeconds(m) * 1000;
  return true;
}

/** Point one of `id`'s cannons to another side of the ship. It has to load
 *  again after, so turning it in a fight costs a shot. */
export function turnGun(state: ArenaState, ctx: SimContext, id: string, moduleId: string, facing: number): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !m || m.ownerId !== id || m.hp <= 0) return false;
  if (!isFixedGun(m.kind) || !isFacing(facing) || m.facing === facing) return false;
  m.facing = facing;
  ctx.moduleCooldownById.set(m.id, MODULE_KIND_META[m.kind]!.abilityCooldownSeconds ?? 0);
  return true;
}

export function isFacing(value: number | undefined): value is number {
  return Number.isInteger(value) && value! >= 0 && value! < FACINGS;
}

/**
 * Take a module off its ship: collider, side tables, and the supply a
 * finished one was adding. Drones over a lowered cap are
 * grounded, not lost (see carrier.ts).
 */
export function removeModule(
  state: ArenaState,
  m: Module,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  const owner = state.players.get(m.ownerId);
  const supply = MODULE_KIND_META[m.kind]?.supplyContribution ?? 0;
  if (owner && m.completesAt <= 0) owner.supplyCap = Math.max(0, owner.supplyCap - supply);
  const ref = bodyRefs.get(m.id);
  if (ref) removeBody(phys, ref);
  bodyRefs.delete(m.id);
  state.modules.delete(m.id);
  ctx.moduleCooldownById.delete(m.id);
  ctx.lastAttackerByVictim.delete(m.id);
}

/** A sub core's next level, in: tougher, and its drones a level better
 *  (`syncFleets` sees to those on the next tick). */
function raiseCore(m: Module) {
  m.upgradesAt = 0;
  if (m.level >= MAX_CORE_LEVEL) return;
  m.level++;
  m.maxHp += CORE_LEVEL_HP;
  m.hp += CORE_LEVEL_HP;
}

/** Drop the broken core `id` has aboard onto one of their sub cores. The
 *  level takes CORE_RESEARCH_SECONDS to come, and is lost with the core if
 *  that is broken first. */
export function upgradeCore(state: ArenaState, id: string, moduleId: string): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !ship.hasCore || !m || m.ownerId !== id || m.hp <= 0) return false;
  if (m.kind !== "subcore" || m.level < 1 || m.level >= MAX_CORE_LEVEL || m.upgradesAt > 0) return false;
  const price = coreLevelPrice(m.core);
  if (shortOf(ship, price) !== null) return false;
  payPrice(ship, price);
  ship.hasCore = false;
  m.upgradesAt = state.serverTime + CORE_RESEARCH_SECONDS * 1000;
  return true;
}

/** Use up the core `id` has aboard to heal the ship by CORE_HEAL, everything
 *  hurt getting its share. False, and the core is kept, when there is none or
 *  nothing to heal. */
export function useCore(state: ArenaState, ctx: SimContext, id: string): boolean {
  const ship = state.players.get(id);
  if (!ship || ship.hp <= 0 || !ship.hasCore) return false;
  const hurt = hullOf(ctx, id).modules.filter((m) => m.hp > 0 && m.completesAt <= 0 && m.hp < m.maxHp);
  if (hurt.length === 0 && ship.hp >= ship.maxHp) return false;
  ship.hasCore = false;
  let missing = ship.maxHp - ship.hp;
  for (const m of hurt) missing += m.maxHp - m.hp;
  const share = Math.min(1, CORE_HEAL / missing);
  ship.hp += (ship.maxHp - ship.hp) * share;
  for (const m of hurt) m.hp += (m.maxHp - m.hp) * share;
  return true;
}
