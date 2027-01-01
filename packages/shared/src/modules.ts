import { CORE_RESEARCH_SECONDS, MAX_SUB_CORES } from "./constants.js";

/**
 * Per-kind stats for the modules a player builds onto their ship. Mirrors
 * the unit-kind pattern (`UNIT_KIND_META`): a new kind is an entry here plus
 * a drawing in client/src/render/modules.ts. Every module is a ball filling
 * one cell of the hull grid (see hull.ts).
 */
export interface ModuleKindMeta {
  /** Sits low enough for a cannon to fire over. Enemy shots still hit it. */
  firedOver?: boolean;
  /** Stands high enough to stop a turret of its own ship from firing over it. */
  tall?: boolean;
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
  /** Can be raised to MAX_MODULE_LEVEL for minerals (upgradeCost). */
  upgradable?: boolean;
  /** Takes a broken core as well as minerals. */
  captured?: boolean;
  /** Its shot at a drone also hurts the drones within this distance. */
  burstRadius?: number;
  /** Set on guns fixed to the hull: they fire a shell at this speed instead
   *  of an instant beam, and only at targets ahead of the bow. */
  shellSpeed?: number;
  /** Half-angle (radians) off the bow a fixed gun can still hit. */
  fireArc?: number;
  /** Set on a saw: the radius of its blade, which sticks out of the side of
   *  the ship it faces and cuts what it touches instead of firing. */
  bladeReach?: number;
  /** Cap on this kind per ship. Omitted = as many as fit. */
  maxPerPlayer?: number;
  /** HP/sec restored to every friendly Combatant in `healRange`. Stacks with
   *  repair-drone heals on the same target up to maxHp. */
  healHps?: number;
  /** Shield it keeps on each part of the ship within SHIELD_REACH. */
  shieldCapacity?: number;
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
  tall: true,
  cost: 6,
  hp: 280,
  weight: 4,
  supplyContribution: 0,
  buildSeconds: 4,
  killBounty: 6,
  upgradable: true,
};

/** Turret: fires a hitscan laser at the nearest enemy in range, over its own
 *  ship but for armor and other guns (19 DPS). */
