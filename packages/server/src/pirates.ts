import {
  type ArenaState,
  MAX_MODULES_PER_SHIP,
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
  type Player,
  type PlayerInput,
  STARTING_SUPPLY_CAP,
  TICK_DT,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  asteroidRadius,
  clamp,
  isGun,
  isPirate,
  jumpRange,
  openCells,
  openShare,
  shortestAngleDelta,
} from "@openspace/shared";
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
  addModule(ship: Player, kind: string, gx: number, gy: number): void;
  addDrone(ship: Player, kind: string): void;
  queueOf(id: string): PlayerInput[] | undefined;
  /** Ship slots nobody holds. */
  freeSlots(): number;
  tell(playerId: string, event: GameEvent): void;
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
  { modules: ["armor", "hull", "hull", "engine", "armor", "hull", "bay"], drones: ["rammer", "rammer", "rammer", "gunner"], hullShare: 0.65, tactic: "ram", range: 130 },
  { modules: ["armor", "cannon", "armor", "engine", "armor"], drones: ["gunner", "repair"], hullShare: 0.85, tactic: "runs", range: 380 },
];

/** The Dreadnought: one ship everybody can see on the map, too tough for a
 *  lone beginner and worth the trouble. Rows run port to starboard and
 *  columns stern to bow; the core sits where the `@` is. Its guns are all on
 *  the outside, with a clear shot. */
const BOSS_HULL = [
  ".ETAT..",
  ".BHAAK.",
  "THM@HAK",
  ".BHAAK.",
  ".ETAT..",
];
const BOSS_KEY: Record<string, ModuleKindName> = {
  H: "hull", A: "armor", T: "turret", B: "bay", M: "medbay", E: "engine", K: "cannon",
};
const BOSS_DRONES = ["gunner", "gunner", "gunner", "gunner", "repair", "repair", "rammer", "rammer", "rammer", "rammer"];
const BOSS_STYLE: Style = { modules: [], drones: [], hullShare: 1, tactic: "orbit", range: 340 };
const BOSS_NAME = "Dreadnought";
const BOSS_HP = 500;
const BOSS_CREDITS = 200;
const BOSS_FIRST_SECONDS = 150;
const BOSS_AGAIN_SECONDS = 180;
/** It guards the spot where it arrived: attacks pilots this near to it, and
 *  gives up on any who lead it this far from its post. */
const BOSS_NOTICE_RANGE = 1000;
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
/** Pirates leave pilots worth less than this share of themselves alone,
 *  unless those shoot first. High enough that a hunter sized to a pilot's
 *  old ship doesn't farm the bare core they come back as. */
const PREY_MIN_SHARE = 0.75;

/** A ship worth this much draws two hunters at a time. */
const PACK_WORTH = 120;

const MAX_PIRATES = 5;
/** Slots pirates never take, so a pilot can always join. */
const RESERVED_SLOTS = 1;
const FIRST_SPAWN_SECONDS = 25;
const SPAWN_SECONDS = 14;
/** They arrive out of sight of their mark, but not far. */
const SPAWN_DISTANCE: [number, number] = [2100, 2700];
const HUNT_RANGE = 3200;
const LOSE_RANGE = 4200;
/** A pirate with no pilot this near for a while leaves the arena. */
const LEASH_RANGE = 5500;
const LEASH_SECONDS = 30;
/** Out of every pilot's sight, so it isn't seen to vanish. */
const SATED_LEAVES_AT = 1900;
const RETHINK_TICKS = 12;
const EDGE_MARGIN = 700;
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
/** Ticks of being turned aside before one circles the other way. */
const BLOCKED_TICKS = 20;
/** It gives each way round at least this long. */
const SPIN_SECONDS = 5;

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
const GRUDGE_SECONDS = 20;

interface Brain {
  id: string;
  style: Style;
  budget: number;
  preyId: string;
  /** Which way round it circles. */
  spin: 1 | -1;
  /** Course it is flying (radians). */
  heading: number;
  blockedTicks: number;
  spinUntil: number;
  /** Ticks until the jump it is charging goes off; 0 when it isn't. */
  jumpTicks: number;
  jumpAway: boolean;
  /** On a run: still closing in, or breaking away. */
  closing: boolean;
  fleeUntil: number;
  hasFled: boolean;
  grudgeUntil: number;
  lonelySince: number;
  /** Got its kill: on its way out, which leaves the wreck to its owner. */
  sated: boolean;
  goal: { x: number; y: number };
  /** The boss's: where it stands guard. */
  post: { x: number; y: number } | null;
  toughness: number;
  /** Spreads the thinking of several pirates over different ticks. */
  phase: number;
  seq: number;
}

