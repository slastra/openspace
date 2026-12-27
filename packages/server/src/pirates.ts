import {
  DERELICT_PARTS,
  type ArenaState,
  type GameEvent,
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MIN,
  MODULE_KIND_META,
  type ModuleKindName,
  PIRATE_COLOR,
  PIRATE_ID_PREFIX,
  PLAYER_FULL_SPEED_DIST,
  PLAYER_INPUT_DEADZONE,
  PLAYER_SPEED,
  type Player,
  type PlayerInput,
  STARTING_SUPPLY_CAP,
  TICK_DT,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  asteroidRadius,
  clamp,
  CORE_REACH,
  liveCores,
  firstCellHit,
  hullDragFactor,
  hullRadius,
  isGun,
  isFixedGun,
  isSaw,
  isPilot,
  isPirate,
  jumpRange,
  openCells,
  MAX_MODULE_LEVEL,
  moduleLevel,
  upgradeCost,
  openShare,
  shortestAngleDelta,
} from "@openspace/shared";
import { shipWorth } from "./core-blast.js";
import type { Hull } from "./simulation.js";

/**
 * Pirates: ships without a pilot, so there is always somebody to fight. Each
 * is an ordinary `Player` in the state, with a hull and drones bought from a
 * budget matched to the pilot it was sent after, and flown by queueing the
 * same inputs a client would send. Everything else (damage, break-off,
 * salvage, claiming its drones) is the normal game.
 */

/** What the pirates need from the room that hosts them. */
export interface PirateHost {
  readonly state: ArenaState;
  hullOf(id: string): Hull;
  /** Put a bare ship in the arena, or null when it is full. */
  addShip(id: string, name: string, color: string, at: { x: number; y: number }): Player | null;
  removeShip(id: string): void;
  /** A finished module, free of charge. */
  addModule(ship: Player, kind: string, gx: number, gy: number, level?: number): void;
  addDrone(ship: Player, kind: string): void;
  queueOf(id: string): PlayerInput[] | undefined;
  /** Ship slots nobody holds. */
  freeSlots(): number;
  /** Put this many cores aboard, on top of the one in `hasCore`. */
  stowCores(shipId: string, count: number): void;
  /** The derelict, while there is one. */
  derelict(): Player | null;
  /** The part of that ship nearest to a point. */
  nearestPart(shipId: string, to: Point): string;
  tell(playerId: string, event: GameEvent): void;
  /** The pilot with a bounty on them, if any (bounty.ts). */
  wanted(): Player | null;
  /** Set a pirate on a pilot, as if they had hurt it. */
  provoke(pirateId: string, pilotId: string): void;
  /** Name the one ship a pirate will land its jump inside (`jumpCrash`), or
   *  null for none. */
  ram(pirateId: string, preyId: string | null): void;
}

/** How a design likes to fight. */
interface Style {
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
}

const STYLES: Style[] = [
  { modules: ["armor", "turret", "engine", "armor", "turret", "medbay"], drones: ["repair"], hullShare: 0.9, tactic: "orbit", range: 300, handicap: 0.9 },
  { modules: ["bay", "hull", "hull", "armor", "hull", "hull", "engine"], drones: ["gunner", "laser", "gunner", "shielder"], hullShare: 0.5, tactic: "orbit", range: 480 },
  { modules: ["armor", "saw", "hull", "engine", "armor", "hull", "bay"], drones: ["rammer", "rammer", "rammer", "gunner"], hullShare: 0.65, tactic: "ram", range: 130 },
  { modules: ["armor", "cannon", "armor", "engine", "armor"], drones: ["gunner", "repair"], hullShare: 0.85, tactic: "runs", range: 380 },
];

