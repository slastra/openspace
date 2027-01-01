import { UNIT_KIND_META } from "./kinds.js";
import { levelHp, levelPower } from "./modules.js";
import { type OreStore, type Price, addOre, oreFor } from "./ores.js";

/**
 * Levels for drones. A part is raised one at a time; drones come and go too
 * fast for that, so a pilot raises a kind, and every drone of it they have or
 * get is of that level. It goes with the ship.
 */

/** The kinds that have levels: those whose system has an ore. */
export const FLEET_KINDS = ["gunner", "laser", "repair", "shielder"] as const;
export type FleetKind = (typeof FLEET_KINDS)[number];
export const MAX_FLEET_LEVEL = 3;

export function isFleetKind(kind: string): kind is FleetKind {
  return (FLEET_KINDS as readonly string[]).includes(kind);
}

/** A pilot's levels are kept as one number, two bits to a kind. The level of
 *  a kind in it, 1 to MAX_FLEET_LEVEL: always 1 for a kind that has none. */
export function fleetLevel(fleet: number, kind: string): number {
  const n = (FLEET_KINDS as readonly string[]).indexOf(kind);
  return n < 0 ? 1 : Math.min(MAX_FLEET_LEVEL, ((fleet >> (n * 2)) & 3) + 1);
}

export function withFleetLevel(fleet: number, kind: FleetKind, level: number): number {
  const shift = FLEET_KINDS.indexOf(kind) * 2;
  return (fleet & ~(3 << shift)) | ((Math.max(1, Math.min(MAX_FLEET_LEVEL, level)) - 1) << shift);
}

/** What levels 2 and 3 of a kind cost: the dearest things there are to buy. */
const FLEET_PRICE = [
  { gold: 150, amount: 120 },
  { gold: 400, amount: 360 },
] as const;

/** What the next level of a kind costs, or null if there isn't one. */
export function fleetPrice(fleet: number, kind: string): Price | null {
  if (!isFleetKind(kind)) return null;
  const next = FLEET_PRICE[fleetLevel(fleet, kind) - 1];
  return next ? { gold: next.gold, ore: oreFor(kind), amount: next.amount } : null;
}

/** How much more a drone of a level does (damage, mending, shield). */
export function dronePower(level: number): number {
  return levelPower(level);
}

export function droneMaxHp(kind: string, level: number): number {
  return Math.round((UNIT_KIND_META[kind]?.maxHp ?? 0) * levelHp(level));
}

export function droneMaxShield(kind: string, level: number): number {
  return Math.round((UNIT_KIND_META[kind]?.maxShield ?? 0) * levelPower(level));
}

/** Share of the ore put into a pilot's levels that their wreck keeps. */
const FLEET_SALVAGE_SHARE = 0.5;

/** Put into a store the ore a wreck gets for the levels that went down. */
export function salvageFleet(fleet: number, into: OreStore) {
  for (const kind of FLEET_KINDS) {
    const ore = oreFor(kind);
    const paid = FLEET_PRICE.slice(0, fleetLevel(fleet, kind) - 1).reduce((sum, p) => sum + p.amount, 0);
    if (ore && paid > 0) addOre(into, ore, Math.floor(paid * FLEET_SALVAGE_SHARE));
  }
}
