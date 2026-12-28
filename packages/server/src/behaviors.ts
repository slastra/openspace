import {
  ArenaState,
  Asteroid,
  Combatant,
  MAX_HULL_RADIUS,
  UNIT_KIND_META,
  Unit,
  UnitKindMeta,
  areAllies,
  isSpared,
  isDerelict,
  isInert,
  lookupCombatant,
  teamOf,
  lengthOf,
} from "@openspace/shared";
import {
  TickGrids,
  gridNearestAsteroid,
  gridNearestEnemy,
} from "./spatial.js";
import { inControlRange } from "./carrier.js";
import { mayAttack } from "./grudges.js";
import { isPatient, isSite, nearestWork, workRank } from "./repairs.js";

/**
 * What one unit kind goes after. That is all a behavior says: how a drone moves
 * once it has a target is the same for every kind (server/src/fronts.ts).
 */
export interface KindBehavior {
  acquireTarget(
    unit: Unit,
    state: ArenaState,
    meta: UnitKindMeta,
    grids: TickGrids,
  ): Combatant | null;
}

/**
 * Owner-designated focus target (combatant). When set, attack-kind
 * `acquireTarget` returns this directly — bypassing release/aggro radii
 * — so a click order pulls the swarm onto one target. Returns null when
 * unset, dead, inert, out of the ship's control range, or on the same team as the
 * unit (defense against self-team focus snuck through validation).
 */
function focusTargetFor(unit: Unit, state: ArenaState): Combatant | null {
  const owner = state.players.get(unit.ownerId);
  if (!owner || !owner.focusTargetId) return null;
  const t = lookupCombatant(state, owner.focusTargetId);
  if (!t || t.hp <= 0 || isInert(t)) return null;
  if (isSpared(state, teamOf(t), teamOf(unit)) || !inControlRange(owner, t)) return null;
  return t;
}

/**
 * Owner-designated focus asteroid (miners only). Same idea as
 * `focusTargetFor` but resolves into the asteroid map instead of the
 * combatant union.
 */
function focusAsteroidFor(unit: Unit, state: ArenaState): Asteroid | null {
  const owner = state.players.get(unit.ownerId);
  if (!owner || !owner.focusTargetId) return null;
  const a = state.asteroids.get(owner.focusTargetId);
  return a && a.hp > 0 && inControlRange(owner, a) ? a : null;
}

/** Attackers keep a target anywhere their ship controls: they launch at
 *  things well past their own release radius, and the ship is what limits
 *  them. Escorts never leave formation, so their own reach decides. */
function isHeld(unit: Unit, target: Combatant, state: ArenaState, meta: UnitKindMeta): boolean {
  const owner = state.players.get(unit.ownerId);
  if (meta.role === "attack" && owner) return inControlRange(owner, target);
  return lengthOf(target.x - unit.x, target.y - unit.y) <= meta.releaseRadius;
}

/** Whether a working drone's ship could launch it at `target` (`range` from
 *  the edge of its hull). A drone keeps such a target even beyond its own
 *  reach: dropping it would send it home, only to launch again. */
function shipReaches(unit: Unit, target: { x: number; y: number }, state: ArenaState, range: number): boolean {
  const ship = state.players.get(unit.ownerId);
  return !!ship && lengthOf(target.x - ship.x, target.y - ship.y) <= range + MAX_HULL_RADIUS;
}

/** Sticky nearest-enemy targeting — most attack kinds reuse this. */
export function defaultAcquireTarget(
  unit: Unit,
  state: ArenaState,
  meta: UnitKindMeta,
  grids: TickGrids,
): Combatant | null {
  // Player click-order: explicit focus beats auto-acquire and ignores
  // aggro/release radii. Falls through to sticky-nearest when the
  // owner has no focus or the focus is invalid for this unit's team.
  const focus = focusTargetFor(unit, state);
  if (focus && isDerelict(teamOf(focus))) {
    // Taking the derelict apart can wait while there is an enemy about.
    const notDerelict = (c: Combatant) => !isDerelict(teamOf(c));
    return gridNearestEnemy(state, grids.combatants, teamOf(unit), unit.x, unit.y, meta.aggroRadius, notDerelict) ?? focus;
  }
  if (focus) return focus;

  if (unit.targetId) {
    const t = lookupCombatant(state, unit.targetId);
    // isInert guard: a held target can dock, or be orphaned by its owner's
    // death. Projectiles pass through both, so the shooter would fire at a
    // ghost forever.
    if (
      t &&
      t.hp > 0 &&
      !isInert(t) &&
      mayAttack(state, teamOf(unit), teamOf(t)) &&
      isHeld(unit, t, state, meta)
    ) {
      return t;
    }
  }
  return gridNearestEnemy(state, grids.combatants, teamOf(unit), unit.x, unit.y, meta.aggroRadius);
}

