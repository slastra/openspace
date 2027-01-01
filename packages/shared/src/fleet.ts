import { MAX_SUB_CORES, UNDER_FIRE_HEALING } from "./constants.js";
import { CORE_TYPES, type CorePart, type CoreType, MAX_CORE_LEVEL, isCoreType } from "./cores.js";
import { UNIT_KIND_META } from "./kinds.js";

/**
 * Levels for drones. They come from the ship's sub cores: each type of core
 * raises a family of drones, and the levels of all the finished cores of a
 * type add up to that family's level. Nothing is bought for it besides the
 * cores, and it goes when they go.
 *
 * A kind has three upgrades, and a level raises them one after the other:
 * the first at levels 1, 4, 7 and 10, the second at 2, 5, 8 and 11, the third
 * at 3, 6, 9 and 12. So one core at its top gives a step of each.
 */

/** The core type that raises a kind of drone. */
const FLEET_CORE: Record<string, CoreType> = {
  gunner: "fury",
  laser: "fury",
  shielder: "bastion",
  repair: "bastion",
  rammer: "rift",
  miner: "harvest",
};

export function fleetCore(kind: string): CoreType | null {
  return FLEET_CORE[kind] ?? null;
}

/** The kinds a type of core raises. */
export function fleetKinds(type: CoreType): string[] {
  return Object.keys(FLEET_CORE).filter((kind) => FLEET_CORE[kind] === type);
}

/** Every slot a core at its top, and all of one type. */
export const MAX_FLEET_LEVEL = MAX_SUB_CORES * MAX_CORE_LEVEL;

/** A ship's levels are kept as one number, four bits to a type of core. */
const BITS = 4;

/** The level of a type in a packed number: 0 with no core of it. */
export function coreFleetLevel(fleet: number, type: CoreType): number {
  return (fleet >> (CORE_TYPES.indexOf(type) * BITS)) & 15;
}

/** The level of a kind of drone: 0 for one that has no core, or no family. */
export function fleetLevel(fleet: number, kind: string): number {
  const type = FLEET_CORE[kind];
  return type ? coreFleetLevel(fleet, type) : 0;
}

export function withCoreFleetLevel(fleet: number, type: CoreType, level: number): number {
  const shift = CORE_TYPES.indexOf(type) * BITS;
  return (fleet & ~(15 << shift)) | (Math.max(0, Math.min(MAX_FLEET_LEVEL, level)) << shift);
}

/** The levels a ship's cores give its drones. One being built, or a level on
 *  its way, counts for nothing yet. */
export function fleetOf(modules: Iterable<CorePart>): number {
  let fleet = 0;
  for (const m of modules) {
    if (!m.level || !isCoreType(m.core)) continue;
    fleet = withCoreFleetLevel(fleet, m.core, coreFleetLevel(fleet, m.core) + Math.min(m.level, MAX_CORE_LEVEL));
  }
  return fleet;
}

/** How many steps each upgrade has. */
export const UPGRADE_TIERS = 4;

/** How far the upgrade in `slot` (0 to 2) has come at a level: 0 to UPGRADE_TIERS. */
export function upgradeTier(level: number, slot: number): number {
  return Math.max(0, Math.min(UPGRADE_TIERS, Math.floor((level + 2 - slot) / 3)));
}

/** What a step adds, as a share of what the drone does with none: less each time. */
const STEP = [0, 0.25, 0.45, 0.6, 0.7] as const;
/** For what a drone does (damage, rate, health, hold). */
const full = (tier: number) => 1 + STEP[tier]!;
/** For how far and how fast, where a little goes a long way. */
const half = (tier: number) => 1 + STEP[tier]! / 2;

/** Share of a flak shot's damage that everything else in its burst takes. */
export const FLAK_SHARE = 0.5;
/** Shots on one target for a focused laser to get to its most. */
export const FOCUS_SHOTS = 5;
/** How near its target a rammer lights its afterburner. */
export const AFTERBURN_RANGE = 320;
/** Seconds a burst bubble stays down. */
export const BUBBLE_DOWN_SECONDS = 7;

