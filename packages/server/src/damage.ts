import {
  applyDamage,
  ArenaState,
  COLLISION_DAMAGE_MAX,
  COLLISION_DAMAGE_MIN,
  COLLISION_DAMAGE_PER_SPEED,
  Combatant,
  coreBonus,
  isDerelict,
  isInert,
  isInvulnerable,
  isModule,
  isPlayer,
  isUnit,
  lengthOf,
  lookupCombatant,
  teamOf,
  UNDER_FIRE_TICKS,
} from "@openspace/shared";
import { shelter } from "./bubbles.js";
import { isLateHome } from "./carrier.js";
import { hullOf, type SimContext } from "./context.js";
import { mayAttack, provoke } from "./grudges.js";
import { BodyRef, bodyVelocity, drainContacts, PhysicsWorld, WALL_ENTITY_ID } from "./physics.js";

/** Hurting things: what a hit does, and what touching costs. */

/**
 * Drain Rapier's contact events from the just-stepped world. We only care
 * about `started` (contact begin):
 *   - Wall contact → instakill the combatant (drain shield, zero HP).
 *   - Asteroid contact → static rock takes nothing; the moving combatant
 *     eats damage scaled to its impact speed.
 *   - Cross-team combatant contact → both sides take damage scaled by
 *     their RELATIVE speed (head-on collisions hurt more than glancing taps).
 *
 * Mining is handled per-tick by `mineAsteroids` (proximity-based) — asteroid
 * contact events are purely for impact damage now.
 *
 * Rapier's solver pushes overlapping bodies apart, so sustained pressure
 * produces repeated begin events as they re-contact, throttling damage.
 */
export function resolveCollisions(
  state: ArenaState,
  phys: PhysicsWorld,
  bodyRefs: Map<string, BodyRef>,
  ctx: SimContext,
) {
  const { lastAttackerByVictim } = ctx;
  drainContacts(phys, (idA, idB, started) => {
    if (!started) return;
    const aIsWall = idA === WALL_ENTITY_ID;
    const bIsWall = idB === WALL_ENTITY_ID;
    if (aIsWall && bIsWall) return;
    if (aIsWall || bIsWall) {
      const victim = lookupCombatant(state, aIsWall ? idB : idA);
      // Whatever touches the edge is destroyed: a drone, one module, or the
      // whole ship if it's the core. Spawn protection covers all of it.
      if (victim && victim.hp > 0 && !isProtected(state, victim)) {
        victim.shield = 0;
        victim.hp = 0;
        // The wall is environmental: no attacker, so no bounty or kill.
        lastAttackerByVictim.delete(victim.id);
        if (isPlayer(victim)) ctx.edgeDeaths.add(victim.id);
      }
      return;
    }

    // A drone late home flies through things, and isn't hurt by them.
    const ua = state.units.get(idA);
    const ub = state.units.get(idB);
    if ((ua && isLateHome(ua)) || (ub && isLateHome(ub))) return;

    // Asteroid contact: rock takes no damage, but the moving combatant
    // does, scaled by its own impact speed.
    const aIsAsteroid = state.asteroids.has(idA);
    const bIsAsteroid = state.asteroids.has(idB);
    if (aIsAsteroid && bIsAsteroid) return;
    if (aIsAsteroid || bIsAsteroid) {
      // Ships fly over chunks of salvage, and drones bump them all the time.
      if (state.asteroids.get(aIsAsteroid ? idA : idB)?.salvage) return;
      const victim = lookupCombatant(state, aIsAsteroid ? idB : idA);
      if (!victim || victim.hp <= 0) return;
      if (!isUnit(victim)) return; // ships: see hitRock
      const ref = bodyRefs.get(victim.id);
      if (!ref) return;
      const v = bodyVelocity(ref.body);
      const speed = lengthOf(v.x, v.y);
      applyDamage(victim, impactDamage(speed));
      return;
    }

    const a = lookupCombatant(state, idA);
    const b = lookupCombatant(state, idB);
    if (!a || !b) return;
    if (!mayAttack(state, teamOf(a), teamOf(b)) && !mayAttack(state, teamOf(b), teamOf(a))) return;
    // Two ships: `separateShips` saw to that, once for the whole hull.
    if (!isUnit(a) && !isUnit(b)) return;
    if (a.hp <= 0 || b.hp <= 0) return;
    // Orphans (wreckage swarm) are inert — bodies still bump physically
    // (Rapier already resolved separation), but no damage is exchanged.
    if (isInert(a) || isInert(b)) return;
    // Working around the derelict, drones brush against it all the time.
    if ((isDerelict(teamOf(a)) && b.kind !== "rammer") || (isDerelict(teamOf(b)) && a.kind !== "rammer")) return;
    const refA = bodyRefs.get(a.id);
    const refB = bodyRefs.get(b.id);
    if (!refA || !refB) return;
    const va = bodyVelocity(refA.body);
    const vb = bodyVelocity(refB.body);
    const relSpeed = lengthOf(va.x - vb.x, va.y - vb.y);
    const dmg = impactDamage(relSpeed);
    damage(a, dmg, teamOf(b), ctx, state);
    damage(b, dmg, teamOf(a), ctx, state);
    // Rammers carry a payload — any cross-team contact detonates them. The
    // existing `runExplosions` pass picks up the dead rammer this same tick
    // and applies its `explodeRadius`/`explodeDamage` AOE (with chain
    // reactions). The client visual auto-fires from the death event.
    if (isUnit(a) && a.kind === "rammer") {
      a.shield = 0;
      a.hp = 0;
    }
    if (isUnit(b) && b.kind === "rammer") {
      b.shield = 0;
      b.hp = 0;
    }
    // Cross-team contact: each combatant's attacker is the other side's team.
    if (isPlayer(a)) lastAttackerByVictim.set(a.id, teamOf(b));
    if (isPlayer(b)) lastAttackerByVictim.set(b.id, teamOf(a));
  });
}

