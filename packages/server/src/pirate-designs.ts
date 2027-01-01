import {
  CORE_REACH,
  MAX_MODULE_LEVEL,
  MAX_SUB_CORES,
  MODULE_KIND_META,
  NAMED_BOSS_NAMES,
  type ModuleKindName,
  PIRATE_COLOR,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  isFixedGun,
  isGun,
  isSaw,
  liveCores,
  moduleLevel,
  openCells,
  openShare,
  upgradeCost,
  lengthOf,
  FINE_ORES,
  type OreStore,
  oreFor,
} from "@openspace/shared";

/**
 * What a pirate is: the styles they are built in, the Dreadnought's drawings,
 * and how a budget is spent on a hull and drones. How they fly and fight is
 * in `pirates.ts`.
 */

/** How a design likes to fight. */
export interface Style {
  /** What the record of play calls it (telemetry.ts). */
  id: string;
  /** Bought in this order, round and round, until the budget is spent. */
  modules: ModuleKindName[];
  drones: string[];
  /** Share of the budget that goes into the hull. */
  hullShare: number;
  /** `orbit` circles at `range`; `runs` charges in, breaks off, and turns
   *  back for another pass; `ram` just closes in. */
  tactic: "orbit" | "runs" | "ram";
  range: number;
  /** Budget handicap for designs that punch above their price. */
  handicap?: number;
  /** All its turrets are on its starboard side, which it keeps toward its
   *  prey as it circles. Its other side is blind. */
  broadside?: boolean;
  /** What it is called, for one that isn't known by its rank. */
  name?: string;
  /** Its color, for one that should stand out from the rest. */
  color?: string;
  /** How far it jumps at its prey, and the odds each time it could, where they
   *  aren't a common pirate's. */
  leap?: { max: number; chance: number };
  /** It stays behind its pack and shields it (pirates.ts). */
  warden?: boolean;
  /** It only comes to look (`Errand` in pirates.ts). */
  scout?: boolean;
}

const STYLES: Style[] = [
  { id: "turrets", modules: ["armor", "turret", "engine", "armor", "turret", "medbay"], drones: ["repair"], hullShare: 0.9, tactic: "orbit", range: 300, handicap: 0.9, broadside: true },
  { id: "carrier", modules: ["bay", "hull", "hull", "armor", "hull", "hull", "engine"], drones: ["gunner", "laser", "gunner", "shielder"], hullShare: 0.5, tactic: "orbit", range: 480 },
  { id: "saws", modules: ["armor", "saw", "hull", "engine", "armor", "hull", "bay"], drones: ["rammer", "rammer", "rammer", "gunner"], hullShare: 0.65, tactic: "ram", range: 130 },
  { id: "cannons", modules: ["armor", "cannon", "armor", "engine", "armor"], drones: ["gunner", "repair"], hullShare: 0.85, tactic: "runs", range: 380 },
];

/** Jumps right onto its prey from out of sight, saws first. */
export const AMBUSHER: Style = {
  id: "ambusher",
  modules: ["armor", "saw", "hull", "engine", "saw", "armor", "engine"],
  drones: ["rammer", "gunner"],
  hullShare: 0.8,
  tactic: "ram",
  range: 130,
  name: "Ambusher",
  leap: { max: 2400, chance: 1 },
};
/** Unarmed, small and quick: it looks a pilot's ship over and runs. */
export const SCOUT: Style = {
  id: "scout",
  modules: ["engine", "hull", "engine", "hull"],
  drones: [],
  hullShare: 1,
  tactic: "orbit",
  range: 0,
  name: "Scout",
  color: "#e6e07a",
  scout: true,
};
/** Little of a fighter, but while it lives its pack hardly takes a scratch. */
export const WARDEN: Style = {
  id: "warden",
  modules: ["armor", "hull", "shield", "medbay", "armor", "engine", "bay"],
  drones: ["shielder", "repair", "shielder"],
  hullShare: 0.65,
  tactic: "orbit",
  range: 560,
  name: "Warden",
  warden: true,
};

/** One size of Dreadnought. */
export interface BossTier {
  name: string;
  color: string;
  /** Rows run port to starboard and columns stern to bow; the core sits where
   *  the `@` is. Each wing hangs on a sub core (`S`), so it can be taken apart
   *  a wing at a time. The guns have a clear shot. */
  hull: string[];
  drones: string[];
  /** Parts above the level of the rest, which is the tier's (`bossDesign`). */
  levels: Partial<Record<ModuleKindName, number>>;
  style: Style;
  hp: number;
  credits: number;
}

