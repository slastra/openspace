import { type ArenaState, areAllies, isSpared, isDerelict, isPirate, lookupCombatant, teamOf } from "@openspace/shared";
import type { SimContext } from "./simulation.js";

/**
 * Who may shoot at whom. Pilots are fair game to each other unless they are
 * allied, or were until a moment ago; no order overrides that. Pirates
 * mind their own business until a pilot hurts one; that one then holds a
 * grudge against that pilot for a while, and the pilot's allies may join in. Guns and drones that pick their own
 * targets leave a peaceful pirate alone, so a fight with one only starts when
 * a pilot orders it (or runs it over). The derelict is nobody's enemy, so it
 * too is only shot at on orders.
 */

/** How long a pirate stays angry after the last time it was hurt. */
const GRUDGE_MS = 25_000;

/** Whether `from` has no quarrel with `to`. */
function atPeace(state: ArenaState, from: string, to: string): boolean {
  if (isDerelict(from) || isDerelict(to)) return true;
  if (isPirate(from) === isPirate(to)) return false;
  const foes = state.players.get(isPirate(from) ? from : to)?.foes;
  if (!foes) return true;
  // A pirate only goes for who hurt it. Pilots stand up for their allies.
  return !foes.split(" ").some((id) => (isPirate(from) ? id === to : areAllies(state, id, from)));
}

/** The team a ship has been ordered to attack, if any. */
function orderedTeam(state: ArenaState, team: string): string {
  const id = state.players.get(team)?.focusTargetId;
  const target = id ? lookupCombatant(state, id) : undefined;
  return target ? teamOf(target) : "";
}

/** Whether anything of team `from` should attack or hurt anything of `to`. */
export function mayAttack(state: ArenaState, from: string, to: string): boolean {
  if (isSpared(state, from, to)) return false;
  return !atPeace(state, from, to) || orderedTeam(state, from) === to;
}

/** `attacker` hurt something of `victim`'s: a pirate remembers. */
export function provoke(state: ArenaState, ctx: SimContext, victim: string, attacker: string) {
  if (!isPirate(victim) || isPirate(attacker) || !state.players.has(attacker)) return;
  let grudges = ctx.grudges.get(victim);
  if (!grudges) ctx.grudges.set(victim, (grudges = new Map()));
  const isNew = !grudges.has(attacker);
  grudges.set(attacker, state.serverTime + GRUDGE_MS);
  if (isNew) writeFoes(state, victim, grudges);
}

/** Let old grudges go, and those against pilots who died or left. */
export function coolGrudges(state: ArenaState, ctx: SimContext) {
  for (const [pirate, grudges] of ctx.grudges) {
    let changed = false;
    for (const [pilot, until] of grudges) {
      const p = state.players.get(pilot);
      if (p && p.hp > 0 && state.serverTime < until) continue;
      grudges.delete(pilot);
      changed = true;
    }
    if (changed) writeFoes(state, pirate, grudges);
    if (grudges.size === 0 || !state.players.has(pirate)) ctx.grudges.delete(pirate);
  }
}

function writeFoes(state: ArenaState, pirate: string, grudges: Map<string, number>) {
  const ship = state.players.get(pirate);
  if (ship) ship.foes = [...grudges.keys()].join(" ");
}