/** Gunner, laser, rammer and shielder. */
const FIGHTER: KindBehavior = { acquireTarget: defaultAcquireTarget };

/**
 * Repair: locks onto the nearest damaged friendly within `repairRange` and
 * tethers a heal beam onto it from beside it (fronts.ts). With nothing hurt it
 * helps at building sites, and then at what its allies need.
 *
 * The HP is restored per tick by `runRepairs` in simulation.ts.
 */
const REPAIR_BEHAVIOR: KindBehavior = {
  acquireTarget(unit, state, meta, grids) {
    const range = meta.repairRange ?? 200;
    const held = unit.targetId ? lookupCombatant(state, unit.targetId) : null;
    const reachable =
      held &&
      held.hp > 0 &&
      !isInert(held) &&
      areAllies(state, teamOf(held), teamOf(unit)) &&
      (isPatient(state, held) || isSite(held)) &&
      (lengthOf(held.x - unit.x, held.y - unit.y) <= range * 1.2 || shipReaches(unit, held, state, range));
    const rank = reachable ? workRank(state, teamOf(unit), held) : Infinity;
    if (rank === 0) return held;
    const work = nearestWork(state, grids.combatants, teamOf(unit), unit.id, unit.x, unit.y, range);
    // See it through, unless something more pressing comes up.
    return reachable && (!work || rank <= workRank(state, teamOf(unit), work)) ? held : work;
  },
};

/**
 * Miner: ignores enemies and takes the nearest live asteroid, or the one its
 * pilot ordered. It is kept on `unit.targetId`; the mining itself goes by
 * distance (mining.ts).
 */
const MINER: KindBehavior = {
  acquireTarget(unit, state, meta, grids) {
    const range = meta.miningRange ?? meta.aggroRadius;
    // Player click-order: explicit focus on an asteroid beats nearest-
    // rock pick, with no range cap so miners pursue a far-edge target.
    const focus = focusAsteroidFor(unit, state);
    if (focus) return focus as unknown as Combatant;
    if (unit.targetId) {
      const held = state.asteroids.get(unit.targetId);
      if (held && held.hp > 0 && (lengthOf(held.x - unit.x, held.y - unit.y) <= range || shipReaches(unit, held, state, range))) {
        // Adapt to the Combatant return shape — the simulator only reads .id
        // off the result to assign targetId. nearestAsteroid + Asteroid both
        // have `id`, so reuse the same channel without widening the union.
        return held as unknown as Combatant;
      }
    }
    const found = gridNearestAsteroid(grids.asteroids, unit.x, unit.y, range);
    return (found as unknown as Combatant) ?? null;
  },
};

/**
 * To add a new kind:
 *   1. Add an entry to UNIT_KIND_META in shared/kinds.ts
 *   2. Say what it goes after here (usually FIGHTER)
 *   3. Say where it stands in POSTS, in fronts.ts
 *   4. Add a render fn in client/src/render/units.ts
 */
export const kindBehaviors: Record<string, KindBehavior> = {
  rammer: FIGHTER,
  miner: MINER,
  laser: FIGHTER,
  repair: REPAIR_BEHAVIOR,
  gunner: FIGHTER,
  shielder: FIGHTER,
};

/** Resolve behavior + meta together. Returns null if the kind is unknown. */
export function lookupKind(
  kind: string,
): { behavior: KindBehavior; meta: UnitKindMeta } | null {
  const behavior = kindBehaviors[kind];
  const meta = UNIT_KIND_META[kind];
  if (!behavior || !meta) return null;
  return { behavior, meta };
}