/** Both sides of a ship from its middle row and one side, inside to outside. */
function mirrored(middle: string, side: string[]): string[] {
  return [...[...side].reverse(), middle, ...side];
}

const crew = (counts: Record<string, number>) => Object.entries(counts).flatMap(([kind, n]) => Array<string>(n).fill(kind));
const bossStyle = (range: number): Style => ({ id: "boss", modules: [], drones: [], hullShare: 1, tactic: "orbit", range });

/**
 * The Dreadnought: one ship everybody can see on the map, too tough for a lone
 * beginner and worth the trouble. The more pilots, the higher the tiers that
 * come (`bossTier`), and a tier n carries n cores. Tiers 3 and 4 have a
 * claw on each wing, and tier 4 a spear between them.
 */
export const BOSS_TIERS: readonly BossTier[] = [
  {
    name: "Dreadnought",
    color: PIRATE_COLOR,
    hull: mirrored("EHH@HAK", [".HHHAA.", "..MHA..", ".EHSAK.", "..BHA..", "..T.T.."]),
    drones: crew({ gunner: 12, repair: 6, rammer: 12 }),
    levels: { cannon: 2 },
    style: bossStyle(340),
    hp: 500,
    credits: 200,
  },
  {
    name: "Dreadnought II",
    color: "#b56464",
    hull: mirrored(".EHH@HAK.", [
      "EHBHHHHA.",
      "EHHMHHHAA",
      ".HHHSHHAK",
      "..BHHHAAK",
      "..THHHAA.",
      "...HHAA..",
      "...T.T...",
    ]),
    drones: crew({ gunner: 21, repair: 9, laser: 6, rammer: 15 }),
    levels: { subcore: 3 },
    style: bossStyle(440),
    hp: 800,
    credits: 350,
  },
  {
    name: "Dreadnought III",
    color: "#c23b3b",
    hull: mirrored(".EHH@HK..", [
      "HHBHHA...",
      "HHHMHAK..",
      ".HHHSHA..",
      "..HHHHA..",
      "..HHHHHA.",
      "..HHBHHHT",
      ".EHHSHHAK",
      ".EHMHHHAA",
      "..THHBHAK",
      "....HHAA.",
      "......T..",
    ]),
    drones: crew({ gunner: 30, repair: 12, laser: 12, shielder: 6, rammer: 18 }),
    levels: { subcore: 3 },
    style: bossStyle(560),
    hp: 1200,
    credits: 500,
  },
  {
    name: "Dreadnought IV",
    color: "#e02430",
    hull: mirrored("EHHHSHH@HHSHHAK", [
      "EHHHHBHHHBHHAK.",
      ".HHHHMHHHMHAA..",
      "..HHHHHSHHAK...",
      "...THHHHHA.....",
      ".....HHBHHA....",
      "....HHMHHHHA...",
      "...EHHHSHHHK...",
      "...EHHBHHHAA...",
      "....THHHHHAK...",
      "......THHAA....",
      ".........T.....",
    ]),
    drones: crew({ gunner: 42, repair: 18, laser: 18, shielder: 9, rammer: 24 }),
    levels: { subcore: 3 },
    style: bossStyle(620),
    hp: 1800,
    credits: 700,
  },
];

/** What a named boss does that nothing else in the arena can (pirates.ts). */
export type BossSpecial = "beam" | "barrage" | "brood";
export interface NamedBoss extends BossTier {
  /** Its blows, in turn. Those listed together come at once. */
  blows: readonly (readonly BossSpecial[])[];
  /** What it does in its fury instead, if anything else. */
  fury?: readonly (readonly BossSpecial[])[];
  /** Whoever attacks it has every pirate around to deal with. */
  calls?: boolean;
  cores: number;
}

/** One of a kind each, and in this order, round and round: whoever has sunk
 *  them all meets the first again, tougher. */