/** What a ship has put into the fight, in minerals. */
export function shipWorth(state: ArenaState, ship: Player): number {
  let worth = 0;
  for (const m of state.modules.values()) {
    if (m.ownerId === ship.id) worth += MODULE_KIND_META[m.kind]?.cost ?? 0;
  }
  for (const u of state.units.values()) {
    if (u.ownerId === ship.id && !u.wreckageId) worth += UNIT_KIND_META[u.kind]?.cost ?? 0;
  }
  return worth;
}

export function rankOf(budget: number): string {
  return RANKS.find(([min]) => budget >= min)![1];
}

export interface Design {
  modules: { kind: ModuleKindName; gx: number; gy: number }[];
  drones: string[];
}

/** Where a design puts its next module: near the core, armor toward the bow,
 *  in mirrored pairs, and guns where they can see. */
function bestCell(kind: string, modules: Design["modules"]): { gx: number; gy: number } | null {
  const gun = isGun(MODULE_KIND_META[kind]);
  const bow = kind === "armor" || kind === "cannon" ? 1 : kind === "bay" || kind === "engine" ? -1 : 0;
  let best: { gx: number; gy: number } | null = null;
  let bestScore = Infinity;
  for (const c of openCells(modules)) {
    let score = Math.hypot(c.gx, c.gy * 1.1) - bow * c.gx * 0.55;
    if (c.gy !== 0 && modules.some((m) => m.kind === kind && m.gx === c.gx && m.gy === -c.gy)) score -= 1.5;
    if (gun) {
      score += (1 - openShare({ ...c, kind }, modules)) * (kind === "cannon" ? 12 : 8);
      // Nor in the way of a gun that is already there.
      for (const m of modules) {
        if (!isGun(MODULE_KIND_META[m.kind])) continue;
        if (m.kind === "cannon" && c.gx > m.gx && c.gy === m.gy) score += 12;
        else if (Math.abs(m.gx - c.gx) + Math.abs(m.gy - c.gy) === 1) score += 3;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Spend `budget` on a hull and drones. Armor and guns go to the bow, bays
 *  and engines astern, and pieces are mirrored where they can be. */
export function designPirate(style: Style, budget: number): Design {
  const design: Design = { modules: [], drones: [] };
  let left = budget * style.hullShare;
  let supply = STARTING_SUPPLY_CAP;
  const kinds: ModuleKindName[] = [];
  const count = (kind: string) => kinds.filter((k) => k === kind).length;
  for (let skipped = 0, i = 0; skipped < style.modules.length; i++) {
    const kind = style.modules[i % style.modules.length]!;
    const meta = MODULE_KIND_META[kind]!;
    if (meta.cost > left || kinds.length >= MAX_MODULES_PER_SHIP || count(kind) >= (meta.maxPerPlayer ?? Infinity)) {
      skipped++;
      continue;
    }
    skipped = 0;
    kinds.push(kind);
    left -= meta.cost;
    supply += meta.supplyContribution;
  }
  // Guns go on last, on the outside, where the ship isn't in their way.
  const guns = kinds.filter((k) => isGun(MODULE_KIND_META[k]));
  for (const kind of [...kinds.filter((k) => !guns.includes(k)), ...guns]) {
    const cell = bestCell(kind, design.modules);
    if (cell) design.modules.push({ kind, ...cell });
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

/** The Dreadnought as a design, from its drawing. */
export function bossDesign(): Design {
  const modules: Design["modules"] = [];
  const coreRow = BOSS_HULL.findIndex((row) => row.includes("@"));
  const coreCol = BOSS_HULL[coreRow]!.indexOf("@");
  BOSS_HULL.forEach((row, y) => {
    [...row].forEach((mark, x) => {
      const kind = BOSS_KEY[mark];
      if (kind) modules.push({ kind, gx: x - coreCol, gy: y - coreRow });
    });
  });
  return { modules, drones: [...BOSS_DRONES] };
}

export class Pirates {
  private readonly brains = new Map<string, Brain>();
  private counter = 0;
  private nextSpawnAt = 0;
  private nextBossAt = 0;
  private bossId = "";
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

    for (const brain of [...this.brains.values()]) {
      const ship = state.players.get(brain.id);
      if (!ship) {
        this.brains.delete(brain.id);
        continue;
      }
      if (ship.hp <= 0) {
        // Keeps its slot while its wreck does: the drones there are its own
        // until somebody claims them.
        if (![...state.wreckages.values()].some((w) => w.ownerId === brain.id)) this.remove(brain.id);
        continue;
      }
      const near = nearest(ship, pilots);
      if (near.distance > LEASH_RANGE && !brain.post) {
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

  private pilots(): Player[] {
    return [...this.host.state.players.values()].filter((p) => !isPirate(p.id));
  }

  private remove(id: string) {
    this.brains.delete(id);
    this.host.removeShip(id);
  }

  private between([low, high]: [number, number]): number {
    return low + this.random() * (high - low);
  }

  private spawnFor(pilots: Player[]) {
    // One each while everybody is small, and company once somebody isn't.
    const grown = pilots.some((p) => shipWorth(this.host.state, p) > PACK_WORTH);
    const room = Math.min(MAX_PIRATES, pilots.length + (grown ? 2 : 0));
    const roaming = this.brains.size - (this.bossId ? 1 : 0);
    if (roaming >= room || this.host.freeSlots() <= RESERVED_SLOTS) return;
    const marks = pilots.filter((p) => p.hp > 0);
    const mark = marks[Math.floor(this.random() * marks.length)];
    if (!mark) return;
    const at = this.arrival(mark);
    if (!at) return;
    const worth = shipWorth(this.host.state, mark);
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
    const at = this.arrival(near);
    if (at) this.spawnBoss(at);
  }

  spawnBoss(at: { x: number; y: number }): string | null {
    const id = this.enter(BOSS_NAME, 0, BOSS_STYLE, bossDesign(), at);
    const ship = id ? this.host.state.players.get(id) : undefined;
    if (!id || !ship) return null;
    ship.hp = ship.maxHp = BOSS_HP;
    ship.credits = BOSS_CREDITS;
    this.brains.get(id)!.post = { ...at };
    this.bossId = id;
    this.report(ship, this.pilots(), true);
    return id;
  }

  private report(boss: Player, pilots: Player[], arrived: boolean) {
    const event: GameEvent = { kind: "boss", name: boss.name, color: boss.color, x: Math.round(boss.x), y: Math.round(boss.y), arrived };
    for (const p of pilots) this.host.tell(p.id, event);
  }

  /** Bring one in. Returns its id, or null when the arena is full. */
  spawn(budget: number, style: Style, at: { x: number; y: number }): string | null {
    return this.enter(rankOf(budget), budget, style, designPirate(style, budget), at);
  }

  private enter(name: string, budget: number, style: Style, design: Design, at: { x: number; y: number }): string | null {
    const id = `${PIRATE_ID_PREFIX}${++this.counter}`;
    const ship = this.host.addShip(id, name, PIRATE_COLOR, at);
    if (!ship) return null;
    for (const m of design.modules) this.host.addModule(ship, m.kind, m.gx, m.gy);
    for (const kind of design.drones) this.host.addDrone(ship, kind);
    ship.credits = Math.round(5 + budget * 0.25);
    ship.invulnerableUntil = 0;
    this.brains.set(id, {
      id,
      style,
      budget,
      preyId: "",
      spin: this.random() < 0.5 ? 1 : -1,
      heading: this.random() * Math.PI * 2,
      blockedTicks: 0,
      spinUntil: 0,
      jumpTicks: 0,
      jumpAway: false,
      closing: true,
      fleeUntil: 0,
      hasFled: false,
      grudgeUntil: 0,
      lonelySince: 0,
      sated: false,
      goal: { ...at },
      post: null,
      toughness: 0,
      phase: this.counter,
      seq: 0,
    });
    return id;
  }

  /** Somewhere just out of the mark's sight, clear of rocks, ships and walls. */
  private arrival(mark: Player): { x: number; y: number } | null {
    for (let i = 0; i < 16; i++) {
      const angle = this.random() * Math.PI * 2;
      const d = this.between(SPAWN_DISTANCE);
      const x = mark.x + Math.cos(angle) * d;
      const y = mark.y + Math.sin(angle) * d;
      if (x < EDGE_MARGIN || y < EDGE_MARGIN || x > WORLD_WIDTH - EDGE_MARGIN || y > WORLD_HEIGHT - EDGE_MARGIN) continue;
      let clear = true;
      for (const a of this.host.state.asteroids.values()) {
        if (Math.hypot(a.x - x, a.y - y) < a.radius + 260) clear = false;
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
    let toughness = ship.hp;
    for (const m of this.host.hullOf(brain.id).modules) toughness += m.hp;
    if (toughness < brain.toughness - 1) brain.grudgeUntil = now + GRUDGE_SECONDS * 1000;
    brain.toughness = toughness;

    if (brain.post) {
      this.guard(brain, ship, pilots, brain.post, now);
      return;
    }
    if (!brain.hasFled && ship.hp < ship.maxHp * FLEE_HP_FRAC) {
      brain.hasFled = true;
      brain.fleeUntil = now + FLEE_SECONDS * 1000;
    }

    const held = state.players.get(brain.preyId);
    if (held && held.hp <= 0) brain.sated = true;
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
    const angry = now < brain.grudgeUntil;
    const fair = (p: Player) => angry || shipWorth(state, p) >= brain.budget * PREY_MIN_SHARE;
    if (held && held.hp > 0 && fair(held) && Math.hypot(held.x - ship.x, held.y - ship.y) < LOSE_RANGE) return;

    brain.preyId = "";
    let best = HUNT_RANGE;
    for (const p of pilots) {
      if (p.hp <= 0 || p.invulnerableUntil > now || !fair(p)) continue;
      // One at a time for the small, two for the big.
      const hunters = [...this.brains.values()].filter((b) => b.preyId === p.id).length;
      if (hunters >= (shipWorth(state, p) > PACK_WORTH ? 2 : 1)) continue;
      const d = Math.hypot(p.x - ship.x, p.y - ship.y);
      if (d >= best) continue;
      best = d;
      brain.preyId = p.id;
    }
    if (brain.preyId) {
      this.host.tell(brain.preyId, { kind: "hunted", name: ship.name, color: ship.color });
      return;
    }
    // Nobody worth it: drift between spots near whoever is around.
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

  /** The boss's mind: hold the post, and go for whoever comes too close or
   *  opened fire. */
  private guard(brain: Brain, ship: Player, pilots: Player[], post: { x: number; y: number }, now: number) {
    const before = brain.preyId;
    brain.preyId = "";
    let best = now < brain.grudgeUntil ? BOSS_NOTICE_RANGE * 1.6 : BOSS_NOTICE_RANGE;
    for (const p of pilots) {
      if (p.hp <= 0 || p.invulnerableUntil > now) continue;
      if (Math.hypot(p.x - post.x, p.y - post.y) > BOSS_POST_RANGE) continue;
      const d = Math.hypot(p.x - ship.x, p.y - ship.y);
      if (d >= best) continue;
      best = d;
      brain.preyId = p.id;
    }
    if (brain.preyId && brain.preyId !== before) {
      this.host.tell(brain.preyId, { kind: "hunted", name: ship.name, color: ship.color });
    }
    if (!brain.preyId && before) brain.goal = { ...post };
    if (!brain.preyId && Math.hypot(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const angle = this.random() * Math.PI * 2;
      brain.goal = { x: post.x + Math.cos(angle) * 500, y: post.y + Math.sin(angle) * 500 };
    }
  }

  private fly(brain: Brain, ship: Player, now: number) {
    const queue = this.host.queueOf(brain.id);
    if (!queue) return;
    const { state } = this.host;
    const prey = state.players.get(brain.preyId);
    let vx = brain.goal.x - ship.x;
    let vy = brain.goal.y - ship.y;
    if (prey) {
      const dx = prey.x - ship.x;
      const dy = prey.y - ship.y;
      const d = Math.hypot(dx, dy) || 1;
      const { tactic, range } = brain.style;
      // Along the line to the prey: 1 closes in, -1 backs off.
      let pull = 1;
      let circle = 0;
      if (now < brain.fleeUntil) pull = -1;
      else if (tactic === "orbit") {
        pull = Math.max(-1, Math.min(1, (d - range) / 120));
        circle = brain.spin * (1 - Math.abs(pull) * 0.6);
      } else if (tactic === "runs") {
        if (brain.closing && d < range) brain.closing = false;
        else if (!brain.closing && d > range * 1.7) brain.closing = true;
        pull = brain.closing ? 1 : -0.8;
        circle = brain.closing ? 0 : brain.spin * 0.6;
      } else if (d < range) pull = 0.3;
      vx = (dx / d) * pull - (dy / d) * circle;
      vy = (dy / d) * pull + (dx / d) * circle;
    }
    const want = Math.atan2(vy, vx);
    const heading = this.steer(brain, ship, want, prey);
    // Something keeps it from circling this way: go round the other way.
    if (prey && brain.style.tactic === "orbit" && turnBetween(want, heading) > 0.9) {
      if (++brain.blockedTicks > BLOCKED_TICKS && now >= brain.spinUntil) {
        brain.spinUntil = now + SPIN_SECONDS * 1000;
        brain.spin = brain.spin === 1 ? -1 : 1;
        brain.blockedTicks = 0;
      }
    } else if (brain.blockedTicks > 0) brain.blockedTicks--;

    // A rammer eases off to turn onto its prey and to stay on it, where at
    // full speed it would sail past and have to come round again.
    let throttle = 1;
    if (prey && brain.style.tactic === "ram" && now >= brain.fleeUntil) {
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

  /**
   * The heading to fly, given the one it wants. Looks along a ring of
   * headings and takes the best: near the wanted one, near the current one,
   * and clear of rocks, other pirates and the edge of the world. Favoring the
   * current heading, and turning at a limited rate, is what keeps it from
   * dithering between two ways round a rock.
   */
  private steer(brain: Brain, ship: Player, want: number, prey: Player | undefined): number {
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
      consider(a, asteroidRadius(a.radius, a.hp, a.maxHp) + reach + ROCK_SPACING, 3);
    }
    for (const other of this.brains.values()) {
      const mate = other === brain ? undefined : this.host.state.players.get(other.id);
      if (mate && mate.hp > 0) consider(mate, reach + this.host.hullOf(other.id).radius + PACK_SPACING, 1.2);
    }

    let best = want;
    let bestScore = -Infinity;
    for (let i = 0; i < HEADINGS; i++) {
      const angle = want + (i / HEADINGS) * Math.PI * 2;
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
      if (score > bestScore) {
        bestScore = score;
        best = angle;
      }
    }
    const turn = shortestAngleDelta(brain.heading, best);
    brain.heading += clamp(turn, -TURN_RATE * TICK_DT, TURN_RATE * TICK_DT);
    return brain.heading;
  }

  /** Whether it is charging or making a jump this tick, and which way.
   *  They jump by the same rules as pilots, warning included. */
  private jump(
    brain: Brain,
    ship: Player,
    prey: Player | undefined,
    seq: number,
    now: number,
  ): { angle: number; go: boolean } | null {
    if (brain.jumpTicks === 0) {
      if (!prey || brain.post || brain.budget < JUMPER_BUDGET || seq < ship.jumpReadySeq) return null;
      if ((this.tick + brain.phase) % RETHINK_TICKS !== 0) return null;
      const range = this.jumpWish(brain, Math.hypot(prey.x - ship.x, prey.y - ship.y), now);
      if (range === 0 || this.random() > JUMP_CHANCE) return null;
      brain.jumpAway = range < 0;
      brain.jumpTicks = chargeForRange(Math.abs(range));
    }
    if (!prey) {
      brain.jumpTicks = 0; // it died or got away: let the charge go
      return null;
    }
    const angle = Math.atan2(prey.y - ship.y, prey.x - ship.x) + (brain.jumpAway ? Math.PI : 0);
    const go = --brain.jumpTicks === 0;
    if (go) brain.heading = angle;
    return { angle, go };
  }

  /** How far it would like to jump: toward its prey, away if negative. */
  private jumpWish(brain: Brain, distance: number, now: number): number {
    if (now < brain.fleeUntil) return distance < 900 ? -PIRATE_JUMP_MAX : 0;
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
