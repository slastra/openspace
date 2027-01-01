import { type CoreType, MAX_CORE_LEVEL, isCoreType } from "./cores.js";
import { UNIT_KIND_META } from "./kinds.js";
import { type LeveledPart, MODULE_KIND_META, moduleLevel, moduleRecycleRefund, upgradeCost } from "./modules.js";

/**
 * The ores. Gold is what everything is bought with. The other four each
 * belong to one of a ship's systems: whatever is part of it takes that ore
 * besides, from the first one built to its last upgrade. Gold alone buys the
 * frame of a ship (hull, armor, engines, bays, saws) and the drones that get
 * the rest: miners, and rammers to see them home. A sub core takes the most
 * ore of anything, and which ore goes by what it is made into.
 */
export const ORES = ["gold", "jade", "cobalt", "ruby", "iron"] as const;
export type Ore = (typeof ORES)[number];

/** Those that aren't gold: what an upgrade takes besides. */
export const FINE_ORES = ["jade", "cobalt", "ruby", "iron"] as const;
export type FineOre = (typeof FINE_ORES)[number];

/** An ore as a number, for the wire and for arrays: gold is 0. */
export function oreIndex(ore: Ore): number {
  return ORES.indexOf(ore);
}

export function oreAt(index: number): Ore {
  return ORES[index] ?? "gold";
}

export function isFineOre(ore: string): ore is FineOre {
  return (FINE_ORES as readonly string[]).includes(ore);
}

/** Whatever keeps a count of each of the fine ores: a ship, a wreck. */
export type OreStore = Record<FineOre, number>;

/** The most of one ore that a store counts. */
const MOST_ORE = 65_535;

/** Put ore into a store. */
export function addOre(store: OreStore, ore: FineOre, amount: number) {
  store[ore] = Math.max(0, Math.min(MOST_ORE, store[ore] + amount));
}

/** Move all the ore of one store into another. */
export function moveOres(from: OreStore, to: OreStore) {
  for (const ore of FINE_ORES) {
    addOre(to, ore, from[ore]);
    from[ore] = 0;
  }
}

export function hasOres(store: OreStore): boolean {
  return FINE_ORES.some((ore) => store[ore] > 0);
}

/** The ore that a part or a drone takes besides gold, to build and to
 *  upgrade. Everything else takes gold alone. Jade mends, cobalt shields,
 *  ruby is for what fires a laser, iron for what fires a shell. */
const ORE_OF: Partial<Record<string, FineOre>> = {
  medbay: "jade",
  repair: "jade",
  shield: "cobalt",
  shielder: "cobalt",
  turret: "ruby",
  laser: "ruby",
  cannon: "iron",
  gunner: "iron",
};

export function oreFor(kind: string): FineOre | null {
  return ORE_OF[kind] ?? null;
}

/** What something costs: gold, and of one ore at most. */
export interface Price {
  gold: number;
  ore: FineOre | null;
  amount: number;
}

/** What a pilot has to pay with. */
export interface Purse extends OreStore {
  credits: number;
}

/** Ore for the first of something, in times the gold it costs. */
const FIRST_ORE = 0.5;
/** Ore for levels 2 and 3 of a part, in times the gold its kind costs. */
const LEVEL_ORE = [1, 3] as const;

/** The ore a sub core takes, by what it is repaired into: the one nearest
 *  to what it does. */
const CORE_ORE: Record<CoreType, FineOre> = {
  bastion: "cobalt",
  fury: "ruby",
  rift: "iron",
  harvest: "jade",
};
/** Ore to repair a broken core into a sub core, and again for each level a
 *  further broken core raises it. Most of a mid-size rock's. */
export const CORE_ORE_AMOUNT = 200;

export function coreOre(type: string | undefined): FineOre | null {
  return isCoreType(type) ? CORE_ORE[type] : null;
}

function firstPrice(kind: string, gold: number): Price {
  const ore = oreFor(kind);
  return { gold, ore, amount: ore ? Math.ceil(gold * FIRST_ORE) : 0 };
}

/** What a new part costs. A sub core's ore goes by the type it is given, on
 *  top of the broken core. */