export const NAMED_BOSSES: readonly NamedBoss[] = [
  {
    // A spear, with the emitter at its tip.
    name: NAMED_BOSS_NAMES[0],
    color: "#f0a03c",
    blows: [["beam"]],
    cores: 2,
    hull: mirrored("EHSHH@HHSHAAA", [
      ".HHBHHHHHHAA.",
      "EHMHHHHHHAA..",
      "..THTAATHT...",
    ]),
    drones: crew({ gunner: 16, repair: 8, laser: 10, rammer: 10 }),
    levels: { subcore: 3 },
    style: bossStyle(520),
    hp: 900,
    credits: 450,
  },
  {
    // A round fortress, guns all the way around.
    name: NAMED_BOSS_NAMES[1],
    color: "#4fc4b0",
    blows: [["barrage"]],
    cores: 3,
    hull: mirrored("EHSHH@HHSHT", [
      "EHBHHHHHBHT",
      ".HHMHHHMHA.",
      ".AHHHSHHHA.",
      ".THHBHBHHT.",
      "..AHHHHHA..",
      "...THHHT...",
      ".....T.....",
    ]),
    drones: crew({ gunner: 22, repair: 10, shielder: 6, rammer: 12 }),
    levels: { subcore: 3 },
    style: bossStyle(620),
    hp: 1200,
    credits: 600,
  },
  {
    // Wide and swollen, more hangar than ship. The last of them, so it has
    // the weapons of the other two as well.
    name: NAMED_BOSS_NAMES[2],
    color: "#b06be0",
    blows: [["brood", "barrage"], ["brood", "beam"]],
    fury: [["brood", "barrage", "beam"]],
    calls: true,
    cores: 3,
    hull: mirrored(".EHSHB@HHSAA.", [
      "EHBHHHHHHBHAA",
      "EHHHMHHHHHHA.",
      ".HBHHHSHHBHA.",
      "..HHHBHHHAA..",
      "..THBHHBHT...",
      "...HHHHHA....",
      "....T.T......",
    ]),
    drones: crew({ gunner: 20, repair: 8, laser: 6, rammer: 24 }),
    levels: { subcore: 3 },
    style: bossStyle(560),
    hp: 1400,
    credits: 750,
  },
];
const BOSS_KEY: Record<string, ModuleKindName> = {
  H: "hull", A: "armor", T: "turret", B: "bay", M: "medbay", E: "engine", K: "cannon", S: "subcore",
};

/** Ranks by budget: what a pilot sees on the name tag. */
const RANKS: [minBudget: number, name: string][] = [
  [230, "Warlord"],
  [140, "Marauder"],
  [75, "Corsair"],
  [40, "Raider"],
  [0, "Scrapper"],
];
/** Modules a pirate carries at most, and how many more with each sub core. */
const PIRATE_MODULES = 22;
const MODULES_PER_SUB_CORE = 11;
/** They stop at this many: more is for pilots, and the boss. */
const PIRATE_SUB_CORES = 2;
/** But the threat level brings some with more to spend than two can carry. */
const BIG_BUDGET = 560;
/** Modules on the hull before the first sub core goes on. */
const SUB_CORE_AFTER = 14;
/** Share of the other modules that go on before the guns. */
const GUNS_AFTER = 0.7;
/** Share of its field a gun must have open to be worth its place. */
const GUN_NEEDS_CLEAR: Record<string, number> = { turret: 0.24, cannon: 0.5, saw: 0.9 };

/** What a sub core counts for in a pirate's budget: theirs is a plain one. */
export const SUB_CORE_BUDGET = 30;

export function rankOf(budget: number): string {
  return RANKS.find(([min]) => budget >= min)![1];
}

export interface Design {
  modules: { kind: ModuleKindName; gx: number; gy: number; level?: number }[];
  drones: string[];
}

/** Ore a pirate's wreck holds, for each mineral of what it was built for. */
export const PIRATE_ORE_SHARE = 0.1;

/** Split `total` ore by what a ship flies: each gun, shield, medbay and drone
 *  counts its price toward the ore its own upgrades take. A ship of hull and
 *  rammers holds none. */
export function oreAboard(design: Design, total: number): OreStore {
  const weight: OreStore = { jade: 0, cobalt: 0, ruby: 0, iron: 0 };
  const count = (kind: string, cost = 0) => {
    const ore = oreFor(kind);
    if (ore) weight[ore] += cost;
  };
  for (const m of design.modules) count(m.kind, MODULE_KIND_META[m.kind]?.cost);
  for (const kind of design.drones) count(kind, UNIT_KIND_META[kind]?.cost);
  const sum = FINE_ORES.reduce((all, ore) => all + weight[ore], 0);
  for (const ore of FINE_ORES) weight[ore] = sum > 0 ? Math.round((total * weight[ore]) / sum) : 0;
  return weight;
}

