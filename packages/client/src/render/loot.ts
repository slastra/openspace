import { mix } from "./colors.js";
import { oreInk } from "./palette.js";

/**
 * What a heap of loot holds, as amounts of gold and then each fine ore, the
 * way `oreIndex` numbers them. These say how to show it: which ore each
 * nugget is, and what color the whole gives off.
 */
export type Loot = readonly number[];

const sum = (loot: Loot) => loot.reduce((a, n) => a + Math.max(0, n), 0);

/**
 * Which ore each nugget of a heap is. `sizes` are the nuggets' sizes, largest
 * first. Each ore gets nuggets to about its share of the heap, what there is
 * most of getting the big ones, and anything in it at all gets at least one.
 */
export function lootPieces(loot: Loot, sizes: readonly number[]): number[] {
  const total = sum(loot);
  if (total <= 0) return [];
  const areas = sizes.map((s) => s * s);
  const whole = areas.reduce((a, b) => a + b, 0);
  const owed = loot.map((n) => (Math.max(0, n) / total) * whole);
  const pieces = areas.map((area) => {
    let ore = 0;
    for (let o = 1; o < owed.length; o++) if (owed[o]! > owed[ore]!) ore = o;
    owed[ore]! -= area;
    return ore;
  });
  // A little of something still shows: it takes the smallest nugget of an
  // ore that has more than one.
  for (let ore = 0; ore < loot.length; ore++) {
    if (!(loot[ore]! > 0) || pieces.includes(ore)) continue;
    for (let i = pieces.length - 1; i >= 0; i--) {
      if (pieces.filter((p) => p === pieces[i]).length < 2) continue;
      pieces[i] = ore;
      break;
    }
  }
  return pieces;
}

/** One of the ores in it, each as likely as there is of it. `roll` is 0 to 1. */
export function pickOre(loot: Loot, roll: number): number {
  let at = roll * sum(loot);
  for (let ore = 0; ore < loot.length; ore++) {
    const n = Math.max(0, loot[ore]!);
    if (n > 0 && at < n) return ore;
    at -= n;
  }
  return mostOre(loot);
}

/** The ore there is most of, gold when it is empty. */
export function mostOre(loot: Loot): number {
  let best = 0;
  for (let ore = 1; ore < loot.length; ore++) if (loot[ore]! > loot[best]!) best = ore;
  return best;
}

/** The color the whole heap gives off: each ore's, by how much of it there is. */
export function lootGlow(loot: Loot): number {
  let color = oreInk(mostOre(loot)).main;
  let seen = 0;
  for (let ore = 0; ore < loot.length; ore++) {
    const n = Math.max(0, loot[ore]!);
    if (n <= 0) continue;
    seen += n;
    color = seen === n ? oreInk(ore).main : mix(color, oreInk(ore).main, n / seen);
  }
  return color;
}
