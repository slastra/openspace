import { SUB_CORE_REACH } from "./constants.js";

/**
 * What a captured core can be made into. A broken one is picked out of a
 * wreck; repairing it settles its type and puts it on the ship as a sub core.
 * More broken ones dropped onto it raise its level.
 */
export const CORE_TYPES = ["bastion", "fury", "rift", "harvest"] as const;
export type CoreType = (typeof CORE_TYPES)[number];

export const MAX_CORE_LEVEL = 3;
/** How far (in cells) a sub core of this level reaches: where it lets modules
 *  be built, and what its bonus covers. One still being built has the first
 *  level's. */
export function subCoreReach(level = 1): number {
  return SUB_CORE_REACH[Math.max(1, Math.min(level, MAX_CORE_LEVEL)) - 1] ?? SUB_CORE_REACH[0];
}
/** HP a sub core gains with each level past the first. */
export const CORE_LEVEL_HP = 60;

export interface CoreTypeMeta {
  name: string;
  /** What it does, in two or three words. */
  perk: string;
  /** Strength by level, as a fraction. */
  bonus: readonly [number, number, number];
  /** Works on what is in its own circle, or on the whole ship. */
  scope: "circle" | "ship";
}

/** In bot duels between equal ships, 10% on either of the first two wins a
 *  little over half the time and 20% about 70%. Past that it decides fights. */
export const CORE_TYPE_META: Record<CoreType, CoreTypeMeta> = {
  /** Less damage taken. */
  bastion: { name: "Bastion", perk: "Takes less damage", bonus: [0.1, 0.15, 0.2], scope: "circle" },
  /** Turrets and cannons fire more often. */
  fury: { name: "Fury", perk: "Guns fire faster", bonus: [0.1, 0.15, 0.2], scope: "circle" },
  /** Weighs less: faster, nimbler, and a shorter jump cooldown (hullWeight). */
  rift: { name: "Rift", perk: "Lighter ship", bonus: [0.15, 0.25, 0.35], scope: "ship" },
  /** More minerals out of rocks and salvage. */
  harvest: { name: "Harvest", perk: "More minerals", bonus: [0.2, 0.35, 0.5], scope: "ship" },
};

export function isCoreType(type: unknown): type is CoreType {
  return typeof type === "string" && (CORE_TYPES as readonly string[]).includes(type);
}

/** A module as far as core bonuses go. `level` is 0 until it is built. */
export interface CorePart {
  core?: string;
  level?: number;
}

/** The best bonus of this type, for the cell `at` or for the ship. Several of
 *  a kind don't add up. */
export function coreBonus(
  modules: Iterable<CorePart & { gx?: number; gy?: number }>,
  type: CoreType,
  at?: { gx: number; gy: number },
): number {
  let best = 0;
  for (const m of modules) {
    if (m.core !== type || !m.level) continue;
    if (at && Math.hypot((m.gx ?? 0) - at.gx, (m.gy ?? 0) - at.gy) > subCoreReach(m.level)) continue;
    best = Math.max(best, CORE_TYPE_META[type].bonus[Math.min(m.level, MAX_CORE_LEVEL) - 1] ?? 0);
  }
  return best;
}
