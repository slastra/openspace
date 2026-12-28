import { lengthOf } from "./math.js";
import { MODULE_RADIUS, PLAYER_CONTACT_RADIUS, isPirate } from "./constants.js";
import { isDerelict } from "./derelict.js";
import { UNIT_KIND_META } from "./kinds.js";
import { isKnownModuleKind } from "./modules.js";
import type { ArenaState, Asteroid, Player, Module, Unit } from "./schema.js";

/**
 * Anything in the world that has a position and HP. The simulation iterates
 * Combatants for collision and target acquisition without caring whether each
 * is a Player (human-controlled), a Unit (AI-controlled), or a Module
 * (a piece of a player's ship).
 */
export type Combatant = Player | Unit | Module;

/** Reserved `kind` value identifying a Player. Distinct from any unit kind. */
export const PLAYER_KIND = "player";

export function isPlayer(c: Combatant): c is Player {
  return c.kind === PLAYER_KIND;
}

export function isModule(c: Combatant): c is Module {
  return isKnownModuleKind(c.kind);
}

/**
 * Positive type guard for AI Units (excludes Players AND Modules). Used
 * by attribution paths that should only credit player-controlled targets.
 */
export function isUnit(c: Combatant): c is Unit {
  return !isPlayer(c) && !isModule(c);
}

/**
 * Units that take no part in combat: orphans (their owner died; floating loot
 * until the wreck is claimed) and drones docked inside their ship. Nothing
 * targets them, and stray shots and blasts pass them by.
 */
export function isInert(c: Combatant): boolean {
  return isUnit(c) && (c.wreckageId !== "" || c.docked);
}

/** All Combatants are tagged with a "team" — same team = friendly. */
export function teamOf(c: Combatant): string {
  return isPlayer(c) ? c.id : (c as Unit | Module).ownerId;
}

/** Whether somebody is playing this ship. */
export function isPilot(id: string): boolean {
  return !isPirate(id) && !isDerelict(id);
}

/** Whether two teams are on the same side. Every ship is a team of its own,
 *  but pirates all stick together, and pilots can ally. */
export function areAllies(state: ArenaState, a: string, b: string): boolean {
  if (a === b || (isPirate(a) && isPirate(b))) return true;
  const alliance = state.players.get(a)?.alliance;
  return !!alliance && state.players.get(b)?.alliance === alliance;
}

/** Whether two teams can't hurt each other: allies, and for a while those who
 *  have just parted. */
export function isSpared(state: ArenaState, a: string, b: string): boolean {
  if (areAllies(state, a, b)) return true;
  const truces = state.players.get(a)?.truces;
  return !!truces && truces.split(" ").includes(b);
}

/** The other pilots in `id`'s alliance. */
export function alliesOf(state: ArenaState, id: string): string[] {
  const alliance = state.players.get(id)?.alliance;
  if (!alliance) return [];
  const out: string[] = [];
  for (const p of state.players.values()) if (p.alliance === alliance && p.id !== id) out.push(p.id);
  return out;
}

export function contactRadiusOf(c: Combatant): number {
  if (isPlayer(c)) return PLAYER_CONTACT_RADIUS;
  if (isModule(c)) return MODULE_RADIUS;
  return UNIT_KIND_META[c.kind]?.contactRadius ?? 9;
}

/**
 * Spawn-invulnerability check. True when `c` is a player whose
 * `invulnerableUntil` window hasn't elapsed yet — the damage path
 * skips them entirely. Defensive on the field check so this is safe
 * against entities that may not carry the field in their schema
 * (Unit / Module default to undefined, which is < `now`).
 */
export function isInvulnerable(c: Combatant, now: number): boolean {
  return isPlayer(c) && c.invulnerableUntil > now;
}

/**
 * Apply damage to a combatant. Shield drains first; remaining damage hits HP.
 * Mutates `c`. Returns the amount actually absorbed (always equals `amount`
 * if positive, since HP is allowed to go below 0).
 */
export function applyDamage(c: Combatant, amount: number): number {
  if (amount <= 0) return 0;
  let remaining = amount;
  if (c.shield > 0) {
    const absorbed = Math.min(c.shield, remaining);
    c.shield -= absorbed;
    remaining -= absorbed;
  }
  if (remaining > 0) {
    // HP syncs as a whole number: under 1 would be alive here but dead to
    // every client.
    const left = c.hp - remaining;
    c.hp = left < 1 ? 0 : left;
  }
  return amount;
}

/**
 * Iterate every combatant in the world (players, AI units, modules).
 * Generator-style — every caller is `for ... of`, so we never allocate the
 * intermediate array. Hot path: called several times per server tick.
 */
export function* allCombatants(state: ArenaState): Generator<Combatant> {
  for (const p of state.players.values()) yield p;
  for (const u of state.units.values()) yield u;
  for (const s of state.modules.values()) yield s;
}

export function lookupCombatant(state: ArenaState, id: string): Combatant | null {
  return (
    state.players.get(id) ??
    state.units.get(id) ??
    state.modules.get(id) ??
    null
  );
}

/**
 * Find the nearest live asteroid within `radius` of (x, y). Used by miner
 * AI for target acquisition. Returns null if the field is empty within range.
 */
export function nearestAsteroid(
  state: ArenaState,
  x: number,
  y: number,
  radius: number,
): Asteroid | null {
  let best: Asteroid | null = null;
  let bestDist = radius;
  for (const a of state.asteroids.values()) {
    if (a.hp <= 0) continue;
    const d = lengthOf(a.x - x, a.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = a;
    }
  }
  return best;
}

/**
 * Find the nearest friendly combatant with hp < maxHp within `radius` of
 * (x, y). Used by repair drones for target acquisition. Skips the seeker
 * itself by id so a healer can't lock onto its own (full or partial) HP.
 */
export function nearestFriendlyDamaged(
  state: ArenaState,
  team: string,
  selfId: string,
  x: number,
  y: number,
  radius: number,
): Combatant | null {
  let best: Combatant | null = null;
  let bestDist = radius;
  for (const c of allCombatants(state)) {
    if (c.hp <= 0) continue;
    if (c.hp >= c.maxHp) continue;
    if (teamOf(c) !== team) continue;
    if (c.id === selfId) continue;
    if (isInert(c)) continue;
    const d = lengthOf(c.x - x, c.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Find the nearest enemy combatant within `radius` of (x, y). Returns null
 * if nothing in range. Callers pass the seeker's `team` so they're skipped.
 */
export function nearestEnemy(
  state: ArenaState,
  team: string,
  x: number,
  y: number,
  radius: number,
): Combatant | null {
  let best: Combatant | null = null;
  let bestDist = radius;
  for (const c of allCombatants(state)) {
    if (c.hp <= 0 || teamOf(c) === team) continue;
    if (isInert(c)) continue;
    const d = lengthOf(c.x - x, c.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}
