import { CORE_HEAL, CORE_TYPE_META, CORE_TYPES, type HullCell, isCoreType, looseModules, MAX_CORE_LEVEL, MAX_SUB_CORES, moduleWorth, UNIT_KIND_META } from "@openspace/shared";
import { costOf } from "./build-notes.js";
import { coreEffect } from "./core-notes.js";
import type { Module } from "./entities/modules.js";
import type { LocalPlayer } from "./entities/players.js";
import type { CoreUses } from "./hud/hudState.svelte.js";

/** What the ship and its drones cost, in minerals. */
export function shipValue(hull: readonly Module[], drones: Record<string, number>): number {
  let value = 0;
  for (const m of hull) value += moduleWorth(m);
  for (const [kind, n] of Object.entries(drones)) value += n * (UNIT_KIND_META[kind]?.cost ?? 0);
  return value;
}

/** A wreck worth no more than this is one lost miner's cargo. */
export const MINER_LOAD = UNIT_KIND_META.miner?.cargo ?? 0;


/** Whether losing `m` would cut other modules off from the core. */
export function holdsOthers(m: Module, hull: readonly Module[]): boolean {
  return looseModules(hull.filter((other) => other !== m)).length > 0;
}

/** Whether the broken core aboard could go onto this one. */
export function canUpgrade(m: Module): boolean {
  return m.kind === "subcore" && m.level > 0 && m.level < MAX_CORE_LEVEL && m.upgradesAt <= 0;
}

/** What the core aboard could be used for right now. */
export function coreUses(ship: LocalPlayer, hull: readonly Module[]): CoreUses {
  const cores = hull.filter((m) => m.kind === "subcore");
  const full = cores.length >= MAX_SUB_CORES;
  const raisable = cores.filter(canUpgrade);
  const only = raisable.length === 1 ? raisable[0] : undefined;
  let missing = ship.maxHp - ship.hp;
  for (const m of hull) if (m.finished) missing += Math.max(0, m.maxHp - m.hp);
  return {
    place: full ? "limit" : ship.credits < costOf("subcore") ? "credits" : "ok",
    short: Math.max(0, costOf("subcore") - Math.floor(ship.credits)),
    placed: cores.length,
    upgradable: raisable.length,
    upgrade: only && isCoreType(only.core) ? `${CORE_TYPE_META[only.core].name}: ${coreEffect(only.core, only.level + 1)}` : "",
    raises: only?.core ?? "",
    spare: CORE_TYPES.filter((type) => CORE_TYPE_META[type].scope === "ship" && cores.some((m) => m.core === type)),
    // In tens, so it doesn't flicker as repairs go on.
    mends: Math.min(CORE_HEAL, Math.ceil(missing / 10) * 10),
  };
}

/** What would come off with the sub core on this cell, if there is one. */
export function dependents(hull: readonly Module[], cell: HullCell): Module[] {
  const core = hull.find((m) => m.kind === "subcore" && m.gx === cell.gx && m.gy === cell.gy);
  return core ? looseModules(hull.filter((m) => m !== core)) : [];
}