/** What a drone of a kind is and does at a level. */
export interface DroneStats {
  maxHp: number;
  maxShield: number;
  /** Top speed, and top speed once near what it is after. */
  speed: number;
  approachSpeed: number;
  aggroRadius: number;
  releaseRadius: number;
  /** A gunner or a laser: how far, how often, how hard, and how fast the shot flies. */
  range: number;
  cooldown: number;
  damage: number;
  shotSpeed: number;
  /** Flak: the radius a shot bursts in, 0 with none. */
  flakRadius: number;
  /** Focus: the most extra damage on a target it has kept to, as a share. */
  focus: number;
  /** A shielder's bubble: its radius, how long it is gone once burst, and
   *  the most one hit takes from it. */
  bubbleRange: number;
  bubbleDownSeconds: number;
  hitCap: number;
  /** A repair drone: how far, how fast, the share of that on a ship under
   *  fire, and the share a second target gets (0 with none). */
  repairRange: number;
  repairHps: number;
  underFire: number;
  twin: number;
  /** What it does to those around when it goes. */
  blastRadius: number;
  blastDamage: number;
  /** A miner: what it holds, and how much faster than plain it digs. */
  cargo: number;
  dig: number;
}

/** One upgrade: its name, and what it makes of a drone at a tier (1 and up). */
interface Upgrade {
  name: string;
  /** What it is about, for a card. */
  stat: string;
  apply(s: DroneStats, tier: number): void;
  /** The figure a card shows for it. */
  show(s: DroneStats): string;
}

const whole = (n: number) => String(Math.round(n));
/** To one decimal, and without it when that is a nought. */
const tenths = (n: number) => String(Math.round(n * 10) / 10);
const percent = (n: number) => `${Math.round(n * 100)}%`;

/** Reach farther, and see as much farther. */
function reach(s: DroneStats, range: number) {
  const more = range - s.range;
  s.range = range;
  s.aggroRadius += more;
  s.releaseRadius += more;
}

/** The three upgrades of each kind, in the order its levels raise them. */
const UPGRADES: Record<string, readonly [Upgrade, Upgrade, Upgrade]> = {
  gunner: [
    {
      name: "Long barrels",
      stat: "Range",
      apply: (s, t) => {
        s.shotSpeed *= half(t);
        reach(s, s.range * half(t));
      },
      show: (s) => whole(s.range),
    },
    { name: "Rapid fire", stat: "Shots/s", apply: (s, t) => void (s.cooldown /= full(t)), show: (s) => tenths(1 / s.cooldown) },
    { name: "Flak", stat: "Burst", apply: (s, t) => void (s.flakRadius = [0, 30, 42, 54, 64][t]!), show: (s) => whole(s.flakRadius) },
  ],
  laser: [
    { name: "Long lens", stat: "Range", apply: (s, t) => reach(s, s.range * half(t)), show: (s) => whole(s.range) },
    { name: "Hotter beam", stat: "Damage", apply: (s, t) => void (s.damage *= full(t)), show: (s) => tenths(s.damage) },
    { name: "Focus", stat: "Builds to", apply: (s, t) => void (s.focus = [0, 0.3, 0.5, 0.7, 0.85][t]!), show: (s) => `+${percent(s.focus)}` },
  ],
  shielder: [
    { name: "Hardened", stat: "Hit cap", apply: (s, t) => void (s.hitCap = 50 / full(t)), show: (s) => (s.hitCap === Infinity ? "none" : whole(s.hitCap)) },
    { name: "Quick recovery", stat: "Back in", apply: (s, t) => void (s.bubbleDownSeconds /= full(t)), show: (s) => `${tenths(s.bubbleDownSeconds)} s` },
    { name: "Wider bubble", stat: "Radius", apply: (s, t) => void (s.bubbleRange *= half(t)), show: (s) => whole(s.bubbleRange) },
  ],
  repair: [
    { name: "Longer reach", stat: "Reach", apply: (s, t) => void (s.repairRange *= half(t)), show: (s) => whole(s.repairRange) },
    { name: "Combat welding", stat: "Under fire", apply: (s, t) => void (s.underFire = [UNDER_FIRE_HEALING, 0.5, 0.7, 0.85, 1][t]!), show: (s) => percent(s.underFire) },
    { name: "Twin beam", stat: "2nd beam", apply: (s, t) => void (s.twin = [0, 0.4, 0.6, 0.8, 1][t]!), show: (s) => percent(s.twin) },
  ],
  rammer: [
    { name: "Afterburner", stat: "Approach", apply: (s, t) => void (s.approachSpeed *= half(t)), show: (s) => whole(s.approachSpeed) },
    { name: "Armored nose", stat: "Health", apply: (s, t) => void (s.maxHp = Math.round(s.maxHp * full(t))), show: (s) => whole(s.maxHp) },
    { name: "Wider blast", stat: "Blast", apply: (s, t) => void (s.blastRadius *= half(t)), show: (s) => whole(s.blastRadius) },
  ],
  miner: [
    { name: "Bigger hold", stat: "Carries", apply: (s, t) => void (s.cargo = Math.round(s.cargo * full(t))), show: (s) => whole(s.cargo) },
    {
      name: "Faster engines",
      stat: "Speed",
      apply: (s, t) => {
        s.speed *= half(t);
        s.approachSpeed = s.speed;
      },
      show: (s) => whole(s.speed),
    },
    { name: "Sharper drills", stat: "Digging", apply: (s, t) => void (s.dig = half(t)), show: (s) => percent(s.dig) },
  ],
};

