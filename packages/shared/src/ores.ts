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