/** How strongly the guns of a ship with a broadside go to that side, and its
 *  armor to the other. */
const BROADSIDE_PULL = 1.6;

/** Where a design puts its next module: near the core, armor toward the bow,
 *  in mirrored pairs, and guns where they can see. */
function bestCell(kind: string, modules: Design["modules"], broadside = false): { gx: number; gy: number } | null {
  const cores = liveCores(modules);
  const gun = isGun(MODULE_KIND_META[kind]);
  const bow = isSaw(kind) ? 2.5 : kind === "armor" || kind === "cannon" ? 1 : kind === "bay" || kind === "engine" ? -1 : 0;
  let best: { gx: number; gy: number } | null = null;
  let bestScore = Infinity;
  for (const c of openCells(modules)) {
    // Sub cores go out at the rim, abeam; the rest gather around whichever core
    // is nearest, the ship's own first.
    let score =
      kind === "subcore"
        ? Math.abs(lengthOf(c.gx, c.gy) - CORE_REACH) * 2 +
          Math.abs(c.gx) +
          // One on each side.
          modules.filter((m) => m.kind === "subcore" && Math.sign(m.gy) === Math.sign(c.gy)).length * 20
        : Math.min(...cores.map((core, i) => lengthOf(c.gx - core.gx, (c.gy - core.gy) * 1.1) + (i > 0 ? 0.6 : 0))) -
          bow * c.gx * 0.55;
    if (broadside && kind === "turret") score -= c.gy * BROADSIDE_PULL;
    else if (c.gy !== 0 && modules.some((m) => m.kind === kind && m.gx === c.gx && m.gy === -c.gy)) score -= 1.5;
    // Nor in the way of a gun that is already there.
    for (const m of modules) {
      const ahead = c.gx - m.gx;
      const aside = Math.abs(c.gy - m.gy);
      if (m.kind === "cannon" && ahead > 0 && aside <= ahead * 0.3 + 0.7) score += 12;
      // A saw has to be what touches the prey first.
      else if (m.kind === "saw" && ahead >= 1 && aside <= 1) score += aside === 0 ? 20 : 6;
      else if (m.kind === "turret" && Math.max(Math.abs(ahead), aside) === 1) score += ahead === 0 || aside === 0 ? 3 : 1.5;
    }
    // The costly part last, and only for a cell still in the running: it can
    // only make a cell worse.
    if (gun && score < bestScore) score += (1 - openShare({ ...c, kind }, modules)) * (isFixedGun(kind) ? 12 : 8);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** From this budget up a pirate keeps this share of its hull money for better
 *  guns, as a pilot with a ship that size would. */
const UPGRADES_FROM = 240;
const UPGRADE_SHARE = 0.3;

/** Spend `budget` on a hull and drones. Armor and guns go to the bow, bays
 *  and engines astern, and pieces are mirrored where they can be. */
export function designPirate(style: Style, budget: number): Design {
  const design: Design = { modules: [], drones: [] };
  const armed = style.modules.some((k) => isGun(MODULE_KIND_META[k]));
  const saved = armed && budget >= UPGRADES_FROM ? budget * style.hullShare * UPGRADE_SHARE : 0;
  let left = budget * style.hullShare - saved;
  // The first engine is free, as a pilot's is.
  const kinds: ModuleKindName[] = ["engine"];
  let subCores = 0;
  const most = budget > BIG_BUDGET ? MAX_SUB_CORES : PIRATE_SUB_CORES;
  const count = (kind: string) => kinds.filter((k) => k === kind).length;
  for (let skipped = 0, i = 0; skipped < style.modules.length; i++) {
    if (
      subCores < most &&
      kinds.length >= PIRATE_MODULES + subCores * MODULES_PER_SUB_CORE &&
      left >= SUB_CORE_BUDGET
    ) {
      subCores++;
      left -= SUB_CORE_BUDGET;
    }
    const kind = style.modules[i % style.modules.length]!;
    const meta = MODULE_KIND_META[kind]!;
    if (meta.cost > left || kinds.length >= PIRATE_MODULES + subCores * MODULES_PER_SUB_CORE || count(kind) >= (meta.maxPerPlayer ?? Infinity)) {
      skipped++;
      continue;
    }
    skipped = 0;
    kinds.push(kind);
    left -= meta.cost;
  }
  // Guns go on once there is an outside to mount them on, and the last pieces
  // around them.
  const guns = kinds.filter((k) => isGun(MODULE_KIND_META[k]));
  const order = kinds.filter((k) => !guns.includes(k));
  for (let i = 0; i < subCores; i++) order.splice(SUB_CORE_AFTER + i * 4, 0, "subcore");
  order.splice(Math.ceil(order.length * GUNS_AFTER), 0, ...guns);
  for (const kind of order) {
    const cell = bestCell(kind, design.modules, style.broadside);
    if (cell) design.modules.push({ kind, ...cell });
  }
  // A big one buys more guns than it has clear spots for. Those walled in are
  // armor instead, which costs less.
  for (const m of design.modules) {
    const clear = GUN_NEEDS_CLEAR[m.kind];
    if (clear !== undefined && openShare(m, design.modules) < clear) m.kind = "armor";
  }
  // What really went on is what feeds the drones.
  let supply = design.modules.reduce((sum, m) => sum + (MODULE_KIND_META[m.kind]?.supplyContribution ?? 0), STARTING_SUPPLY_CAP);

  left += saved;
  for (let level = 1; level < MAX_MODULE_LEVEL; level++) {
    for (const m of design.modules) {
      const price = isGun(MODULE_KIND_META[m.kind]) && moduleLevel(m) === level ? upgradeCost(m) : null;
      if (price === null || price > left) continue;
      m.level = level + 1;
      left -= price;
    }
  }

  left += budget * (1 - style.hullShare);
  for (let skipped = 0, i = 0; skipped < style.drones.length; i++) {
    const kind = style.drones[i % style.drones.length]!;
    const meta = UNIT_KIND_META[kind]!;
    if (meta.cost > left || meta.supplyCost > supply) {
      skipped++;
      continue;
    }
    skipped = 0;
    design.drones.push(kind);
    left -= meta.cost;
    supply -= meta.supplyCost;
  }
  return design;
}

/** How much more of each kind of drone a Dreadnought flies than its drawing
 *  says, and how much more its parts and its core take than a pilot's. Together
 *  they make it about twice the fight its drawing alone would be. */
export const BOSS_DRONES = 1.4;
export const BOSS_PART_HP = 1.3;
export const BOSS_CORE_HP = 2;

/** A Dreadnought as a design, from its drawing. Whatever can be upgraded is, to
 *  its tier or as far as it goes. */
export function bossDesign(tier = 1): Design {
  return drawnDesign(BOSS_TIERS[tier - 1]!, tier);
}

/** The same for any drawing, with its parts at this level. */
export function drawnDesign({ hull, levels, drones }: BossTier, tier: number): Design {
  const modules: Design["modules"] = [];
  const coreRow = hull.findIndex((row) => row.includes("@"));
  const coreCol = hull[coreRow]!.indexOf("@");
  hull.forEach((row, y) => {
    [...row].forEach((mark, x) => {
      const kind = BOSS_KEY[mark];
      if (kind) modules.push({ kind, gx: x - coreCol, gy: y - coreRow, level: levels[kind] ?? (MODULE_KIND_META[kind]!.upgradable ? Math.min(tier, MAX_MODULE_LEVEL) : 1) });
    });
  });
  const counts = new Map<string, number>();
  for (const kind of drones) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return { modules, drones: [...counts].flatMap(([kind, n]) => Array<string>(Math.round(n * BOSS_DRONES)).fill(kind)) };
}

/** Which tier comes for this many pilots: up to one each, the higher ones
 *  more often. `roll` is from 0 to 1. */
export function bossTier(pilots: number, roll: number): number {
  const top = Math.min(BOSS_TIERS.length, Math.max(1, pilots));
  let left = roll * ((top * (top + 1)) / 2);
  for (let tier = top; tier > 1; tier--) {
    left -= tier;
    if (left < 0) return tier;
  }
  return 1;
}

/** What beats a ship with this many fighting drones to its parts. In simulated
 *  fights saws did best against a swarm, and drones against everything else. */
export function counterTo(fighters: number, parts: number): Style {
  return fighters >= parts * SWARM_SHARE ? STYLES[2]! : STYLES[1]!;
}
const SWARM_SHARE = 0.4;

/** For tests and tuning. */
export const PIRATE_STYLES: readonly Style[] = STYLES;
