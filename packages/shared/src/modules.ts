import { MAX_SUB_CORES } from "./constants.js";

/**
 * Per-kind stats for the modules a player builds onto their ship. Mirrors
 * the unit-kind pattern (`UNIT_KIND_META`): a new kind is an entry here plus
 * a drawing in client/src/render/modules.ts. Every module is a ball filling
 * one cell of the hull grid (see hull.ts).
 */
export interface ModuleKindMeta {
  /** Mineral cost charged on placement. */
  cost: number;
  /** Starting HP. Damage flows through the standard `applyDamage` path. */
  hp: number;
  /** Slows the ship's flight and turning (see movement.ts). Counts from the
   *  moment the module is placed. Negative for engines, which carry that
   *  much of the rest of the hull. */
  weight: number;
  /** Supply this module adds to its owner's cap once construction completes. */
  supplyContribution: number;
  /** Set on modules that launch and dock drones: ms between two launches
   *  from one of them. The core has its own, slower one (carrier.ts). */
  launchIntervalMs?: number;
  /** Seconds from placement until the module is finished. Until then it
   *  does nothing (no firing, healing or supply) and its HP climbs from
   *  MODULE_BUILD_START_HP_FRAC of max. It does hold the hull together. */
  buildSeconds: number;
  /** Credits paid to the enemy player who destroys it (scaled by build
   *  progress while it is unfinished). */
  killBounty: number;
  /** Firing range in world units (weapon modules only). */
  abilityRange?: number;
  /** Damage per shot (weapon modules only). */
  abilityDamage?: number;
  /** Cooldown between shots in seconds (weapon modules only). */
  abilityCooldownSeconds?: number;
  /** Placed from a captured core instead of being bought. */
  captured?: boolean;
  /** Its shot at a drone also hurts the drones within this distance. */
  burstRadius?: number;
  /** Set on guns fixed to the hull: they fire a shell at this speed instead
   *  of an instant beam, and only at targets ahead of the bow. */
  shellSpeed?: number;
  /** Half-angle (radians) off the bow a fixed gun can still hit. */
  fireArc?: number;
  /** Cap on this kind per ship. Omitted = as many as fit. */
  maxPerPlayer?: number;
  /** HP/sec restored to every friendly Combatant in `healRange`. Stacks with
   *  repair-drone heals on the same target up to maxHp. */
  healHps?: number;
  /** Aura radius (world units) over which `healHps` is applied. */
  healRange?: number;
}

/** Hull: the cheap, light piece that joins everything else to the core, and
 *  the room drones live in. */
export const HULL: ModuleKindMeta = {
  cost: 2,
  hp: 70,
  weight: 1,
  supplyContribution: 3,
  buildSeconds: 2,
  killBounty: 2,
};

/** Armor: tough and heavy. Put it where the shots come from. */
export const ARMOR: ModuleKindMeta = {
  cost: 6,
  hp: 280,
  weight: 4,
  supplyContribution: 0,
  buildSeconds: 4,
  killBounty: 6,
};

/** Turret: fires a hitscan laser at the nearest enemy in range that its own
 *  ship isn't in the way of (19 DPS). */
export const TURRET: ModuleKindMeta = {
  cost: 20,
  hp: 120,
  weight: 3,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 20,
  abilityRange: 440,
  abilityDamage: 14,
  abilityCooldownSeconds: 0.75,
  burstRadius: 90,
};

/** Cannon: heavy shells straight ahead, from beyond a turret's reach. The pilot aims it by turning the
 *  ship, and armor or anything else in the way takes the hit (28 DPS). */
export const CANNON: ModuleKindMeta = {
  cost: 20,
  hp: 150,
  weight: 5,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 20,
  abilityRange: 640,
  abilityDamage: 50,
  abilityCooldownSeconds: 1.8,
  shellSpeed: 760,
  fireArc: 0.3,
};

/** Engine: carries weight, so a big hull keeps its speed and its turning.
 *  Never makes a ship faster than a bare core. */
export const ENGINE: ModuleKindMeta = {
  cost: 10,
  hp: 70,
  weight: -14,
  supplyContribution: 0,
  buildSeconds: 8,
  killBounty: 10,
};

/** Bay: launches drones, twice as fast as the core does. Adds no room for
 *  them; that is what hull is for. */