/** One size of Dreadnought. */
interface BossTier {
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
const bossStyle = (range: number): Style => ({ modules: [], drones: [], hullShare: 1, tactic: "orbit", range });

/**
 * The Dreadnought: one ship everybody can see on the map, too tough for a lone
 * beginner and worth the trouble. The more pilots, the higher the tiers that
 * come (`bossTier`), and a tier n carries n cores. Tiers 3 and 4 have a
 * claw on each wing, and tier 4 a spear between them.
 */
const BOSS_TIERS: readonly BossTier[] = [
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
const BOSS_KEY: Record<string, ModuleKindName> = {
  H: "hull", A: "armor", T: "turret", B: "bay", M: "medbay", E: "engine", K: "cannon", S: "subcore",
};
const BOSS_FIRST_SECONDS = 150;
const BOSS_AGAIN_SECONDS = 180;
/** It guards the spot where it arrived, and gives up on whoever leads it this
 *  far from there. */
const BOSS_POST_RANGE = 2200;
/** How often pilots are told where it is, for their maps. */
const BOSS_REPORT_TICKS = 60;

/** Ranks by budget: what a pilot sees on the name tag. */
const RANKS: [minBudget: number, name: string][] = [
  [230, "Warlord"],
  [140, "Marauder"],
  [75, "Corsair"],
  [40, "Raider"],
  [0, "Scrapper"],
];
const MIN_BUDGET = 16;
const MAX_BUDGET = 480;
/** A pirate's budget as a share of its mark's worth: easy on small ships,
 *  a fair fight or worse for one worth VETERAN_WORTH and up. */
const BUDGET_SHARE: [low: number, high: number] = [0.5, 1.1];
const VETERAN_SHARE: [low: number, high: number] = [0.85, 1.35];
const VETERAN_WORTH = 250;
/** With a pilot worth this much around, more of them come by. */
const PACK_WORTH = 120;

const MAX_PIRATES = 5;
/** Slots pirates never take, so a pilot can always join. */
const RESERVED_SLOTS = 1;
const FIRST_SPAWN_SECONDS = 25;
const SPAWN_SECONDS = 14;
/** They arrive out of sight of their mark, but not far. */
const SPAWN_DISTANCE: [number, number] = [2100, 2700];
const LOSE_RANGE = 4200;
/** A pirate with no pilot this near for a while leaves the arena. */
const LEASH_RANGE = 5500;
const LEASH_SECONDS = 30;
/** Out of every pilot's sight, so it isn't seen to vanish. */
const SATED_LEAVES_AT = 1900;
const RETHINK_TICKS = 12;
const EDGE_MARGIN = 700;
/** How much room it leaves pilots there. */
const CLAIMANT_SPACING = 30;
/** What it brings along to carry off the salvage. */
const CLAIMANT_MINERS = 4;
/** Its guns start on the derelict this far from its hull. */
const SALVAGE_RANGE = 420;
/** How fast it goes round once it is there. */
const CLAIMANT_THROTTLE = 0.3;
/** Pirates leave this share of its parts, and its core, for the pilots: it
 *  only ever goes for good when a pilot sees to it. */
const LEAVE_SHARE = 0.6;
/** A pirate this near the derelict may go for it. */
const CLAIM_RANGE = 9000;
/** A bounty stands this long before a pirate wants it, and after one has
 *  failed it is this long until the next. */
const HUNT_AFTER_SECONDS = 45;
const HUNT_AGAIN_SECONDS = 90;
/** The hunter opens fire from this far on. */
const HUNT_SIGHT = 2200;
/** Clear space pirates like to keep between each other's hulls, */
const PACK_SPACING = 160;
/** and between theirs and a rock. */
const ROCK_SPACING = 45;
/** How far ahead they watch for either. */
const LOOK_AHEAD = 320;
/** Headings weighed at each step. */
const HEADINGS = 24;
/** Fastest they change course (radians/s). */
const TURN_RATE = 4;
/** How much better another way round has to look before one gives up the way
 *  it is going. */
const CHANGE_OF_MIND = 0.6;
/** Courses this close (radians) count as the same way round. */
const NEARBY_COURSE = 0.6;
/** Ticks of being turned aside before one circles the other way. */
const BLOCKED_TICKS = 50;
/** It gives each way round at least this long. */
const SPIN_SECONDS = 8;
/** A run starts this many ranges out, and breaks off at the range itself. */
const RUN_FROM = 2.4;

/** Pirates below this budget (Scrappers) never jump. */
const JUMPER_BUDGET = 40;
/** Odds of taking a jump it would like, each time it thinks about it. */
const JUMP_CHANCE = 0.35;
/** Farthest they jump. A pilot can go farther, which is one way to lose them. */
const PIRATE_JUMP_MAX = 800;
/** Room left between a jump at a pilot and the range it fights at. */
const JUMP_SHORT_BY = 90;
const FLEE_HP_FRAC = 0.4;
const FLEE_SECONDS = 7;

/** Speed they drift about at while nobody has provoked them. */
const CRUISE = 0.45;
/** Room they give pilots they have no quarrel with. */
const POLITE_SPACING = 220;

/** A pirate with nothing left to shoot rams. After a hit it backs off this
 *  long for another run-up. */
const RUN_UP_SECONDS = 1.6;
/** So does one that only leans on its prey: hulls this near each other, for
 *  this many ticks. */
const LEANING_TICKS = 15;
const LEANING_GAP = 25;
/** How far into its prey a ramming pirate means to land when it jumps. */
const RAM_DEPTH = 64;
/** From within this distance it flies up to where its jump reaches its prey. */
const RAM_FLY_WITHIN = 1600;
/** One that gets no farther than this in STUCK_SECONDS is wedged, between its
 *  prey and a rock say, and pulls back before coming in again. */
const STUCK_DISTANCE = 14;
const STUCK_SECONDS = 1;
const UNSTICK_SECONDS = 1.2;
/** Farthest ahead it reckons where its target is going. */
const INTERCEPT_SECONDS = 1.2;

/** Modules a pirate carries at most, and how many more with each sub core. */
const PIRATE_MODULES = 22;
const MODULES_PER_SUB_CORE = 11;
/** They stop at this many: more is for pilots, and the boss. */
const PIRATE_SUB_CORES = 2;
/** Modules on the hull before the first sub core goes on. */
const SUB_CORE_AFTER = 14;
/** Share of the other modules that go on before the guns. */
const GUNS_AFTER = 0.7;
/** Share of its field a gun must have open to be worth its place. */
const GUN_NEEDS_CLEAR: Record<string, number> = { turret: 0.24, cannon: 0.5, saw: 0.9 };

/** What a sub core counts for in a pirate's budget: theirs is a plain one. */
export const SUB_CORE_BUDGET = 30;

/** What they shoot at, best first. They stay with one part of a ship until it
 *  is gone, out of sight behind the rest, or this long has passed. */
const AIM_ORDER = ["subcore", "cannon", "turret", "shield", "bay", "medbay", "engine"];
const AIM_SECONDS = 6;

interface Point {
  x: number;
  y: number;
}

interface Brain {
  /** Has been given miners for the derelict. */
  hasMiners: boolean;
  id: string;
  style: Style;
  budget: number;
  preyId: string;
  /** Which way round it circles. */
  spin: 1 | -1;
  /** Course it is flying (radians), */
  heading: number;
  /** and the one it has settled on and is turning to. */
  course: number;
  blockedTicks: number;
  spinUntil: number;
  /** Ticks until the jump it is charging goes off; 0 when it isn't. */
  jumpTicks: number;
  /** Ticks it has charged the jump it is making. */
  jumpCharged: number;
  /** How far from its prey that jump is meant to land. */
  jumpShortBy: number;
  jumpAway: boolean;
  /** On a run: still closing in, or breaking away. */
  closing: boolean;
  fleeUntil: number;
  hasFled: boolean;
  /** Nothing left to shoot with: it rams instead. */
  desperate: boolean;
  /** Backing off for another run at its prey until then. */
  runUpUntil: number;
  crashesSeen: number;
  /** Ticks it has leaned on its prey without hitting it. */
  leaning: number;
  aimUntil: number;
  /** Where it was when it last got anywhere, and when. */
  anchor: Point;
  anchoredAt: number;
  unstickUntil: number;
  lonelySince: number;
  /** Got its kill: on its way out, which leaves the wreck to its owner. */
  sated: boolean;
  goal: { x: number; y: number };
  /** The boss's: where it stands guard. */
  post: { x: number; y: number } | null;
  /** Spreads the thinking of several pirates over different ticks. */
  phase: number;
  seq: number;
}

export function rankOf(budget: number): string {
  return RANKS.find(([min]) => budget >= min)![1];
}

export interface Design {
  modules: { kind: ModuleKindName; gx: number; gy: number; level?: number }[];
  drones: string[];
}

/** Where a design puts its next module: near the core, armor toward the bow,
 *  in mirrored pairs, and guns where they can see. */
function bestCell(kind: string, modules: Design["modules"]): { gx: number; gy: number } | null {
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
        ? Math.abs(Math.hypot(c.gx, c.gy) - CORE_REACH) * 2 +
          Math.abs(c.gx) +
          // One on each side.
          modules.filter((m) => m.kind === "subcore" && Math.sign(m.gy) === Math.sign(c.gy)).length * 20
        : Math.min(...cores.map((core, i) => Math.hypot(c.gx - core.gx, (c.gy - core.gy) * 1.1) + (i > 0 ? 0.6 : 0))) -
          bow * c.gx * 0.55;
    if (c.gy !== 0 && modules.some((m) => m.kind === kind && m.gx === c.gx && m.gy === -c.gy)) score -= 1.5;
    if (gun) {
      score += (1 - openShare({ ...c, kind }, modules)) * (isFixedGun(kind) ? 12 : 8);
    }
    // Nor in the way of a gun that is already there.
    for (const m of modules) {
      const ahead = c.gx - m.gx;
      const aside = Math.abs(c.gy - m.gy);
      if (m.kind === "cannon" && ahead > 0 && aside <= ahead * 0.3 + 0.7) score += 12;
      // A saw has to be what touches the prey first.
      else if (m.kind === "saw" && ahead >= 1 && aside <= 1) score += aside === 0 ? 20 : 6;
      else if (m.kind === "turret" && Math.max(Math.abs(ahead), aside) === 1) score += ahead === 0 || aside === 0 ? 3 : 1.5;
    }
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
  let supply = STARTING_SUPPLY_CAP;
  // The first engine is free, as a pilot's is.
  const kinds: ModuleKindName[] = ["engine"];
  let subCores = 0;
  const count = (kind: string) => kinds.filter((k) => k === kind).length;
  for (let skipped = 0, i = 0; skipped < style.modules.length; i++) {
    if (
      subCores < PIRATE_SUB_CORES &&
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
    supply += meta.supplyContribution;
  }
  // Guns go on once there is an outside to mount them on, and the last pieces
  // around them.
  const guns = kinds.filter((k) => isGun(MODULE_KIND_META[k]));
  const order = kinds.filter((k) => !guns.includes(k));
  for (let i = 0; i < subCores; i++) order.splice(SUB_CORE_AFTER + i * 4, 0, "subcore");
  order.splice(Math.ceil(order.length * GUNS_AFTER), 0, ...guns);
  for (const kind of order) {
    const cell = bestCell(kind, design.modules);
    if (cell) design.modules.push({ kind, ...cell });
  }
  // A big one buys more guns than it has clear spots for. Those walled in are
  // armor instead, which costs less.
  for (const m of design.modules) {
    const clear = GUN_NEEDS_CLEAR[m.kind];
    if (clear !== undefined && openShare(m, design.modules) < clear) m.kind = "armor";
  }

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

/** A Dreadnought as a design, from its drawing. Whatever can be upgraded is, to
 *  its tier or as far as it goes. */
export function bossDesign(tier = 1): Design {
  const { hull, levels, drones } = BOSS_TIERS[tier - 1]!;
  const modules: Design["modules"] = [];
  const coreRow = hull.findIndex((row) => row.includes("@"));
  const coreCol = hull[coreRow]!.indexOf("@");
  hull.forEach((row, y) => {
    [...row].forEach((mark, x) => {
      const kind = BOSS_KEY[mark];
      if (kind) modules.push({ kind, gx: x - coreCol, gy: y - coreRow, level: levels[kind] ?? (MODULE_KIND_META[kind]!.upgradable ? Math.min(tier, MAX_MODULE_LEVEL) : 1) });
    });
  });
  return { modules, drones: [...drones] };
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

export class Pirates {
  private readonly brains = new Map<string, Brain>();
  private counter = 0;
  private nextSpawnAt = 0;
  private nextBossAt = 0;
  private bossId = "";
  private bossCores = 1;
  /** The one that has gone to take the derelict apart. */
  private claimantId = "";
  /** The pilot with the bounty, the pirate after them, and when to send one. */
  private hunted = "";
  private hunterId = "";
  private nextHuntAt = 0;
  private tick = 0;

  constructor(
    private readonly host: PirateHost,
    private readonly random: () => number = Math.random,
  ) {}

  get size(): number {
    return this.brains.size;
  }

  /** Free a slot for a pilot: the pirate farthest from anyone goes. */
  makeRoom(): void {
    const pilots = this.pilots();
    let pick: string | null = null;
    let farthest = -1;
    for (const id of this.brains.keys()) {
      if (id === this.bossId && this.brains.size > 1) continue;
      const ship = this.host.state.players.get(id);
      const d = !ship || ship.hp <= 0 ? Infinity : nearest(ship, pilots).distance;
      if (d <= farthest) continue;
      farthest = d;
      pick = id;
    }
    if (pick) this.remove(pick);
  }

  /** Run before the simulation step, so inputs apply this tick. */
  update(): void {
    this.tick++;
    const { state } = this.host;
    const now = state.serverTime;
    const pilots = this.pilots();
    if (pilots.length === 0) this.nextSpawnAt = 0;
    else if (this.nextSpawnAt === 0) this.nextSpawnAt = now + FIRST_SPAWN_SECONDS * 1000;
    else if (now >= this.nextSpawnAt) {
      this.nextSpawnAt = now + SPAWN_SECONDS * 1000;
      this.spawnFor(pilots);
    }

    this.runBoss(pilots, now);
    this.pickClaimant();
    this.pickHunter(now);

    for (const brain of [...this.brains.values()]) {
      const ship = state.players.get(brain.id);
      if (!ship) {
        this.brains.delete(brain.id);
        this.host.ram(brain.id, null);
        continue;
      }
      if (ship.hp <= 0) {
        // Keeps its slot while its wreck does: the drones there are its own
        // until somebody claims them.
        if (![...state.wreckages.values()].some((w) => w.ownerId === brain.id)) this.remove(brain.id);
        continue;
      }
      const near = nearest(ship, pilots);
      if (near.distance > LEASH_RANGE && !brain.post && brain.id !== this.claimantId && brain.id !== this.hunterId) {
        brain.lonelySince ||= now;
        if (now - brain.lonelySince > LEASH_SECONDS * 1000) {
          this.remove(brain.id);
          continue;
        }
      } else brain.lonelySince = 0;
      if ((this.tick + brain.phase) % RETHINK_TICKS === 0) this.rethink(brain, ship, pilots, now);
      if (!this.brains.has(brain.id)) continue;
      this.fly(brain, ship, now);
    }
  }

  /** While there is enough of a derelict, the nearest free pirate goes for it. */
  private pickClaimant() {
    const wreck = this.host.derelict();
    if (!wreck || this.host.hullOf(wreck.id).modules.length <= DERELICT_PARTS.length * LEAVE_SHARE) {
      this.claimantId = "";
      return;
    }
    if (this.brains.has(this.claimantId) && !this.brains.get(this.claimantId)!.sated) return;
    this.claimantId = "";
    let closest = CLAIM_RANGE;
    let claimant: Player | null = null;
    for (const brain of this.brains.values()) {
      const ship = this.host.state.players.get(brain.id);
      if (!ship || ship.hp <= 0 || brain.post || brain.sated || brain.preyId) continue;
      const d = Math.hypot(ship.x - wreck.x, ship.y - wreck.y);
      if (d >= closest) continue;
      closest = d;
      claimant = ship;
    }
    if (!claimant) return;
    this.claimantId = claimant.id;
    const brain = this.brains.get(claimant.id)!;
    brain.goal = { x: claimant.x, y: claimant.y };
    if (brain.hasMiners) return;
    brain.hasMiners = true;
    claimant.supplyCap += CLAIMANT_MINERS * (UNIT_KIND_META.miner?.supplyCost ?? 1);
    for (let i = 0; i < CLAIMANT_MINERS; i++) this.host.addDrone(claimant, "miner");
  }

  /** The nearest free pirate goes for the pilot with the bounty. */
  private pickHunter(now: number) {
    const mark = this.host.wanted();
    if (mark?.id !== this.hunted) {
      this.hunted = mark?.id ?? "";
      this.hunterId = "";
      this.nextHuntAt = now + HUNT_AFTER_SECONDS * 1000;
    }
    if (!mark) return;
    if (this.hunterId) {
      const hunter = this.host.state.players.get(this.hunterId);
      if (this.brains.has(this.hunterId) && hunter && hunter.hp > 0) return;
      this.hunterId = "";
      this.nextHuntAt = now + HUNT_AGAIN_SECONDS * 1000;
    }
    if (now < this.nextHuntAt) return;
    let closest = CLAIM_RANGE;
    for (const brain of this.brains.values()) {
      const ship = this.host.state.players.get(brain.id);
      if (!ship || ship.hp <= 0 || brain.post || brain.sated || brain.preyId || brain.id === this.claimantId) continue;
      const d = Math.hypot(ship.x - mark.x, ship.y - mark.y);
      if (d >= closest) continue;
      closest = d;
      this.hunterId = brain.id;
    }
  }

  private pilots(): Player[] {
    return [...this.host.state.players.values()].filter((p) => isPilot(p.id));
  }

  private remove(id: string) {
    this.brains.delete(id);
    this.host.ram(id, null);
    this.host.removeShip(id);
  }

  private between([low, high]: [number, number]): number {
    return low + this.random() * (high - low);
  }

  private spawnFor(pilots: Player[]) {
    // A couple around while everybody is small, and more once somebody isn't.
    const grown = pilots.some((p) => shipWorth(this.host.state, p.id) > PACK_WORTH);
    const room = Math.min(MAX_PIRATES, pilots.length + (grown ? 3 : 1));
    const roaming = this.brains.size - (this.bossId ? 1 : 0);
    if (roaming >= room || this.host.freeSlots() <= RESERVED_SLOTS) return;
    const marks = pilots.filter((p) => p.hp > 0);
    const mark = marks[Math.floor(this.random() * marks.length)];
    if (!mark) return;
    const at = this.arrival(mark);
    if (!at) return;
    const worth = shipWorth(this.host.state, mark.id);
    const style = STYLES[Math.floor(this.random() * STYLES.length)]!;
    const seasoned = Math.min(1, worth / VETERAN_WORTH);
    const easy = this.between(BUDGET_SHARE);
    const share = (easy + (this.between(VETERAN_SHARE) - easy) * seasoned) * (style.handicap ?? 1);
    this.spawn(Math.round(Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, worth * share))), style, at);
  }

  /** Bring the Dreadnought in when it's due, and report where it is. */
  private runBoss(pilots: Player[], now: number) {
    const boss = this.host.state.players.get(this.bossId);
    if (boss && boss.hp > 0) {
      if (this.tick % BOSS_REPORT_TICKS === 0) this.report(boss, pilots, false);
      return;
    }
    if (this.bossId) {
      this.bossId = "";
      this.nextBossAt = now + BOSS_AGAIN_SECONDS * 1000;
    }
    if (pilots.length === 0) {
      this.nextBossAt = 0;
      return;
    }
    if (this.nextBossAt === 0) this.nextBossAt = now + BOSS_FIRST_SECONDS * 1000;
    if (now < this.nextBossAt || this.host.freeSlots() <= RESERVED_SLOTS) return;
    const near = pilots[Math.floor(this.random() * pilots.length)]!;
    const tier = bossTier(pilots.length, this.random());
    const at = this.arrival(near, hullRadius(bossDesign(tier).modules));
    if (at) this.spawnBoss(at, tier);
  }

  spawnBoss(at: { x: number; y: number }, tier = 1): string | null {
    const { name, color, style, hp, credits } = BOSS_TIERS[tier - 1]!;
    const id = this.enter(name, 0, style, bossDesign(tier), at, color);
    const ship = id ? this.host.state.players.get(id) : undefined;
    if (!id || !ship) return null;
    ship.hp = ship.maxHp = hp;
    ship.credits = credits;
    ship.hasCore = true; // the prize for sinking it
    this.host.stowCores(id, tier - 1);
    this.brains.get(id)!.post = { ...at };
    this.bossId = id;
    this.bossCores = tier;
    this.report(ship, this.pilots(), true);
    return id;
  }

  private report(boss: Player, pilots: Player[], arrived: boolean) {
    const event: GameEvent = { kind: "boss", name: boss.name, color: boss.color, x: Math.round(boss.x), y: Math.round(boss.y), cores: this.bossCores, arrived };
    for (const p of pilots) this.host.tell(p.id, event);
  }

  /** Bring one in. Returns its id, or null when the arena is full. */
  spawn(budget: number, style: Style, at: { x: number; y: number }): string | null {
    return this.enter(rankOf(budget), budget, style, designPirate(style, budget), at);
  }

  private enter(name: string, budget: number, style: Style, design: Design, at: { x: number; y: number }, color = PIRATE_COLOR): string | null {
    const id = `${PIRATE_ID_PREFIX}${++this.counter}`;
    const ship = this.host.addShip(id, name, color, at);
    if (!ship) return null;
    for (const m of design.modules) this.host.addModule(ship, m.kind, m.gx, m.gy, m.level);
    for (const kind of design.drones) this.host.addDrone(ship, kind);
    ship.credits = Math.round(5 + budget * 0.25);
    ship.invulnerableUntil = 0;
    this.brains.set(id, {
      id,
      style,
      budget,
      preyId: "",
      spin: this.random() < 0.5 ? 1 : -1,
      heading: 0,
      course: 0,
      blockedTicks: 0,
      spinUntil: 0,
      jumpTicks: 0,
      jumpCharged: 0,
      jumpShortBy: 0,
      jumpAway: false,
      closing: true,
      fleeUntil: 0,
      hasFled: false,
      desperate: false,
      runUpUntil: 0,
      crashesSeen: 0,
      leaning: 0,
      aimUntil: 0,
      anchor: { ...at },
      anchoredAt: 0,
      unstickUntil: 0,
      lonelySince: 0,
      sated: false,
      goal: { ...at },
      post: null,
      phase: this.counter,
      hasMiners: false,
      seq: 0,
    });
    return id;
  }

  /** Somewhere just out of the mark's sight, clear of rocks, ships and walls. */
  /** A clear spot off this pilot's screen for a ship this big. */
  private arrival(mark: Player, radius = 0): { x: number; y: number } | null {
    for (let i = 0; i < 16; i++) {
      const angle = this.random() * Math.PI * 2;
      const d = this.between(SPAWN_DISTANCE);
      const x = mark.x + Math.cos(angle) * d;
      const y = mark.y + Math.sin(angle) * d;
      if (x < EDGE_MARGIN || y < EDGE_MARGIN || x > WORLD_WIDTH - EDGE_MARGIN || y > WORLD_HEIGHT - EDGE_MARGIN) continue;
      let clear = true;
      for (const a of this.host.state.asteroids.values()) {
        if (Math.hypot(a.x - x, a.y - y) < a.radius + Math.max(260, radius + ROCK_SPACING)) clear = false;
      }
      for (const p of this.host.state.players.values()) {
        if (Math.hypot(p.x - x, p.y - y) < (isPirate(p.id) ? 900 : SPAWN_DISTANCE[0] - 200)) clear = false;
      }
      if (clear) return { x, y };
    }
    return null;
  }

  /** Pick prey and moods, a few times a second. */
  private rethink(brain: Brain, ship: Player, pilots: Player[], now: number) {
    const { state } = this.host;
    const before = brain.preyId;
    const wasDesperate = brain.desperate;
    const foes = this.foesOf(brain, ship);
    brain.desperate = foes.length > 0 && this.disarmed(brain.id);
    if (brain.post) this.guard(brain, ship, foes, brain.post);
    else this.roam(brain, ship, pilots, foes, now);
    this.host.ram(brain.id, brain.desperate && brain.preyId ? brain.preyId : null);
    const prey = state.players.get(brain.preyId);
    this.takeAim(brain, ship, prey, now);
    if (prey && (brain.preyId !== before || brain.desperate !== wasDesperate)) {
      this.host.tell(brain.preyId, { kind: "hunted", name: ship.name, color: ship.color, ramming: brain.desperate, bounty: brain.id === this.hunterId && prey.id === this.hunted });
    }
  }

  /** Those who provoked it, nearest first. */
  private foesOf(brain: Brain, ship: Player): Player[] {
    const foes: Player[] = [];
    for (const id of ship.foes.split(" ")) {
      const p = this.host.state.players.get(id);
      if (!p || (p.hp <= 0 && id !== brain.preyId)) continue;
      foes.push(p);
    }
    const d = (p: Player) => Math.hypot(p.x - ship.x, p.y - ship.y);
    return foes.sort((a, b) => d(a) - d(b));
  }

  /** Whether it has no gun and no fighting drone left. */
  private disarmed(id: string): boolean {
    if (this.host.hullOf(id).modules.some((m) => m.hp > 0 && isGun(MODULE_KIND_META[m.kind]))) return false;
    for (const u of this.host.state.units.values()) {
      if (u.ownerId !== id || u.hp <= 0) continue;
      const meta = UNIT_KIND_META[u.kind];
      if (meta && (meta.role === "attack" || (meta.abilityDamage ?? 0) > 0)) return false;
    }
    return true;
  }

  /** Order its guns and drones onto one part of its prey, the most dangerous
   *  one that isn't covered by others, and leave them on it for a while. */
  private takeAim(brain: Brain, ship: Player, prey: Player | undefined, now: number) {
    if (!prey || prey.hp <= 0) {
      const wreck = brain.id === this.claimantId ? this.host.derelict() : null;
      ship.focusTargetId = wreck && this.isAt(wreck, ship) ? this.host.nearestPart(wreck.id, ship) : "";
      return;
    }
    const live = this.host.hullOf(prey.id).modules.filter((m) => m.hp > 0);
    const exposed = (m: { x: number; y: number; id: string }) => {
      const hit = firstCellHit(prey, live, ship, m);
      return !hit || hit.cell?.id === m.id;
    };
    const held = live.find((m) => m.id === ship.focusTargetId);
    if (now < brain.aimUntil && (held ? exposed(held) : ship.focusTargetId === prey.id)) return;
    const rank = (kind: string) => AIM_ORDER.indexOf(kind);
    const pick = live
      .filter((m) => rank(m.kind) >= 0 && exposed(m))
      .sort(
        (a, b) =>
          rank(a.kind) - rank(b.kind) ||
          Math.hypot(a.x - ship.x, a.y - ship.y) - Math.hypot(b.x - ship.x, b.y - ship.y),
      )[0];
    ship.focusTargetId = pick?.id ?? prey.id;
    brain.aimUntil = now + AIM_SECONDS * 1000;
  }

  /** Whether it is close enough to the derelict to work on it. */
  private isAt(wreck: Player, ship: Player): boolean {
    const reach = this.host.hullOf(wreck.id).radius + this.host.hullOf(ship.id).radius;
    return Math.hypot(ship.x - wreck.x, ship.y - wreck.y) < reach + SALVAGE_RANGE;
  }

  /** Any pirate but the boss: about its own business, or after whoever hurt it. */
  private roam(brain: Brain, ship: Player, pilots: Player[], foes: Player[], now: number) {
    const { state } = this.host;
    if (!brain.hasFled && !brain.desperate && ship.hp < ship.maxHp * FLEE_HP_FRAC) {
      brain.hasFled = true;
      brain.fleeUntil = now + FLEE_SECONDS * 1000;
    }

    const held = state.players.get(brain.preyId);
    if (brain.preyId && (!held || held.hp <= 0)) brain.sated = true;
    if (brain.sated) {
      brain.preyId = "";
      const { ship: from, distance } = nearest(ship, pilots);
      if (!from || distance > SATED_LEAVES_AT) {
        this.remove(brain.id);
        return;
      }
      const d = distance || 1;
      brain.goal = { x: ship.x + ((ship.x - from.x) / d) * 1500, y: ship.y + ((ship.y - from.y) / d) * 1500 };
      return;
    }
    const mark = brain.id === this.hunterId ? this.host.wanted() : null;
    // Again and again, or its grudge would cool.
    if (mark && Math.hypot(mark.x - ship.x, mark.y - ship.y) < HUNT_SIGHT) this.host.provoke(brain.id, mark.id);
    // It stays with the one it is after while they are in reach.
    const inReach = (p: Player) => p.hp > 0 && Math.hypot(p.x - ship.x, p.y - ship.y) < LOSE_RANGE;
    const next = held && foes.includes(held) && inReach(held) ? held : foes.find(inReach);
    if (next && next.id !== brain.preyId) {
      // All go round the same way, or they would keep meeting head on.
      const mate = this.packOn(next.id)[0];
      if (mate) brain.spin = mate.spin;
    }
    brain.preyId = next?.id ?? "";
    if (next) return;
    if (mark) {
      brain.goal = { x: mark.x, y: mark.y };
      return;
    }
    const wreck = brain.id === this.claimantId ? this.host.derelict() : null;
    if (wreck) {
      // Round it, just clear of its ends.
      const angle = Math.atan2(ship.y - wreck.y, ship.x - wreck.x) + brain.spin * 0.7;
      const d = this.host.hullOf(wreck.id).radius + this.host.hullOf(brain.id).radius + ROCK_SPACING + 40;
      brain.goal = { x: wreck.x + Math.cos(angle) * d, y: wreck.y + Math.sin(angle) * d };
      return;
    }
    // At peace: drift between spots near whoever is around.
    if (Math.hypot(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const around = nearest(ship, pilots).ship ?? ship;
      const angle = this.random() * Math.PI * 2;
      const d = 1300 + this.random() * 900;
      brain.goal = {
        x: Math.min(WORLD_WIDTH - EDGE_MARGIN, Math.max(EDGE_MARGIN, around.x + Math.cos(angle) * d)),
        y: Math.min(WORLD_HEIGHT - EDGE_MARGIN, Math.max(EDGE_MARGIN, around.y + Math.sin(angle) * d)),
      };
    }
  }

  /** The boss's mind: hold the post, and see off whoever attacks it. */
  private guard(brain: Brain, ship: Player, foes: Player[], post: { x: number; y: number }) {
    const before = brain.preyId;
    const prey = foes.find((p) => p.hp > 0 && Math.hypot(p.x - post.x, p.y - post.y) <= BOSS_POST_RANGE);
    brain.preyId = prey?.id ?? "";
    if (!prey && before) brain.goal = { ...post };
    if (!brain.preyId && Math.hypot(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const angle = this.random() * Math.PI * 2;
      brain.goal = { x: post.x + Math.cos(angle) * 500, y: post.y + Math.sin(angle) * 500 };
    }
  }

  /** Everyone after this pilot. */
  private packOn(preyId: string): Brain[] {
    return [...this.brains.values()].filter((b) => b.preyId === preyId);
  }

  private intercept(ship: Player, prey: Player): Point {
    const speed = PLAYER_SPEED * hullDragFactor(this.host.hullOf(ship.id).weight);
    const seconds = Math.min(INTERCEPT_SECONDS, Math.hypot(prey.x - ship.x, prey.y - ship.y) / speed);
    return { x: prey.x + prey.movedVx * seconds, y: prey.y + prey.movedVy * seconds };
  }

  private fly(brain: Brain, ship: Player, now: number) {
    const queue = this.host.queueOf(brain.id);
    if (!queue) return;
    const { state } = this.host;
    const target = state.players.get(brain.preyId);
    // To ram a moving ship, fly at where it is going.
    const prey = target && brain.desperate ? this.intercept(ship, target) : target;
    if (!target || Math.hypot(ship.x - brain.anchor.x, ship.y - brain.anchor.y) > STUCK_DISTANCE) {
      brain.anchor = { x: ship.x, y: ship.y };
      brain.anchoredAt = now;
    } else if (now - brain.anchoredAt > STUCK_SECONDS * 1000) {
      brain.unstickUntil = now + UNSTICK_SECONDS * 1000;
      brain.anchoredAt = now;
    }
    const wedged = now < brain.unstickUntil;
    let vx = brain.goal.x - ship.x;
    let vy = brain.goal.y - ship.y;
    if (prey && target) {
      const dx = prey.x - ship.x;
      const dy = prey.y - ship.y;
      const d = Math.hypot(dx, dy) || 1;
      const { tactic, range } = brain.style;
      // Along the line to the prey: 1 closes in, -1 backs off.
      let pull = 1;
      let circle = 0;
      if (brain.crashesSeen !== ship.crashCount) {
        brain.crashesSeen = ship.crashCount;
        brain.runUpUntil = now + RUN_UP_SECONDS * 1000;
      }
      if (brain.desperate && now >= brain.runUpUntil) {
        // A crash sends it off on a run-up, so one that stays this near had none.
        const apart = Math.hypot(target.x - ship.x, target.y - ship.y);
        const near = apart < this.host.hullOf(ship.id).radius + this.host.hullOf(target.id).radius + LEANING_GAP;
        brain.leaning = near ? brain.leaning + 1 : 0;
        if (brain.leaning > LEANING_TICKS) brain.runUpUntil = now + RUN_UP_SECONDS * 1000;
      } else brain.leaning = 0;
      if (wedged) pull = -1;
      else if (brain.desperate) pull = now < brain.runUpUntil ? -1 : 1;
      else if (now < brain.fleeUntil) pull = -1;
      else if (tactic === "orbit") {
        pull = clamp((d - range) / 120, -1, 1);
        circle = brain.spin * (1 - Math.abs(pull) * 0.6);
      } else if (tactic === "runs") {
        if (brain.closing && d < range) brain.closing = false;
        else if (!brain.closing && d > range * RUN_FROM) brain.closing = true;
        pull = brain.closing ? 1 : -0.8;
        circle = brain.closing ? 0 : brain.spin * 0.6;
      } else if (d < range) pull = 0.3;
      vx = (dx / d) * pull - (dy / d) * circle;
      vy = (dy / d) * pull + (dx / d) * circle;
    }
    const want = Math.atan2(vy, vx);
    const heading = this.steer(brain, ship, want, prey);
    // Something keeps it from circling this way, or its guns are on the far side
    // of its own ship: go round the other way.
    const orbiting = prey && !brain.desperate && brain.style.tactic === "orbit";
    if (orbiting && (turnBetween(want, heading) > 0.9 || this.gunsBlind(brain, ship, prey))) {
      if (++brain.blockedTicks > BLOCKED_TICKS && now >= brain.spinUntil) {
        brain.spinUntil = now + SPIN_SECONDS * 1000;
        const spin = brain.spin === 1 ? -1 : 1;
        for (const other of this.packOn(brain.preyId)) {
          other.spin = spin;
          other.spinUntil = brain.spinUntil;
          other.blockedTicks = 0;
        }
      }
    } else if (brain.blockedTicks > 0) brain.blockedTicks--;

    // A rammer eases off to turn onto its prey and to stay on it, where at
    // full speed it would sail past and have to come round again.
    let throttle = prey || brain.sated || brain.id === this.hunterId ? 1 : CRUISE;
    const wreck = brain.id === this.claimantId && !prey ? this.host.derelict() : null;
    if (wreck) throttle = this.isAt(wreck, ship) ? CLAIMANT_THROTTLE : 1;
    if (prey && !wedged && !brain.desperate && brain.style.tactic === "ram" && now >= brain.fleeUntil) {
      const d = Math.hypot(prey.x - ship.x, prey.y - ship.y);
      const near = clamp((d - brain.style.range) / 200, 0, 1);
      throttle = Math.max(0.12, near + (1 - near) * 0.6 * Math.cos(turnBetween(want, heading)) * clamp(d / brain.style.range - 0.6, 0, 1));
    }

    const seq = ++brain.seq;
    const jump = this.jump(brain, ship, prey, seq, now);
    const angle = jump ? jump.angle : heading;
    const ahead = PLAYER_INPUT_DEADZONE + throttle * (PLAYER_FULL_SPEED_DIST - PLAYER_INPUT_DEADZONE);
    queue.length = 0;
    queue.push({
      seq,
      targetX: ship.x + Math.cos(angle) * ahead,
      targetY: ship.y + Math.sin(angle) * ahead,
      charge: jump !== null && !jump.go,
      jump: jump !== null && jump.go,
      weight: this.host.hullOf(brain.id).weight,
    });
  }

  /** Whether it has turrets close enough to fire, and none that sees a target. */
  private gunsBlind(brain: Brain, ship: Player, prey: Point): boolean {
    const turrets = this.host.hullOf(brain.id).modules.filter((m) => m.kind === "turret" && m.hp > 0);
    const reach = MODULE_KIND_META.turret!.abilityRange! * 0.9;
    return turrets.length > 0 && Math.hypot(prey.x - ship.x, prey.y - ship.y) < reach && turrets.every((m) => !m.targetId);
  }

  /**
   * The heading to fly, given the one it wants. Looks along a ring of
   * headings and takes the best: near the wanted one, near the current one,
   * and clear of rocks, other pirates and the edge of the world. Favoring the
   * current heading, and turning at a limited rate, is what keeps it from
   * dithering between two ways round a rock; so does sticking to a course
   * until another is clearly better.
   */
  private steer(brain: Brain, ship: Player, want: number, prey: Point | undefined): number {
    const reach = this.host.hullOf(brain.id).radius;
    // What lies behind the prey isn't in the way.
    const look = prey ? Math.min(LOOK_AHEAD, Math.hypot(prey.x - ship.x, prey.y - ship.y)) : LOOK_AHEAD;
    const obstacles: { dx: number; dy: number; clear: number; weight: number }[] = [];
    const consider = (o: { x: number; y: number }, clear: number, weight: number) => {
      const dx = o.x - ship.x;
      const dy = o.y - ship.y;
      if (Math.hypot(dx, dy) < look + clear) obstacles.push({ dx, dy, clear, weight });
    };
    for (const a of this.host.state.asteroids.values()) {
      if (!a.salvage) consider(a, asteroidRadius(a.radius, a.hp, a.maxHp) + reach + ROCK_SPACING, 3);
    }
    for (const other of this.brains.values()) {
      const mate = other === brain ? undefined : this.host.state.players.get(other.id);
      if (mate && mate.hp > 0) consider(mate, reach + this.host.hullOf(other.id).radius + PACK_SPACING, 1.2);
    }

    if (!prey) {
      // One at work on the derelict lets pilots come closer.
      const spacing = brain.id === this.claimantId ? CLAIMANT_SPACING : POLITE_SPACING;
      for (const p of this.pilots()) if (p.hp > 0) consider(p, reach + this.host.hullOf(p.id).radius + spacing, 2);
    }

    const wreck = this.host.derelict();
    if (wreck) consider(wreck, reach + this.host.hullOf(wreck.id).radius + ROCK_SPACING, 3);

    const rate = (angle: number): number => {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let score = Math.cos(angle - want) + 0.35 * Math.cos(angle - brain.heading);
      for (const o of obstacles) {
        const along = o.dx * cos + o.dy * sin;
        if (along <= 0) continue;
        const aside = Math.abs(o.dx * sin - o.dy * cos);
        if (aside >= o.clear) continue;
        // Worse the sooner it would touch, and the more squarely.
        const gap = Math.max(0, along - Math.sqrt(o.clear ** 2 - aside ** 2));
        score -= o.weight * Math.max(0, 1 - gap / look) * (0.4 + 0.6 * (1 - aside / o.clear));
      }
      const x = ship.x + cos * EDGE_MARGIN;
      const y = ship.y + sin * EDGE_MARGIN;
      const edge = Math.min(x, y, WORLD_WIDTH - x, WORLD_HEIGHT - y);
      if (edge < EDGE_MARGIN) score -= 3 * (1 - edge / EDGE_MARGIN);
      return score;
    };
    // It stays on its course, following small changes, unless another is
    // clearly better.
    let best = brain.course;
    let bestScore = -Infinity;
    for (let i = 0; i < HEADINGS; i++) {
      const angle = want + (i / HEADINGS) * Math.PI * 2;
      const near = turnBetween(angle, brain.course) < NEARBY_COURSE;
      const score = rate(angle) + (near ? CHANGE_OF_MIND : 0);
      if (score > bestScore) {
        bestScore = score;
        best = angle;
      }
    }
    brain.course = best;
    const turn = shortestAngleDelta(brain.heading, best);
    brain.heading += clamp(turn, -TURN_RATE * TICK_DT, TURN_RATE * TICK_DT);
    return brain.heading;
  }

  /** Whether it is charging or making a jump this tick, and which way.
   *  They jump by the same rules as pilots, warning included. */
  private jump(
    brain: Brain,
    ship: Player,
    prey: Point | undefined,
    seq: number,
    now: number,
  ): { angle: number; go: boolean } | null {
    if (brain.jumpTicks === 0) {
      if (!prey || brain.post || brain.budget < JUMPER_BUDGET || seq < ship.jumpReadySeq) return null;
      if ((this.tick + brain.phase) % RETHINK_TICKS !== 0) return null;
      const distance = Math.hypot(prey.x - ship.x, prey.y - ship.y);
      const range = this.jumpWish(brain, ship, distance, now);
      if (range === 0 || this.random() > JUMP_CHANCE) return null;
      brain.jumpAway = range < 0;
      brain.jumpTicks = chargeForRange(Math.abs(range));
      brain.jumpCharged = 0;
      brain.jumpShortBy = distance - range;
    }
    if (!prey) {
      brain.jumpTicks = 0; // it died or got away: let the charge go
      return null;
    }
    const angle = Math.atan2(prey.y - ship.y, prey.x - ship.x) + (brain.jumpAway ? Math.PI : 0);
    // It flies on as it charges, and its prey moves too, so the jump it
    // planned may by now carry it too far: let go as soon as it has enough.
    const charged = brain.jumpCharged++;
    if (!brain.jumpAway && charged >= JUMP_MIN_CHARGE_TICKS) {
      const left = Math.hypot(prey.x - ship.x, prey.y - ship.y) - brain.jumpShortBy;
      if (left < JUMP_RANGE_MIN / 2) {
        brain.jumpTicks = 0; // near enough to fly the rest
        return null;
      }
      if (jumpRange(charged) >= left) brain.jumpTicks = 1;
    }
    const go = --brain.jumpTicks === 0;
    if (go) brain.heading = angle;
    return { angle, go };
  }

  /** How far it would like to jump: toward its prey, away if negative. */
  private jumpWish(brain: Brain, ship: Player, distance: number, now: number): number {
    if (now < brain.fleeUntil) return distance < 900 ? -PIRATE_JUMP_MAX : 0;
    if (brain.desperate) {
      // Into its prey: what it lands on, it trades HP with (`jumpCrash`).
      const range = distance - this.host.hullOf(ship.id).radius - this.host.hullOf(brain.preyId).radius + RAM_DEPTH;
      if (now < brain.runUpUntil || range < JUMP_RANGE_MIN) return 0;
      // Too far to land on it: it flies nearer first, unless that is a long way.
      if (range > PIRATE_JUMP_MAX) return distance > RAM_FLY_WITHIN ? PIRATE_JUMP_MAX : 0;
      return range;
    }
    const { tactic, range } = brain.style;
    // Kept at arm's length by design, so it backs off when crowded.
    if (tactic === "orbit" && range > 400 && distance < range * 0.55) return -Math.max(JUMP_RANGE_MIN, range - distance);
    // Otherwise it closes in, to a little outside where it likes to fight.
    const gap = distance - range - JUMP_SHORT_BY;
    return gap > (tactic === "ram" ? JUMP_RANGE_MIN : 450) ? Math.min(gap, PIRATE_JUMP_MAX) : 0;
  }
}

/** Unsigned angle between two headings. */
function turnBetween(a: number, b: number): number {
  return Math.abs(shortestAngleDelta(a, b));
}

/** Ticks of charge that carry a ship `range` units. */
function chargeForRange(range: number): number {
  let ticks = JUMP_MIN_CHARGE_TICKS;
  while (ticks < JUMP_FULL_CHARGE_TICKS && jumpRange(ticks) < range) ticks++;
  // One more for the input that lets go.
  return ticks + 1;
}

function nearest(from: Player, ships: Player[]): { ship: Player | null; distance: number } {
  let ship: Player | null = null;
  let distance = Infinity;
  for (const p of ships) {
    const d = Math.hypot(p.x - from.x, p.y - from.y);
    if (d < distance) {
      distance = d;
      ship = p;
    }
  }
  return { ship, distance };
}

/** For tests and tuning. */
export const PIRATE_STYLES: readonly Style[] = STYLES;