/** What gets through to a pirate that a Warden shields. */
export const WARD_LETS = 0.35;

/**
 * Apply damage and credit the kill: any player victim records `attackerId`
 * as their most-recent attacker so cullAndRespawn can pay the bounty.
 * Non-player victims (units, modules) skip attribution since they
 * don't pay bounties.
 */
export function damage(
  victim: Combatant,
  amount: number,
  attackerId: string | undefined,
  ctx: SimContext,
  state: ArenaState,
  /** Whether a pirate takes it personally. */
  provokes = true,
  /** A hull and not a shot: no bubble stops that. */
  solid = false,
) {
  // Spawn invulnerability — fresh / just-respawned ships fully ignore
  // incoming damage for SPAWN_INVULN_MS. We also skip attribution so a
  // hit that landed during invuln doesn't queue up a stale "killed by"
  // record for the next time they actually die.
  if (isProtected(state, victim)) return;
  if (attackerId && provokes) provoke(state, ctx, teamOf(victim), attackerId);
  // A shielder's bubble over it takes the hit first, and what it stops never
  // reached the ship.
  const left = solid ? amount : shelter(state, ctx, victim, amount);
  if (left <= 0) return;
  const warded = !solid && state.players.get(teamOf(victim))?.ward ? WARD_LETS : 1;
  applyDamage(victim, left * warded * (1 - armorBonus(victim, ctx)));
  if (attackerId && !isUnit(victim)) ctx.underFireUntil.set(teamOf(victim), ctx.tickIndex + UNDER_FIRE_TICKS);
  // Players track for the kill toast, modules for the kill bounty.
  if (attackerId && (isPlayer(victim) || isModule(victim))) {
    ctx.lastAttackerByVictim.set(victim.id, attackerId);
  }
}

/** The share of a hit that a Bastion core near this part of the ship takes. */
export function armorBonus(victim: Combatant, ctx: SimContext): number {
  if (isUnit(victim)) return 0;
  const at = isModule(victim) ? victim : { gx: 0, gy: 0 };
  return coreBonus(hullOf(ctx, teamOf(victim)).modules, "bastion", at);
}

/** Spawn protection covers a ship's modules along with its core. */
function isProtected(state: ArenaState, c: Combatant): boolean {
  const ship = isModule(c) ? state.players.get(c.ownerId) : c;
  return ship !== undefined && isInvulnerable(ship, state.serverTime);
}

/** Map an impact speed to HP damage, clamped between MIN and MAX. */
function impactDamage(speed: number): number {
  const raw = speed * COLLISION_DAMAGE_PER_SPEED;
  if (raw < COLLISION_DAMAGE_MIN) return COLLISION_DAMAGE_MIN;
  if (raw > COLLISION_DAMAGE_MAX) return COLLISION_DAMAGE_MAX;
  return raw;
}