export const TURRET: ModuleKindMeta = {
  tall: true,
  upgradable: true,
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

/** Cannon: heavy shells from beyond a turret's reach, straight out of the side
 *  of the ship it faces (`Module.facing`). The pilot aims it by turning the
 *  ship, and it can't fire past anything but a shield generator (28 DPS). */
export const CANNON: ModuleKindMeta = {
  tall: true,
  upgradable: true,
  cost: 20,
  hp: 150,
  weight: 8,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 20,
  abilityRange: 640,
  abilityDamage: 50,
  abilityCooldownSeconds: 1.8,
  shellSpeed: 760,
  fireArc: 0.3,
};

/** How far out from the middle of its cell a saw's blade turns. */
export const SAW_OFFSET = 24;

/** Saw: a blade out of the side of the ship it faces (`Module.facing`), turned
 *  like a cannon. It cuts the enemy part it touches and every drone that flies
 *  into it, three times as fast as a turret shoots (60 DPS), but the pilot has
 *  to bring it there, so flying it into something doesn't hurt it (`crush`). The cell in
 *  front of it has to be empty. */
export const SAW: ModuleKindMeta = {
  upgradable: true,
  cost: 16,
  hp: 140,
  weight: 4.5,
  supplyContribution: 0,
  buildSeconds: 10,
  killBounty: 16,
  abilityDamage: 12,
  abilityCooldownSeconds: 0.2,
  fireArc: 0.3,
  bladeReach: 18,
};

/** Engine: a ship limps along without one, and a bigger one needs more to
 *  keep its speed and its turning (hullWeight). Every ship starts with one. */
export const ENGINE: ModuleKindMeta = {
  upgradable: true,
  cost: 10,
  hp: 110,
  weight: 2,
  supplyContribution: 0,
  buildSeconds: 8,
  killBounty: 10,
};

/** Bay: launches drones, twice as fast as the core does. Adds no room for
 *  them; that is what hull is for. */
export const BAY: ModuleKindMeta = {
  upgradable: true,
  cost: 12,
  hp: 80,
  weight: 7,
  supplyContribution: 0,
  launchIntervalMs: 400,
  buildSeconds: 10,
  killBounty: 12,
};

/** Medbay: heals every friendly thing in range, the ship's own modules
 *  included. Two per ship, so healing can't outpace a focused attack. */
export const MEDBAY: ModuleKindMeta = {
  upgradable: true,
  cost: 16,
  hp: 80,
  weight: 6,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 16,
  maxPerPlayer: 2,
  healHps: 8,
  healRange: 200,
};

/** Cells from a shield generator to the parts it covers: itself and the eight
 *  around it. */
export const SHIELD_REACH = 1.5;
/** Seconds an empty shield takes to fill, once nothing hits the ship. */
export const SHIELD_FILL_SECONDS = 4;

/** Shield generator: a layer over the parts around it that comes back by itself
 *  between fights, for free. Two over the same part don't add up. */
export const SHIELD: ModuleKindMeta = {
  firedOver: true,
  upgradable: true,
  cost: 16,
  hp: 90,
  weight: 5,
  supplyContribution: 0,
  buildSeconds: 12,
  killBounty: 16,
  shieldCapacity: 60,
};

/** Sub core: modules can be built around it as they can around the core, so it
 *  is how a ship outgrows its first circle. Whatever only it reaches comes
 *  off when it goes. A pilot's takes a broken core
 *  (`Player.hasCore`) on top of its cost, and has a type (cores.ts). */
export const SUB_CORE: ModuleKindMeta = {
  cost: 40,
  hp: 180,
  weight: 15,
  supplyContribution: 0,
  buildSeconds: CORE_RESEARCH_SECONDS,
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
  shield: SHIELD,
  engine: ENGINE,
  cannon: CANNON,
  saw: SAW,
  subcore: SUB_CORE,
};

export type ModuleKindName = keyof typeof MODULE_KIND_META;

/** What to call a kind in a sentence. */
export function moduleName(kind: string): string {
  return kind === "subcore" ? "sub core" : kind === "shield" ? "shield generator" : kind;
}

export function isKnownModuleKind(kind: string): kind is ModuleKindName {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(MODULE_KIND_META, kind);
}

export const MAX_MODULE_LEVEL = 3;
/** By level: what a module does (damage, healing, shield, launches, thrust), and its HP. */
const LEVEL_POWER = [1, 1.5, 2.25] as const;
const LEVEL_HP = [1, 1.5, 2] as const;
/** Price of levels 2 and 3, in times the kind's cost. Far more than building
 *  another one: what it buys is room, and less to carry. */
const LEVEL_PRICE = [2, 5] as const;

/** A module as far as upgrades go. `level` is 0 or missing until the first. */
export interface LeveledPart {
  kind: string;
  level?: number;
  /** Server time the next level is done, 0 or missing with none on the way. */
  upgradesAt?: number;
  /** Sub cores: what it was repaired into (cores.ts). */
  core?: string;
}

/** 1 to MAX_MODULE_LEVEL. Always 1 for kinds that minerals can't upgrade. */
export function moduleLevel(m: LeveledPart): number {
  if (!MODULE_KIND_META[m.kind]?.upgradable) return 1;
  return Math.min(MAX_MODULE_LEVEL, Math.max(1, m.level ?? 1));
}

export function modulePower(m: LeveledPart): number {
  return LEVEL_POWER[moduleLevel(m) - 1]!;
}

/** What a level is worth by itself, for whatever has levels: how much more it
 *  does, and how much more HP it has. */
export function levelPower(level: number): number {
  return LEVEL_POWER[Math.max(1, Math.min(MAX_MODULE_LEVEL, level)) - 1]!;
}

export function levelHp(level: number): number {
  return LEVEL_HP[Math.max(1, Math.min(MAX_MODULE_LEVEL, level)) - 1]!;
}

export function moduleMaxHp(kind: string, level: number): number {
  // HP is all that armor does.
  const times = kind === "armor" ? LEVEL_POWER : LEVEL_HP;
  return Math.round((MODULE_KIND_META[kind]?.hp ?? 0) * times[moduleLevel({ kind, level }) - 1]!);
}

/** Minerals for the next level, or null if there isn't one. */
export function upgradeCost(m: LeveledPart): number | null {
  const meta = MODULE_KIND_META[m.kind];
  const times = LEVEL_PRICE[moduleLevel(m) - 1];
  return meta?.upgradable && times ? meta.cost * times : null;
}

/** How long the next level takes. The module works on meanwhile. */
export function upgradeSeconds(m: LeveledPart): number {
  if (m.kind === "subcore") return CORE_RESEARCH_SECONDS;
  return (MODULE_KIND_META[m.kind]?.buildSeconds ?? 0) * (moduleLevel(m) + 1);
}

/** Minerals put into a module, an upgrade under way included. */
export function moduleWorth(m: LeveledPart): number {
  const cost = MODULE_KIND_META[m.kind]?.cost ?? 0;
  const paid = moduleLevel(m) - 1 + ((m.upgradesAt ?? 0) > 0 ? 1 : 0);
  return LEVEL_PRICE.slice(0, paid).reduce((sum, times) => sum + cost * times, cost);
}

/** Mending a wrecked module costs this share of what was put into it. */
const REPAIR_SHARE = 0.5;

/** Minerals for giving a module back `hp`. */
export function repairCost(m: LeveledPart & { maxHp: number }, hp: number): number {
  return m.maxHp > 0 ? (moduleWorth(m) * REPAIR_SHARE * hp) / m.maxHp : 0;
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
export function salvageValue(modules: Iterable<LeveledPart>): number {
  let cost = 0;
  for (const m of modules) cost += moduleWorth(m);
  return Math.floor(cost * SALVAGE_FRAC);
}