export const BAY: ModuleKindMeta = {
  cost: 12,
  hp: 80,
  weight: 3,
  supplyContribution: 0,
  launchIntervalMs: 400,
  buildSeconds: 10,
  killBounty: 12,
};

/** Medbay: heals every friendly thing in range, the ship's own modules
 *  included. Two per ship, so healing can't outpace a focused attack. */
export const MEDBAY: ModuleKindMeta = {
  cost: 16,
  hp: 80,
  weight: 3,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 16,
  maxPerPlayer: 2,
  healHps: 8,
  healRange: 200,
};

/** Sub core: modules can be built around it as they can around the core, so it
 *  is how a ship outgrows its first circle. Whatever only it reaches comes
 *  off when it goes. A pilot can't buy one: placing it takes a captured core
 *  (`Player.hasCore`). Its cost is what it is worth in salvage and scrap, and
 *  what pirates budget for it. */
export const SUB_CORE: ModuleKindMeta = {
  cost: 30,
  hp: 180,
  weight: 6,
  supplyContribution: 0,
  buildSeconds: 10,
  killBounty: 30,
  maxPerPlayer: MAX_SUB_CORES,
  captured: true,
};

export const MODULE_KIND_META: Record<string, ModuleKindMeta> = {
  hull: HULL,
  armor: ARMOR,
  turret: TURRET,
  bay: BAY,
  medbay: MEDBAY,
  engine: ENGINE,
  cannon: CANNON,
  subcore: SUB_CORE,
};

export type ModuleKindName = keyof typeof MODULE_KIND_META;

/** Minerals a pilot pays to place one. */
export function modulePrice(kind: string): number {
  const meta = MODULE_KIND_META[kind];
  return !meta || meta.captured ? 0 : meta.cost;
}

/** What to call a kind in a sentence. */
export function moduleName(kind: string): string {
  return kind === "subcore" ? "sub core" : kind;
}

export function isKnownModuleKind(kind: string): kind is ModuleKindName {
  return Object.prototype.hasOwnProperty.call(MODULE_KIND_META, kind);
}

/** Maximum fraction of cost refunded when recycling a module at full HP.
 *  Scales linearly down to 0% at 0 HP. */
export const MODULE_RECYCLE_MAX_REFUND = 0.75;

/** Credits returned when recycling a module of `kind` at the given HP
 *  fraction (hp / maxHp). Floored to keep the schema integral. */
export function moduleRecycleRefund(cost: number, hpFraction: number): number {
  const f = hpFraction < 0 ? 0 : hpFraction > 1 ? 1 : hpFraction;
  return Math.floor(cost * MODULE_RECYCLE_MAX_REFUND * f);
}

/** Credits awarded to whoever lands the killing blow on an enemy
 *  module: its kind's `killBounty`, scaled by build progress so a
 *  module destroyed the moment it was placed pays next to nothing. Not
 *  HP-scaled (a module at 1 HP is just as dead as one at full). */
export function moduleKillBounty(meta: ModuleKindMeta, buildProgress: number): number {
  const f = buildProgress < 0 ? 0 : buildProgress > 1 ? 1 : buildProgress;
  return Math.floor(meta.killBounty * f);
}

/** Fraction of max HP a module starts construction with. */
export const MODULE_BUILD_START_HP_FRAC = 0.1;

/** Construction progress in [0, 1] of a module whose construction ends
 *  at `completesAt` (server time, 0 once finished) at server time `now`. */
export function moduleBuildProgress(
  meta: ModuleKindMeta,
  completesAt: number,
  now: number,
): number {
  if (completesAt <= 0 || meta.buildSeconds <= 0) return 1;
  const left = (completesAt - now) / (meta.buildSeconds * 1000);
  return left <= 0 ? 1 : left >= 1 ? 0 : 1 - left;
}

/** Fraction of its modules' cost that a destroyed ship leaves behind. */
const SALVAGE_FRAC = 0.5;

/** Credits a wreck gets for the modules that went down with it. */
export function salvageValue(modules: Iterable<{ kind: string }>): number {
  let cost = 0;
  for (const m of modules) cost += MODULE_KIND_META[m.kind]?.cost ?? 0;
  return Math.floor(cost * SALVAGE_FRAC);
}