function plainStats(kind: string): DroneStats {
  const meta = UNIT_KIND_META[kind];
  return {
    maxHp: meta?.maxHp ?? 0,
    maxShield: meta?.maxShield ?? 0,
    speed: meta?.attackSpeed ?? 0,
    approachSpeed: meta?.attackSpeed ?? 0,
    aggroRadius: meta?.aggroRadius ?? 0,
    releaseRadius: meta?.releaseRadius ?? 0,
    range: meta?.abilityRange ?? 0,
    cooldown: meta?.abilityCooldownSeconds ?? 0,
    damage: meta?.abilityDamage ?? 0,
    shotSpeed: meta?.projectileSpeed ?? 0,
    flakRadius: 0,
    focus: 0,
    bubbleRange: meta?.shieldRange ?? 0,
    bubbleDownSeconds: BUBBLE_DOWN_SECONDS,
    hitCap: Infinity,
    repairRange: meta?.repairRange ?? 0,
    repairHps: meta?.repairHps ?? 0,
    underFire: UNDER_FIRE_HEALING,
    twin: 0,
    blastRadius: meta?.explodeRadius ?? 0,
    blastDamage: meta?.explodeDamage ?? 0,
    cargo: meta?.cargo ?? 0,
    dig: 1,
  };
}

const STATS = new Map<string, DroneStats[]>();

/** What a drone of a kind is at a level. The same object every time: read it,
 *  don't change it. */
export function droneStats(kind: string, level: number): DroneStats {
  let byLevel = STATS.get(kind);
  if (!byLevel) {
    byLevel = [];
    for (let l = 0; l <= MAX_FLEET_LEVEL; l++) {
      const s = plainStats(kind);
      UPGRADES[kind]?.forEach((u, slot) => {
        const tier = upgradeTier(l, slot);
        if (tier > 0) u.apply(s, tier);
      });
      byLevel.push(s);
    }
    STATS.set(kind, byLevel);
  }
  return byLevel[Math.max(0, Math.min(MAX_FLEET_LEVEL, level | 0))]!;
}

/** An upgrade as a card shows it. */
export interface UpgradeNote {
  name: string;
  stat: string;
  /** 0 until a level has raised it. */
  tier: number;
  /** Its figure now, and at the tier after (null at the top). */
  value: string;
  next: string | null;
}

/** The figure of one upgrade of a kind at a tier, all else plain. */
function shown(kind: string, u: Upgrade, tier: number): string {
  const s = plainStats(kind);
  if (tier > 0) u.apply(s, tier);
  return u.show(s);
}

/** The upgrades of a kind at a level, in the order the levels raise them. */
export function fleetUpgrades(kind: string, level: number): UpgradeNote[] {
  return (UPGRADES[kind] ?? []).map((u, slot) => {
    const tier = upgradeTier(level, slot);
    return { name: u.name, stat: u.stat, tier, value: shown(kind, u, tier), next: tier < UPGRADE_TIERS ? shown(kind, u, tier + 1) : null };
  });
}

/** What the level after `level` raises for a kind: its name and new tier, or
 *  null at the top. */
export function nextUpgrade(kind: string, level: number): { name: string; tier: number } | null {
  const ups = UPGRADES[kind];
  if (!ups || level >= MAX_FLEET_LEVEL) return null;
  const slot = level % 3;
  return { name: ups[slot]!.name, tier: upgradeTier(level + 1, slot) };
}

/** A tier in the numerals the cards use. */
export function tierNumeral(tier: number): string {
  return ["", "I", "II", "III", "IV"][tier] ?? String(tier);
}
