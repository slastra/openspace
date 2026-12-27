import {
  type ArenaState,
  type Combatant,
  type Module,
  MODULE_KIND_META,
  SHIELD_FILL_SECONDS,
  SHIELD_REACH,
  TICK_DT,
  UNDER_FIRE_HEALING,
  UNIT_KIND_META,
  alliesOf,
  areAllies,
  isInert,
  isUnit,
  lookupCombatant,
  modulePower,
  repairCost,
  teamOf,
} from "@openspace/shared";
import { canMend, helpBuild, isPaidRepair, isSite } from "./repairs.js";
import { type SimContext, hullOf } from "./simulation.js";

/** What keeps a ship whole: shield generators, medbays and repair drones. */

/** Everything living of `team` and its allies within `radius`. */
function forEachFriendInRadius(
  state: ArenaState,
  ctx: SimContext,
  team: string,
  x: number,
  y: number,
  radius: number,
  cb: (c: Combatant) => void,
) {
  // One scan each: the grid passes over whole cells of any other team.
  for (const side of [team, ...alliesOf(state, team)]) {
    ctx.grids.combatants.forEachSameTeamInRadius(side, x, y, radius, (c) => {
      if (c.hp > 0 && teamOf(c) === side && (c.x - x) ** 2 + (c.y - y) ** 2 <= radius * radius) cb(c);
    });
  }
}

/** Fill the shields around every generator on a ship that isn't being hit. */
export function runShieldGenerators(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    const capacity = (MODULE_KIND_META[s.kind]?.shieldCapacity ?? 0) * modulePower(s);
    if (capacity <= 0 || s.hp <= 0 || s.completesAt > 0) continue;
    if (ctx.tickIndex < (ctx.underFireUntil.get(s.ownerId) ?? 0)) continue;
    const ship = state.players.get(s.ownerId);
    if (!ship || ship.hp <= 0) continue;
    const fill = (c: Combatant) => {
      if (c.maxShield < capacity) c.maxShield = capacity;
      if (c.shield < capacity) c.shield = Math.min(capacity, c.shield + (capacity / SHIELD_FILL_SECONDS) * TICK_DT);
    };
    if (Math.hypot(s.gx, s.gy) <= SHIELD_REACH) fill(ship);
    for (const m of hullOf(ctx, s.ownerId).modules) {
      if (m.hp > 0 && m.completesAt <= 0 && Math.hypot(m.gx - s.gx, m.gy - s.gy) <= SHIELD_REACH) fill(m);
    }
  }
}

/** How well something heals right now: badly, for a ship under fire. */
function healingShare(c: Combatant, ctx: SimContext): number {
  if (isUnit(c)) return 1;
  return ctx.tickIndex < (ctx.underFireUntil.get(teamOf(c)) ?? 0) ? UNDER_FIRE_HEALING : 1;
}

/** Heal something by up to `amount`. Work on a pilot's modules is paid for as
 *  it goes, and stops when the minerals run out. The core and drones are free,
 *  so nobody is stuck for lack of them, and so are pirates. */
function mend(state: ArenaState, ctx: SimContext, c: Combatant, amount: number) {
  const hp = Math.min(c.maxHp - c.hp, amount * healingShare(c, ctx));
  if (hp <= 0) return;
  if (isPaidRepair(c)) {
    const owner = state.players.get(teamOf(c));
    if (!owner || !canMend(state, c)) return;
    let owed = (ctx.repairDebt.get(owner.id) ?? 0) + repairCost(c, hp);
    if (owed >= 1) {
      const due = Math.min(owner.credits - owner.repairReserve, Math.floor(owed));
      owner.credits -= due;
      owed -= due;
    }
    ctx.repairDebt.set(owner.id, owed);
  }
  c.hp += hp;
}

/**
 * Per-tick medbay heal aura. For every module with `healHps + healRange`
 * set, restore that HPS to every friendly Combatant (player ship, unit,
 * module) within range. Uses the spatial grid for the candidate scan
 * so the inner cost is local-density × #medbays. Heals stack with repair
 * drones on the same target — both share the standard `c.hp += amount`
 * path with maxHp clamp.
 */
export function runMedbays(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    if (s.hp <= 0 || s.completesAt > 0) continue;
    const meta = MODULE_KIND_META[s.kind];
    const hps = meta?.healHps ?? 0;
    const range = meta?.healRange ?? 0;
    if (hps <= 0 || range <= 0) continue;
    const heal = hps * modulePower(s) * TICK_DT;
    forEachFriendInRadius(state, ctx, s.ownerId, s.x, s.y, range, (c) => {
      if (c.hp < c.maxHp) mend(state, ctx, c, heal);
    });
  }
}

/** Help with building is added up this often: each time, clients are told the
 *  new end. */
const BUILD_HELP_TICKS = 5;

/**
 * Per-tick repair pass. For every unit with `repairHps + repairRange` set
 * and a friendly target in range, restore `repairHps * TICK_DT` HP capped
 * at maxHp. Multiple repair drones on one target stack linearly. Includes
 * modules — `lookupCombatant` walks players + units + modules so
 * walls damaged in a fight can be patched up by the same drone that heals
 * units. At a building site they also bring the end nearer.
 */
export function runRepairs(state: ArenaState, ctx: SimContext) {
  const helping = ctx.tickIndex % BUILD_HELP_TICKS === 0;
  const helpers = new Map<Module, number>();
  for (const unit of state.units.values()) {
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    if (!unit.targetId) continue;
    const meta = UNIT_KIND_META[unit.kind];
    const hps = meta?.repairHps ?? 0;
    const range = meta?.repairRange ?? 0;
    if (hps <= 0 || range <= 0) continue;
    const target = lookupCombatant(state, unit.targetId);
    if (!target) continue;
    if (target.hp <= 0 || !areAllies(state, teamOf(target), teamOf(unit))) continue;
    const site = helping && isSite(target) ? target : null;
    if (target.hp >= target.maxHp && !site) continue;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    if (dx * dx + dy * dy > range * range) continue;
    mend(state, ctx, target, hps * TICK_DT);
    if (site) helpers.set(site, (helpers.get(site) ?? 0) + 1);
  }
  for (const [site, drones] of helpers) {
    helpBuild(site, drones * healingShare(site, ctx), BUILD_HELP_TICKS * TICK_DT);
  }
}

