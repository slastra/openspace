import { type LeveledPart, MODULE_KIND_META, moduleLevel, moduleRecycleRefund, upgradeCost } from "./modules.js";

/**
 * The ores. Gold is what everything is bought with. The other four each
 * belong to one of a ship's systems, and are what its upgrades take.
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

/** The ore that the upgrades of a part or a drone take besides gold. Those of
 *  everything else take gold alone. */
const ORE_OF: Partial<Record<string, FineOre>> = {
  medbay: "jade",
  repair: "jade",
  shield: "cobalt",
  shielder: "cobalt",
  laser: "ruby",
  turret: "iron",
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

/** Ore for levels 2 and 3 of a part, in times the gold its kind costs. */
const LEVEL_ORE = [1, 3] as const;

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

/** The ore put into a part, an upgrade under way included. */
export function moduleOre(m: LeveledPart): { ore: FineOre; amount: number } | null {
  const ore = oreFor(m.kind);
  if (!ore || !MODULE_KIND_META[m.kind]?.upgradable) return null;
  const paid = moduleLevel(m) - 1 + ((m.upgradesAt ?? 0) > 0 ? 1 : 0);
  const amount = LEVEL_ORE.slice(0, paid).reduce((sum, times) => sum + (MODULE_KIND_META[m.kind]?.cost ?? 0) * times, 0);
  return amount > 0 ? { ore, amount } : null;
}

/** The ore that recycling a part gives back: the same share as of its gold. */
export function moduleOreRefund(m: LeveledPart, hpFraction: number): { ore: FineOre; amount: number } | null {
  const put = moduleOre(m);
  return put && { ore: put.ore, amount: moduleRecycleRefund(put.amount, hpFraction) };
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