export function partPrice(kind: string, core?: string): Price {
  const gold = MODULE_KIND_META[kind]?.cost ?? 0;
  const ore = kind === "subcore" ? coreOre(core) : null;
  return ore ? { gold, ore, amount: CORE_ORE_AMOUNT } : firstPrice(kind, gold);
}

/** What a new drone costs. */
export function dronePrice(kind: string): Price {
  return firstPrice(kind, UNIT_KIND_META[kind]?.cost ?? 0);
}

/** What raising a sub core a level costs, on top of the broken core. */
export function coreLevelPrice(type: string | undefined): Price {
  const ore = coreOre(type);
  return { gold: 0, ore, amount: ore ? CORE_ORE_AMOUNT : 0 };
}

/** A price `times` over. */
export function timesPrice(price: Price, times: number): Price {
  return { gold: price.gold * times, ore: price.ore, amount: price.amount * times };
}

/** What the next level of a part costs, or null if there isn't one. */
export function upgradePrice(m: LeveledPart): Price | null {
  const gold = upgradeCost(m);
  if (gold === null) return null;
  const ore = oreFor(m.kind);
  const times = LEVEL_ORE[moduleLevel(m) - 1] ?? 0;
  return { gold, ore, amount: ore ? (MODULE_KIND_META[m.kind]?.cost ?? 0) * times : 0 };
}

/** What a purse is short of for a price: "gold", an ore, or null if it will do. */
export function shortOf(purse: Purse, price: Price): "gold" | FineOre | null {
  if (purse.credits < price.gold) return "gold";
  return price.ore && purse[price.ore] < price.amount ? price.ore : null;
}

/** Take a price out of a purse that has it. */
export function payPrice(purse: Purse, price: Price) {
  purse.credits -= price.gold;
  if (price.ore) purse[price.ore] -= price.amount;
}

/** A price in words: "40 minerals and 20 iron". */
export function priceText(price: Price, brief = false): string {
  const gold = brief ? String(price.gold) : `${price.gold} minerals`;
  return price.ore && price.amount > 0 ? `${gold} ${brief ? "+" : "and"} ${price.amount} ${price.ore}` : gold;
}

/** The ore put into a part: what it took to build, and its upgrades, one
 *  under way included. */
export function moduleOre(m: LeveledPart): { ore: FineOre; amount: number } | null {
  const core = m.kind === "subcore" ? coreOre(m.core) : null;
  // One still being built has no level yet, and has been paid for once. A
  // level on its way has been paid for too.
  if (core) return { ore: core, amount: CORE_ORE_AMOUNT * Math.min(Math.max(1, m.level ?? 1) + ((m.upgradesAt ?? 0) > 0 ? 1 : 0), MAX_CORE_LEVEL) };
  const first = partPrice(m.kind);
  if (!first.ore) return null;
  const paid = moduleLevel(m) - 1 + ((m.upgradesAt ?? 0) > 0 ? 1 : 0);
  const cost = MODULE_KIND_META[m.kind]?.cost ?? 0;
  const amount = LEVEL_ORE.slice(0, paid).reduce((sum, times) => sum + cost * times, first.amount);
  return amount > 0 ? { ore: first.ore, amount } : null;
}

/** The ore that recycling a part gives back: the same share as of its gold,
 *  which is all of it for one still being built. */
export function moduleOreRefund(m: LeveledPart, hpFraction: number, unfinished = false): { ore: FineOre; amount: number } | null {
  const put = moduleOre(m);
  return put && { ore: put.ore, amount: unfinished ? put.amount : moduleRecycleRefund(put.amount, hpFraction) };
}

/** Share of the ore put into a ship that it leaves behind, as of its gold. */
const ORE_SALVAGE_SHARE = 0.5;

/** Put into a store the ore a wreck gets for the parts that went down. */
export function salvageOres(modules: Iterable<LeveledPart>, into: OreStore) {
  const sum: OreStore = { jade: 0, cobalt: 0, ruby: 0, iron: 0 };
  for (const m of modules) {
    const put = moduleOre(m);
    if (put) sum[put.ore] += put.amount;
  }
  for (const ore of FINE_ORES) addOre(into, ore, Math.floor(sum[ore] * ORE_SALVAGE_SHARE));
}
