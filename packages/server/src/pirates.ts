import {
  rockBetween,
  AMBUSHERS_FROM,
  DERELICT_PARTS,
  NAMED_EVERY,
  PACKS_FROM,
  SCOUTS_FROM,
  WARDENS_FROM,
  namedBossAt,
  type ArenaState,
  type GameEvent,
  type Module,
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MIN,
  MODULE_KIND_META,
  PIRATE_COLOR,
  PIRATE_ID_PREFIX,
  PLAYER_FULL_SPEED_DIST,
  PLAYER_INPUT_DEADZONE,
  PLAYER_SPEED,
  type Player,
  type PlayerInput,
  TICK_DT,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  clamp,
  firstCellHit,
  hullDragFactor,
  hullRadius,
  isGun,
  isPilot,
  isPirate,
  isShadowed,
  jumpRange,
  shadowsOn,
  shortestAngleDelta,
  lengthOf,
  moveOres,
} from "@openspace/shared";
import { shipWorth } from "./core-blast.js";
import {
  AMBUSHER,
  BOSS_CORE_HP,
  BOSS_PART_HP,
  BOSS_TIERS,
  type BossSpecial,
  type BossTier,
  type Design,
  NAMED_BOSSES,
  type NamedBoss,
  PIRATE_STYLES,
  SCOUT,
  type Style,
  WARDEN,
  bossTier,
  counterTo,
  PIRATE_ORE_SHARE,
  designPirate,
  drawnDesign,
  oreAboard,
  rankOf,
} from "./pirate-designs.js";
import type { Rock, Rocks } from "./rocks.js";
import type { Strike } from "./strikes.js";
import {
  Threat,
  bossToughness,
  budgetCap,
  budgetFactor,
  packSize,
  raidSeconds,
  roamersCap,
  tierBonus,
} from "./threat.js";
import type { Hull } from "./context.js";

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
  /** Rocks around there, and perhaps a few beyond. */
  rocks: Rocks;
  /** Announce a named boss's blow, which lands when it says (strikes.ts). */
  strike(strike: Strike): void;
  /** One is gone: note how it did, for the record of play. */
  ended(career: PirateCareer): void;
}

/** How a pirate did, from its arrival to its end. */
export interface PirateCareer {
  id: string;
  name: string;
  style: string;
  budget: number;
  /** The threat level it came at. */
  threat: number;
  /** A Scout's report picked it. */
  counter: boolean;
  /** Seconds it was here, and of those it was after a pilot. */
  lived: number;
  fought: number;
  sunk: boolean;
}

const BOSS_FIRST_SECONDS = 90;
const BOSS_AGAIN_SECONDS = 75;
/** It guards the spot where it arrived, and gives up on whoever leads it this
 *  far from there. */
const BOSS_POST_RANGE = 2200;
/** How often pilots are told where it is, for their maps. */
const BOSS_REPORT_TICKS = 60;

const MIN_BUDGET = 16;
/** A pirate's budget as a share of its mark's worth: easy on small ships,
 *  a fair fight or worse for one worth VETERAN_WORTH and up. */
const BUDGET_SHARE: [low: number, high: number] = [0.5, 1.1];
const VETERAN_SHARE: [low: number, high: number] = [0.85, 1.35];
const VETERAN_WORTH = 250;
/** With a pilot worth this much around, more of them come by. */
const PACK_WORTH = 120;

/** Slots pirates never take, so a pilot can always join. */
const RESERVED_SLOTS = 1;
const FIRST_SPAWN_SECONDS = 15;
const SPAWN_SECONDS = 8;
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
/** A pack goes hunting on its own only for a ship worth this much, and not
 *  this soon after the last one set out. */
const RAID_WORTH = 200;
/** What the rest of a pack has to spend, next to its leader. */
const MATE_SHARE = 0.6;
/** Seconds between two Scouts. */
const SCOUT_AGAIN_SECONDS = 110;
const SCOUT_BUDGET = 46;
/** Minerals in its wreck, for whoever stops it. */
const SCOUT_PRIZE = 60;
/** It has to be this near its mark's hull, this long in all, to see enough, */
const SCOUT_SIGHT = 620;
const SCOUT_LOOK_SECONDS = 13;
/** and circles this far out from it meanwhile, shot at or not. */
const SCOUT_CIRCLE = 380;
/** Loaded with what it saw, it is slower on its way out: drones can catch it. */
const SCOUT_LEAVES_AT = 0.7;
/** They arrive about this far from each other. */
const MATE_DISTANCE = 520;
/** Odds that one arriving alone is an Ambusher, and that a mate is. */
const LONE_AMBUSHER = 0.25;
const MATE_AMBUSHER = 0.4;
/** A Warden shields those of its pack within this, */
const WARD_REACH = 900;
/** and keeps this much clear space to the one it flies behind. */
const WARD_BEHIND = 240;

/** Seconds between two blows of a named boss, at the level it first comes and
 *  at the least. */
const SPECIAL_SECONDS: [first: number, least: number] = [9, 5.5];
/** It has a foe this near to use one on. */
const SPECIAL_RANGE = 1500;
/** With less than this share of its parts or its core left it is furious, and
 *  waits only this much of the time between two blows. */
const FURY_LEFT = 0.5;
const FURY_WAIT = 0.65;
/** A boss that calls for help is heard this far. */
const CALL_RANGE = 3500;
const BEAM = { fuse: 1.7, length: 1700, halfWidth: 46, damage: 110 };
const BARRAGE = { shots: 6, fuse: 1.5, apart: 0.18, radius: 150, spread: 420, damage: 60 };
const BROOD = { rammer: 12, gunner: 5, most: 130 };

/** Clear space pirates like to keep between each other's hulls, */
const PACK_SPACING = 160;
/** and between theirs and a rock. */
const ROCK_SPACING = 45;
/** Lanes looked down for rock, across the width a ship needs. */
const LANES = [0, -0.35, 0.35, -0.7, 0.7, -1, 1];

/** How bad it is to fly on into what rock lies that way, 0 to 1: worse the
 *  sooner it would touch, and the more squarely. */
function rockAhead(rocks: readonly Rock[], from: Point, cos: number, sin: number, width: number, look: number): number {
  let worst = 0;
  for (const lane of LANES) {
    const x = from.x - sin * lane * width;
    const y = from.y + cos * lane * width;
    const most = 0.4 + 0.6 * (1 - Math.abs(lane));
    for (const r of rocks) {
      const t = rockBetween(r.grid, x, y, x + cos * look, y + sin * look);
      if (t !== null) worst = Math.max(worst, most * (1 - t));
    }
  }
  return worst;
}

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
/** On a run it eases off this far out, just inside its cannons' reach, and
 *  keeps its bow on its prey while they fire, this slowly at the least. */
const RUN_FIRE_AT = 520;
const RUN_CREEP = 0.08;
/** How much an orbiting ship cares to turn the side to its prey that has the
 *  most turrets in view, within this of it. */
const BROADSIDE = 0.6;
const BROADSIDE_WITHIN = 560;
/** Bearings that is worked out for. */
const BEARINGS = 48;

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
/** One with nothing to do that gets no farther than this in STALL_SECONDS has
 *  met another head on: it goes somewhere else, away from it. */
const STALL_DISTANCE = 30;
const STALL_SECONDS = 3;
/** Farthest ahead it reckons where its target is going. */
const INTERCEPT_SECONDS = 1.2;

/** What they shoot at, best first. They stay with one part of a ship until it
 *  is gone, out of sight behind the rest, or this long has passed. */
const AIM_ORDER = ["subcore", "cannon", "turret", "shield", "bay", "medbay", "engine"];
const AIM_SECONDS = 6;

interface Point {
  x: number;
  y: number;
}

/** A Scout's errand. */
interface Errand {
  /** The pilot it was sent to look at. */
  mark: string;
  /** Seconds it has had them in sight. */
  seen: number;
  /** The mark has been told of it. */
  noticed: boolean;
  /** On its way out with what it saw. */
  leaving: boolean;
}

/** A pirate still to come with a pack. */
interface Joining {
  style: Style;
  counter: boolean;
}

/** A pack on its way in. */
interface Arriving {
  /** Those already here, the leader first. */
  pack: string[];
  joining: Joining[];
  budget: number;
  at: Point;
  mark: string;
  hunting: boolean;
  scouted: boolean;
}

interface Brain {
  /** What it was sent to look at, for a Scout. */
  errand: Errand | null;
  bornAt: number;
  bornThreat: number;
  counter: boolean;
  foughtTicks: number;
  /** Its end is on record. */
  ended: boolean;
  /** What its turrets can see, and of how many parts that is true. */
  view: readonly number[] | null;
  viewParts: number;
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
  /** Where it last got somewhere with nothing to do, and when. */
  rest: Point;
  restSince: number;
  unstickUntil: number;
  lonelySince: number;
  /** Its pack, "" for one on its own. */
  pack: string;
  /** The pilot its pack has come for, unprovoked. */
  raid: string;
  /** A named boss's blows, how many it has struck, when the next is due, and
   *  until when it lies still to deliver one. */
  blows: NamedBoss["blows"];
  blowsStruck: number;
  specialAt: number;
  steadyUntil: number;
  /** What it does once it is furious, how many parts it came with, and
   *  whether it is. */
  fury: NamedBoss["blows"];
  parts: number;
  furious: boolean;
  /** A boss that calls for help: the pilots it has set the others on. */
  calls: boolean;
  calledOn: Set<string>;
  /** Got its kill: on its way out, which leaves the wreck to its owner. */
  sated: boolean;
  goal: { x: number; y: number };
  /** The boss's: where it stands guard. */
  post: { x: number; y: number } | null;
  /** Spreads the thinking of several pirates over different ticks. */
  phase: number;
  seq: number;
}

/** What a boss's sub cores are, in turn: for its gunners and lasers, and for
 *  its repair drones and shielders. Never Rift, which would make it faster. */
const BOSS_CORES = ["fury", "bastion"] as const;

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
  private nextRaidAt = 0;
  private packs = 0;
  private nextScoutAt = 0;
  private arriving: Arriving | null = null;
  /** What Scouts found would beat each pilot, until a pack has used it. */
  private readonly intel = new Map<string, Style>();
  private tick = 0;
  private readonly threat: Threat;

  constructor(
    private readonly host: PirateHost,
    private readonly random: () => number = Math.random,
  ) {
    this.threat = new Threat(host);
  }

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
    if (this.arriving) this.bringIn(this.arriving);
    if (pilots.length === 0) this.nextSpawnAt = 0;
    else if (this.nextSpawnAt === 0) this.nextSpawnAt = now + FIRST_SPAWN_SECONDS * 1000;
    else if (now >= this.nextSpawnAt) {
      this.nextSpawnAt = now + SPAWN_SECONDS * 1000;
      this.spawnFor(pilots);
    }

    this.threat.update(pilots);
    for (const id of this.intel.keys()) if (!pilots.some((p) => p.id === id && p.hp > 0)) this.intel.delete(id);
    this.runBoss(pilots, now);
    if (this.tick % RETHINK_TICKS === 0) this.shieldPacks();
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
        this.end(brain, true);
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
      if (brain.preyId) brain.foughtTicks++;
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
      if (!ship || ship.hp <= 0 || brain.post || brain.errand || brain.sated || brain.preyId || brain.raid) continue;
      const d = lengthOf(ship.x - wreck.x, ship.y - wreck.y);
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
      if (!ship || ship.hp <= 0 || brain.post || brain.errand || brain.sated || brain.preyId || brain.raid || brain.id === this.claimantId) continue;
      const d = lengthOf(ship.x - mark.x, ship.y - mark.y);
      if (d >= closest) continue;
      closest = d;
      this.hunterId = brain.id;
    }
  }

  private pilots(): Player[] {
    return [...this.host.state.players.values()].filter((p) => isPilot(p.id));
  }

  private remove(id: string) {
    const brain = this.brains.get(id);
    if (brain) this.end(brain, false);
    this.brains.delete(id);
    this.host.ram(id, null);
    this.host.removeShip(id);
  }

  private end(brain: Brain, sunk: boolean) {
    if (brain.ended) return;
    brain.ended = true;
    const { id, style, budget, counter, bornThreat: threat } = brain;
    if (sunk && brain.errand?.noticed) this.host.tell(brain.errand.mark, { kind: "scout", phase: "sunk" });
    this.host.ended({
      id,
      name: this.host.state.players.get(id)?.name ?? "",
      style: style.id,
      budget,
      threat,
      counter,
      lived: Math.round((this.host.state.serverTime - brain.bornAt) / 1000),
      fought: Math.round(brain.foughtTicks * TICK_DT),
      sunk,
    });
  }

  private between([low, high]: [number, number]): number {
    return low + this.random() * (high - low);
  }

  private spawnFor(pilots: Player[]) {
    // A couple around while everybody is small, and more once somebody isn't.
    const grown = pilots.some((p) => shipWorth(this.host.state, p.id) > PACK_WORTH);
    const { level } = this.threat;
    const room = Math.min(roamersCap(level), pilots.length + (grown ? 3 + Math.floor(level / 3) : 1));
    const roaming = this.brains.size - (this.bossId ? 1 : 0);
    if (roaming >= room || this.host.freeSlots() <= RESERVED_SLOTS) return;
    const marks = pilots.filter((p) => p.hp > 0);
    const mark = marks[Math.floor(this.random() * marks.length)];
    if (!mark) return;
    const at = this.arrival(mark);
    if (!at) return;
    const worth = shipWorth(this.host.state, mark.id);
    if (this.sendScout(mark, worth, at)) return;
    const crew = worth > PACK_WORTH ? Math.min(packSize(level), room - roaming, this.host.freeSlots() - RESERVED_SLOTS) : 1;
    const any = () => PIRATE_STYLES[Math.floor(this.random() * PIRATE_STYLES.length)]!;
    // What a Scout saw goes to the leader and every other one of a pack that is
    // set to hunt, so there is always something in it they can beat.
    const hunting = level >= PACKS_FROM && worth >= RAID_WORTH && crew > 1;
    const counter = hunting ? this.intel.get(mark.id) : undefined;
    const style = counter ? counter : crew === 1 && worth > PACK_WORTH && level >= AMBUSHERS_FROM && this.random() < LONE_AMBUSHER ? AMBUSHER : any();
    const seasoned = Math.min(1, worth / VETERAN_WORTH);
    const easy = this.between(BUDGET_SHARE);
    const share = (easy + (this.between(VETERAN_SHARE) - easy) * seasoned) * (style.handicap ?? 1);
    // Beginners meet the same pirates whatever the others have stirred up.
    const harder = 1 + (budgetFactor(level) - 1) * seasoned;
    const budget = Math.min(budgetCap(level), Math.max(MIN_BUDGET, worth * share * harder));
    const leader = this.spawn(Math.round(budget), style, at);
    if (leader && counter) this.brains.get(leader)!.counter = true;
    if (!leader || crew === 1) return;
    // The rest come one a tick: building a big one takes a few ms.
    const joining: Joining[] = [];
    for (let i = 1; i < crew; i++) {
      const kind = level >= WARDENS_FROM && i === crew - 1 ? WARDEN : counter && i % 2 === 0 ? counter : level >= AMBUSHERS_FROM && this.random() < MATE_AMBUSHER ? AMBUSHER : any();
      joining.push({ style: kind, counter: kind === counter });
    }
    this.arriving = { pack: [leader], joining, budget: Math.round(Math.max(MIN_BUDGET, budget * MATE_SHARE)), at, mark: mark.id, hunting, scouted: !!counter };
  }

  /** Bring in the next of a pack, or set them off once they are all here. */
  private bringIn(arriving: Arriving) {
    const { state } = this.host;
    const mark = state.players.get(arriving.mark);
    const next = arriving.joining.shift();
    if (next) {
      const spot = mark && this.host.freeSlots() > RESERVED_SLOTS ? this.beside(arriving.at, mark) : null;
      const id = spot && this.spawn(arriving.budget, next.style, spot);
      if (!id) return;
      this.brains.get(id)!.counter = next.counter;
      arriving.pack.push(id);
      return;
    }
    this.arriving = null;
    const pack = arriving.pack.filter((id) => this.brains.has(id));
    const alive = mark && mark.hp > 0 ? mark : null;
    if (pack.length > 1) this.band(pack, arriving.hunting ? alive : null, arriving.scouted && alive !== null);
  }

  /** Have somebody look at this pilot's ship first, now and then. */
  private sendScout(mark: Player, worth: number, at: Point): boolean {
    const now = this.host.state.serverTime;
    if (this.threat.level < SCOUTS_FROM || worth < RAID_WORTH || now < this.nextScoutAt || this.intel.has(mark.id)) return false;
    if ([...this.brains.values()].some((b) => b.errand)) return false;
    return this.scout(mark, at) !== null;
  }

  /** Send a Scout to look at this pilot. */
  scout(mark: Player, at: Point): string | null {
    const id = this.spawn(SCOUT_BUDGET, SCOUT, at);
    if (!id) return null;
    this.nextScoutAt = this.host.state.serverTime + SCOUT_AGAIN_SECONDS * 1000;
    this.brains.get(id)!.errand = { mark: mark.id, seen: 0, noticed: false, leaving: false };
    this.host.state.players.get(id)!.credits = SCOUT_PRIZE;
    return id;
  }

  /** These fly together: they stand up for each other, and maybe came for
   *  somebody. */
  band(ids: string[], mark: Player | null, scouted = false) {
    const now = this.host.state.serverTime;
    // One that knows what it came for doesn't wait its turn.
    const raid = mark && (scouted || now >= this.nextRaidAt) ? mark.id : "";
    const pack = `pirates${++this.packs}`;
    for (const id of ids) {
      const brain = this.brains.get(id);
      const ship = this.host.state.players.get(id);
      if (!brain || !ship) continue;
      brain.pack = pack;
      brain.raid = raid;
      ship.alliance = pack;
    }
    if (!raid) return;
    if (scouted) this.intel.delete(raid);
    this.nextRaidAt = now + raidSeconds(this.threat.level) * 1000;
    const leader = this.host.state.players.get(ids[0]!)!;
    this.host.tell(raid, { kind: "hunted", name: leader.name, color: leader.color, ramming: false, bounty: false, pack: ids.length, called: false, scouted });
  }

  /** Room for another ship near `at`, no nearer to the pilot than that is. */
  private beside(at: Point, mark: Player): Point | null {
    const far = lengthOf(at.x - mark.x, at.y - mark.y);
    for (let i = 0; i < 12; i++) {
      const angle = this.random() * Math.PI * 2;
      const spot = { x: at.x + Math.cos(angle) * MATE_DISTANCE, y: at.y + Math.sin(angle) * MATE_DISTANCE };
      if (lengthOf(spot.x - mark.x, spot.y - mark.y) < far - MATE_DISTANCE / 4) continue;
      if (this.hasRoom(spot, 260, MATE_DISTANCE * 0.8)) return spot;
    }
    return null;
  }

  /** Whoever has a living Warden of its pack near is shielded by it. The
   *  Warden itself isn't. */
  private shieldPacks() {
    const { players } = this.host.state;
    const wardens = [...this.brains.values()].filter((b) => b.style.warden && b.pack);
    for (const brain of this.brains.values()) {
      const ship = players.get(brain.id);
      if (!ship) continue;
      const by = brain.style.warden
        ? undefined
        : wardens.find((w) => {
            const warden = w.pack === brain.pack ? players.get(w.id) : undefined;
            return warden && warden.hp > 0 && lengthOf(warden.x - ship.x, warden.y - ship.y) < WARD_REACH;
          });
      const ward = by?.id ?? "";
      if (ship.ward !== ward) ship.ward = ward;
    }
  }

  /** Bring the Dreadnought in when it's due, and report where it is. */
  private runBoss(pilots: Player[], now: number) {
    const boss = this.host.state.players.get(this.bossId);
    if (boss && boss.hp > 0) {
      if (this.tick % BOSS_REPORT_TICKS === 0) this.report(boss, pilots, false);
      return;
    }
    if (this.bossId) {
      if (boss) this.threat.won(boss.name, pilots);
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
    const { level } = this.threat;
    const named = namedBossAt(level);
    const next = named !== null ? NAMED_BOSSES[named]! : bossTier(pilots.length + tierBonus(level), this.random());
    const at = this.arrival(near, hullRadius(this.drawn(next).design.modules));
    if (at) this.spawnBoss(at, next);
  }

  /** A boss's drawing, how many cores it carries, and what it is built from. */
  private drawn(boss: number | NamedBoss): { spec: BossTier; cores: number; design: Design } {
    const spec = typeof boss === "number" ? BOSS_TIERS[boss - 1]! : boss;
    const cores = typeof boss === "number" ? boss : boss.cores;
    return { spec, cores, design: drawnDesign(spec, cores) };
  }

  /** A tier of Dreadnought, or a named one. */
  spawnBoss(at: { x: number; y: number }, boss: number | NamedBoss = 1): string | null {
    const { spec, cores, design } = this.drawn(boss);
    const { name, color, style, hp, credits } = spec;
    const tough = bossToughness(this.threat.level);
    const id = this.enter(name, 0, style, design, at, color);
    const ship = id ? this.host.state.players.get(id) : undefined;
    if (!id || !ship) return null;
    ship.hp = ship.maxHp = Math.round(hp * BOSS_CORE_HP * tough);
    // Not `hullOf`: that is as of the last tick, before it had these.
    let wings = 0;
    for (const m of this.host.state.modules.values()) {
      if (m.ownerId !== id) continue;
      m.hp = m.maxHp = Math.round(m.maxHp * BOSS_PART_HP * tough);
      // Its cores make its drones better, as a pilot's do: break one and
      // that family is the worse for it.
      if (m.kind === "subcore") m.core = BOSS_CORES[wings++ % BOSS_CORES.length]!;
    }
    ship.credits = credits;
    // As much ore as gold, of the kinds its guns and drones would take.
    moveOres(oreAboard(design, credits), ship);
    ship.hasCore = true; // the prize for sinking it
    this.host.stowCores(id, cores - 1);
    const brain = this.brains.get(id)!;
    brain.post = { ...at };
    if (typeof boss !== "number") {
      brain.blows = boss.blows;
      brain.fury = boss.fury ?? boss.blows;
      brain.calls = !!boss.calls;
    }
    this.bossId = id;
    this.bossCores = cores;
    this.report(ship, this.pilots(), true);
    return id;
  }

  private report(boss: Player, pilots: Player[], arrived: boolean) {
    const event: GameEvent = { kind: "boss", name: boss.name, color: boss.color, x: Math.round(boss.x), y: Math.round(boss.y), cores: this.bossCores, arrived, named: !!this.brains.get(boss.id)?.blows.length };
    for (const p of pilots) this.host.tell(p.id, event);
  }

  /** Bring one in. Returns its id, or null when the arena is full. */
  spawn(budget: number, style: Style, at: { x: number; y: number }): string | null {
    return this.enter(style.name ?? rankOf(budget), budget, style, designPirate(style, budget), at, style.color);
  }

  private enter(name: string, budget: number, style: Style, design: Design, at: { x: number; y: number }, color = PIRATE_COLOR): string | null {
    const id = `${PIRATE_ID_PREFIX}${++this.counter}`;
    const ship = this.host.addShip(id, name, color, at);
    if (!ship) return null;
    for (const m of design.modules) this.host.addModule(ship, m.kind, m.gx, m.gy, m.level);
    for (const kind of design.drones) this.host.addDrone(ship, kind);
    ship.credits = Math.round(5 + budget * 0.25);
    moveOres(oreAboard(design, budget * PIRATE_ORE_SHARE), ship);
    ship.invulnerableUntil = 0;
    this.brains.set(id, {
      id,
      style,
      budget,
      preyId: "",
      // Its prey to starboard, if that is where its guns are.
      spin: style.broadside || this.random() < 0.5 ? -1 : 1,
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
      rest: { ...at },
      restSince: 0,
      unstickUntil: 0,
      lonelySince: 0,
      pack: "",
      raid: "",
      blows: [],
      blowsStruck: 0,
      fury: [],
      parts: design.modules.length,
      furious: false,
      calls: false,
      calledOn: new Set(),
      specialAt: 0,
      steadyUntil: 0,
      sated: false,
      goal: { ...at },
      post: null,
      phase: this.counter,
      hasMiners: false,
      errand: null,
      bornAt: this.host.state.serverTime,
      bornThreat: this.threat.level,
      counter: false,
      foughtTicks: 0,
      ended: false,
      view: null,
      viewParts: -1,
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
      if (this.hasRoom({ x, y }, Math.max(260, radius + ROCK_SPACING), 900)) return { x, y };
    }
    return null;
  }

  /** Whether a spot is this far from every rock and pirate, out of every
   *  pilot's sight, and inside the arena. */
  private hasRoom({ x, y }: Point, fromRocks: number, fromPirates: number): boolean {
    if (Math.min(x, y, WORLD_WIDTH - x, WORLD_HEIGHT - y) < EDGE_MARGIN) return false;
    let clear = true;
    for (const r of this.host.rocks.near(x, y, fromRocks)) {
      if (lengthOf(r.x - x, r.y - y) < r.radius + fromRocks) clear = false;
    }
    for (const p of this.host.state.players.values()) {
      if (lengthOf(p.x - x, p.y - y) < (isPirate(p.id) ? fromPirates : SPAWN_DISTANCE[0] - 200)) clear = false;
    }
    return clear;
  }

  /** Pick prey and moods, a few times a second. */
  private rethink(brain: Brain, ship: Player, pilots: Player[], now: number) {
    if (brain.errand) {
      this.runErrand(brain, brain.errand, ship, pilots);
      return;
    }
    const { state } = this.host;
    const before = brain.preyId;
    const wasDesperate = brain.desperate;
    const foes = this.foesOf(brain, ship);
    // A Warden never had a gun. It rams once there is nobody left to shield.
    const shielding = brain.style.warden && this.charge(brain, ship) !== null;
    brain.desperate = foes.length > 0 && !shielding && this.disarmed(brain.id);
    this.standTogether(brain, foes);
    if (brain.post) this.guard(brain, ship, foes, brain.post);
    else this.roam(brain, ship, pilots, foes, now);
    this.host.ram(brain.id, brain.desperate && brain.preyId ? brain.preyId : null);
    const prey = state.players.get(brain.preyId);
    this.takeAim(brain, ship, prey, now);
    // Its pack was announced as it set out, and so was a boss's call.
    const called = brain.id !== this.bossId && !!this.brains.get(this.bossId)?.calledOn.has(brain.preyId);
    const expected = (brain.raid === brain.preyId || called) && !brain.desperate;
    if (prey && !expected && (brain.preyId !== before || brain.desperate !== wasDesperate)) {
      this.host.tell(brain.preyId, { kind: "hunted", name: ship.name, color: ship.color, ramming: brain.desperate, bounty: brain.id === this.hunterId && prey.id === this.hunted, pack: 0, called: false, scouted: false });
    }
  }

  /** A Scout's mind: circle its mark until it has seen enough, then
   *  get out of everybody's sight with it. */
  private runErrand(brain: Brain, errand: Errand, ship: Player, pilots: Player[]) {
    const mark = this.host.state.players.get(errand.mark);
    const near = nearest(ship, pilots);
    if (!mark || mark.hp <= 0) errand.leaving = true;
    else if (!errand.leaving) {
      const d = lengthOf(ship.x - mark.x, ship.y - mark.y);
      const hull = this.host.hullOf(mark.id);
      if (d < hull.radius + SCOUT_SIGHT) {
        errand.seen += RETHINK_TICKS * TICK_DT;
        if (!errand.noticed) this.host.tell(mark.id, { kind: "scout", phase: "here" });
        errand.noticed = true;
      }
      if (errand.seen >= SCOUT_LOOK_SECONDS) errand.leaving = true;
      const angle = Math.atan2(ship.y - mark.y, ship.x - mark.x) + brain.spin * 0.6;
      const out = hull.radius + SCOUT_CIRCLE;
      brain.goal = { x: mark.x + Math.cos(angle) * out, y: mark.y + Math.sin(angle) * out };
    }
    if (!errand.leaving) return;
    if (!near.ship || near.distance > SATED_LEAVES_AT) {
      if (mark && mark.hp > 0 && errand.noticed) {
        const fighters = [...this.host.state.units.values()].filter((u) => u.ownerId === mark.id && u.hp > 0 && UNIT_KIND_META[u.kind]?.role === "attack").length;
        this.intel.set(mark.id, counterTo(fighters, this.host.hullOf(mark.id).modules.length));
        this.host.tell(mark.id, { kind: "scout", phase: "away" });
      }
      this.remove(brain.id);
      return;
    }
    const d = near.distance || 1;
    brain.goal = { x: ship.x + ((ship.x - near.ship.x) / d) * 1500, y: ship.y + ((ship.y - near.ship.y) / d) * 1500 };
  }

  /** Whoever hurt one of a pack has all of it to deal with. */
  private standTogether(brain: Brain, foes: Player[]) {
    if (!brain.pack || foes.length === 0) return;
    for (const mate of this.brains.values()) {
      if (mate === brain || mate.pack !== brain.pack || mate.preyId || mate.sated) continue;
      this.host.provoke(mate.id, foes[0]!.id);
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
    const d = (p: Player) => lengthOf(p.x - ship.x, p.y - ship.y);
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
          lengthOf(a.x - ship.x, a.y - ship.y) - lengthOf(b.x - ship.x, b.y - ship.y),
      )[0];
    ship.focusTargetId = pick?.id ?? prey.id;
    brain.aimUntil = now + AIM_SECONDS * 1000;
  }

  /** Whether it is close enough to the derelict to work on it. */
  private isAt(wreck: Player, ship: Player): boolean {
    const reach = this.host.hullOf(wreck.id).radius + this.host.hullOf(ship.id).radius;
    return lengthOf(ship.x - wreck.x, ship.y - wreck.y) < reach + SALVAGE_RANGE;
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
    const raided = brain.raid ? state.players.get(brain.raid) : undefined;
    if (!raided || raided.hp <= 0) brain.raid = "";
    const mark = brain.raid ? raided! : brain.id === this.hunterId ? this.host.wanted() : null;
    // Again and again, or its grudge would cool.
    if (mark && lengthOf(mark.x - ship.x, mark.y - ship.y) < HUNT_SIGHT) this.host.provoke(brain.id, mark.id);
    // It stays with the one it is after while they are in reach.
    const inReach = (p: Player) => p.hp > 0 && lengthOf(p.x - ship.x, p.y - ship.y) < LOSE_RANGE;
    const next = held && foes.includes(held) && inReach(held) ? held : foes.find(inReach);
    if (next && next.id !== brain.preyId) {
      // All go round the same way, or they would keep meeting head on.
      const mate = this.packOn(next.id)[0];
      if (mate && !brain.style.broadside) brain.spin = mate.spin;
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
    const within = (x: number, y: number) => ({
      x: Math.min(WORLD_WIDTH - EDGE_MARGIN, Math.max(EDGE_MARGIN, x)),
      y: Math.min(WORLD_HEIGHT - EDGE_MARGIN, Math.max(EDGE_MARGIN, y)),
    });
    if (lengthOf(ship.x - brain.rest.x, ship.y - brain.rest.y) > STALL_DISTANCE || now < brain.steadyUntil) {
      brain.rest = { x: ship.x, y: ship.y };
      brain.restSince = now;
    } else if (now - brain.restSince > STALL_SECONDS * 1000) {
      // Two that meet head on would push at each other until one arrived,
      // which is never.
      brain.restSince = now;
      const others = [...state.players.values()].filter((p) => p !== ship && p.hp > 0);
      const { ship: inTheWay } = nearest(ship, others);
      const angle = (inTheWay ? Math.atan2(ship.y - inTheWay.y, ship.x - inTheWay.x) : this.random() * Math.PI * 2) + (this.random() - 0.5) * 1.6;
      const d = 700 + this.random() * 500;
      brain.goal = within(ship.x + Math.cos(angle) * d, ship.y + Math.sin(angle) * d);
      return;
    }
    if (lengthOf(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const around = nearest(ship, pilots).ship ?? ship;
      const angle = this.random() * Math.PI * 2;
      const d = 1300 + this.random() * 900;
      brain.goal = within(around.x + Math.cos(angle) * d, around.y + Math.sin(angle) * d);
    }
  }

  /** The boss's mind: hold the post, and see off whoever attacks it. */
  private guard(brain: Brain, ship: Player, foes: Player[], post: { x: number; y: number }) {
    const before = brain.preyId;
    const near = foes.filter((p) => p.hp > 0 && lengthOf(p.x - post.x, p.y - post.y) <= BOSS_POST_RANGE);
    const prey = near[0];
    if (brain.calls) this.callForHelp(brain, ship, near);
    brain.preyId = prey?.id ?? "";
    if (!prey && before) brain.goal = { ...post };
    if (prey && brain.blows.length > 0) this.strikeWhenDue(brain, ship, prey);
    if (!brain.preyId && lengthOf(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const angle = this.random() * Math.PI * 2;
      brain.goal = { x: post.x + Math.cos(angle) * 500, y: post.y + Math.sin(angle) * 500 };
    }
  }

  /** Set every pirate in earshot on whoever attacks this one, those that turn
   *  up during the fight too. */
  private callForHelp(brain: Brain, ship: Player, foes: Player[]) {
    for (const id of brain.calledOn) if (!foes.some((p) => p.id === id)) brain.calledOn.delete(id);
    if (foes.length === 0) return;
    const { players } = this.host.state;
    const heard = [...this.brains.values()].filter((b) => {
      const other = players.get(b.id);
      return b !== brain && !b.sated && !b.errand && !!other && other.hp > 0 && lengthOf(other.x - ship.x, other.y - ship.y) <= CALL_RANGE;
    });
    if (heard.length === 0) return;
    for (const foe of foes) {
      // Again and again, or their grudges would cool.
      for (const b of heard) this.host.provoke(b.id, foe.id);
      if (brain.calledOn.has(foe.id)) continue;
      brain.calledOn.add(foe.id);
      this.host.tell(foe.id, { kind: "hunted", name: ship.name, color: ship.color, ramming: false, bounty: false, pack: heard.length, called: true, scouted: false });
    }
  }

  /** A named boss's next blow, every few seconds in a fight. */
  private strikeWhenDue(brain: Brain, ship: Player, prey: Player) {
    const now = this.host.state.serverTime;
    const [first, least] = SPECIAL_SECONDS;
    const { level } = this.threat;
    if (!brain.furious && this.isHalfGone(brain, ship)) {
      brain.furious = true;
      brain.blowsStruck = 0;
      brain.specialAt = Math.min(brain.specialAt, now + 1000);
      for (const p of this.pilots()) {
        if (lengthOf(p.x - ship.x, p.y - ship.y) <= CALL_RANGE) this.host.tell(p.id, { kind: "fury", name: ship.name, color: ship.color });
      }
    }
    const wait = Math.max(least, first - 0.25 * Math.max(0, level - NAMED_EVERY)) * (brain.furious ? FURY_WAIT : 1) * 1000;
    // Not the moment the fight begins.
    if (brain.specialAt === 0) brain.specialAt = now + wait / 2;
    if (now < brain.specialAt || lengthOf(prey.x - ship.x, prey.y - ship.y) > SPECIAL_RANGE) return;
    brain.specialAt = now + wait;
    const blows = brain.furious ? brain.fury : brain.blows;
    const blow = blows[brain.blowsStruck++ % blows.length]!;
    for (const special of blow) this.strike(special, brain, ship, prey);
  }

  private isHalfGone(brain: Brain, ship: Player): boolean {
    const left = this.host.hullOf(ship.id).modules.filter((m) => m.hp > 0).length;
    return left < brain.parts * FURY_LEFT || ship.hp < ship.maxHp * FURY_LEFT;
  }

  private strike(special: BossSpecial, brain: Brain, ship: Player, prey: Player) {
    const now = this.host.state.serverTime;
    const harder = 1 + 0.05 * Math.max(0, this.threat.level - NAMED_EVERY);
    const base = { ownerId: brain.id, angle: 0, length: 0 };
    if (special === "beam") {
      const { fuse, length, halfWidth, damage } = BEAM;
      brain.steadyUntil = now + fuse * 1000;
      const angle = Math.atan2(prey.y - ship.y, prey.x - ship.x);
      this.host.strike({ ...base, shape: "beam", x: ship.x, y: ship.y, angle, length, radius: halfWidth, damage: damage * harder, at: now + fuse * 1000 });
    } else if (special === "barrage") {
      const { shots, fuse, apart, radius, spread, damage } = BARRAGE;
      for (let i = 0; i < shots; i++) {
        const angle = this.random() * Math.PI * 2;
        const d = i === 0 ? 0 : spread * Math.sqrt(this.random());
        const seconds = fuse + i * apart;
        // Where they are headed, so standing still and flying on are both risky.
        const lead = this.random();
        this.host.strike({
          ...base,
          shape: "blast",
          x: prey.x + prey.movedVx * seconds * lead + Math.cos(angle) * d,
          y: prey.y + prey.movedVy * seconds * lead + Math.sin(angle) * d,
          radius,
          damage: damage * harder,
          at: now + seconds * 1000,
        });
      }
    } else {
      const { most, ...hatch } = BROOD;
      for (const [kind, n] of Object.entries(hatch)) {
        for (let i = 0; i < n && ship.ownedUnitCount < most; i++) {
          // They don't live on what its hull can feed.
          ship.supplyCap += UNIT_KIND_META[kind]!.supplyCost;
          this.host.addDrone(ship, kind);
        }
      }
    }
  }

  /** Everyone after this pilot. */
  private packOn(preyId: string): Brain[] {
    return [...this.brains.values()].filter((b) => b.preyId === preyId);
  }

  private intercept(ship: Player, prey: Player): Point {
    const speed = PLAYER_SPEED * hullDragFactor(this.host.hullOf(ship.id).weight);
    const seconds = Math.min(INTERCEPT_SECONDS, lengthOf(prey.x - ship.x, prey.y - ship.y) / speed);
    return { x: prey.x + prey.movedVx * seconds, y: prey.y + prey.movedVy * seconds };
  }

  private fly(brain: Brain, ship: Player, now: number) {
    const queue = this.host.queueOf(brain.id);
    if (!queue) return;
    const { state } = this.host;
    const target = state.players.get(brain.preyId);
    // To ram a moving ship, fly at where it is going.
    const prey = target && brain.desperate ? this.intercept(ship, target) : target;
    if (!target || lengthOf(ship.x - brain.anchor.x, ship.y - brain.anchor.y) > STUCK_DISTANCE) {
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
      const d = lengthOf(dx, dy) || 1;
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
        const apart = lengthOf(target.x - ship.x, target.y - ship.y);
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
    const running = prey && !brain.desperate && !wedged && brain.style.tactic === "runs" && brain.closing && now >= brain.fleeUntil;
    const ward = prey && brain.style.warden && !brain.desperate && !wedged ? this.charge(brain, ship) : null;
    if (ward && prey) {
      // On the far side of the one it shields, from where their prey is.
      const away = Math.atan2(ward.y - prey.y, ward.x - prey.x);
      const d = this.host.hullOf(ward.id).radius + this.host.hullOf(brain.id).radius + WARD_BEHIND;
      vx = ward.x + Math.cos(away) * d - ship.x;
      vy = ward.y + Math.sin(away) * d - ship.y;
    }
    const want = Math.atan2(vy, vx);
    const orbits = !!prey && !brain.desperate && !wedged && brain.style.tactic === "orbit" && now >= brain.fleeUntil;
    const heading = this.steer(brain, ship, want, prey, orbits ? this.turretView(brain) : null);
    // Something keeps it from circling this way, or its guns are on the far side
    // of its own ship: go round the other way.
    const orbiting = prey && !ward && !brain.desperate && brain.style.tactic === "orbit";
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
    let throttle = prey || brain.errand || brain.sated || brain.raid || brain.id === this.hunterId ? 1 : CRUISE;
    if (brain.errand?.leaving) throttle = SCOUT_LEAVES_AT;
    if (now < brain.steadyUntil) throttle = 0;
    else if (ward) throttle = clamp(lengthOf(vx, vy) / 200, 0, 1);
    const wreck = brain.id === this.claimantId && !prey ? this.host.derelict() : null;
    if (wreck) throttle = this.isAt(wreck, ship) ? CLAIMANT_THROTTLE : 1;
    if (running) throttle = clamp((lengthOf(prey.x - ship.x, prey.y - ship.y) - RUN_FIRE_AT) / 160, RUN_CREEP, 1);
    if (prey && !wedged && !brain.desperate && brain.style.tactic === "ram" && now >= brain.fleeUntil) {
      const d = lengthOf(prey.x - ship.x, prey.y - ship.y);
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

  /** Whom a Warden flies behind: the nearest of its pack that fights. */
  private charge(brain: Brain, ship: Player): Player | null {
    const mates = [...this.brains.values()]
      .filter((b) => b.pack === brain.pack && b !== brain && !b.style.warden)
      .map((b) => this.host.state.players.get(b.id))
      .filter((p): p is Player => !!p && p.hp > 0);
    return nearest(ship, mates).ship;
  }

  /** Its turrets' view, worked out again only when a part is lost. */
  private turretView(brain: Brain): readonly number[] | null {
    const live = this.host.hullOf(brain.id).modules.filter((m) => m.hp > 0);
    if (live.length !== brain.viewParts) {
      brain.view = turretView(live);
      brain.viewParts = live.length;
    }
    return brain.view;
  }

  /** Whether it has turrets close enough to fire, and none that sees a target. */
  private gunsBlind(brain: Brain, ship: Player, prey: Point): boolean {
    const turrets = this.host.hullOf(brain.id).modules.filter((m) => m.kind === "turret" && m.hp > 0);
    const reach = MODULE_KIND_META.turret!.abilityRange! * 0.9;
    return turrets.length > 0 && lengthOf(prey.x - ship.x, prey.y - ship.y) < reach && turrets.every((m) => !m.targetId);
  }

  /**
   * The heading to fly, given the one it wants. Looks along a ring of
   * headings and takes the best: near the wanted one, near the current one,
   * and clear of rocks, other pirates and the edge of the world. Favoring the
   * current heading, and turning at a limited rate, is what keeps it from
   * dithering between two ways round a rock; so does sticking to a course
   * until another is clearly better.
   */
  private steer(brain: Brain, ship: Player, want: number, prey: Point | undefined, view: readonly number[] | null): number {
    const reach = this.host.hullOf(brain.id).radius;
    // What lies behind the prey isn't in the way.
    const look = prey ? Math.min(LOOK_AHEAD, lengthOf(prey.x - ship.x, prey.y - ship.y)) : LOOK_AHEAD;
    const obstacles: { dx: number; dy: number; clear: number; weight: number }[] = [];
    const consider = (o: { x: number; y: number }, clear: number, weight: number) => {
      const dx = o.x - ship.x;
      const dy = o.y - ship.y;
      if (lengthOf(dx, dy) < look + clear) obstacles.push({ dx, dy, clear, weight });
    };
    const rocks = this.host.rocks.near(ship.x, ship.y, look + reach + ROCK_SPACING);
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

    const toPrey = prey && view && lengthOf(prey.x - ship.x, prey.y - ship.y) < BROADSIDE_WITHIN ? Math.atan2(prey.y - ship.y, prey.x - ship.x) : null;
    const rate = (angle: number): number => {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let score = Math.cos(angle - want) + 0.35 * Math.cos(angle - brain.heading);
      if (view && toPrey !== null) score += BROADSIDE * view[bearingIndex(toPrey - angle)]!;
      for (const o of obstacles) {
        const along = o.dx * cos + o.dy * sin;
        if (along <= 0) continue;
        const aside = Math.abs(o.dx * sin - o.dy * cos);
        if (aside >= o.clear) continue;
        // Worse the sooner it would touch, and the more squarely.
        const gap = Math.max(0, along - Math.sqrt(o.clear ** 2 - aside ** 2));
        score -= o.weight * Math.max(0, 1 - gap / look) * (0.4 + 0.6 * (1 - aside / o.clear));
      }
      if (rocks.length > 0) score -= 3 * rockAhead(rocks, ship, cos, sin, reach + ROCK_SPACING, look);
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
      const distance = lengthOf(prey.x - ship.x, prey.y - ship.y);
      const range = this.jumpWish(brain, ship, distance, now);
      if (range === 0 || this.random() > (brain.style.leap?.chance ?? JUMP_CHANCE)) return null;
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
      const left = lengthOf(prey.x - ship.x, prey.y - ship.y) - brain.jumpShortBy;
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
    return gap > (tactic === "ram" ? JUMP_RANGE_MIN : 450) ? Math.min(gap, brain.style.leap?.max ?? PIRATE_JUMP_MAX) : 0;
  }
}

/** Unsigned angle between two headings. */
function turnBetween(a: number, b: number): number {
  return Math.abs(shortestAngleDelta(a, b));
}

function bearingIndex(angle: number): number {
  return ((Math.round((angle / (Math.PI * 2)) * BEARINGS) % BEARINGS) + BEARINGS) % BEARINGS;
}

/** What share of its turrets sees out at each bearing from the bow, or null
 *  without any. */
function turretView(live: readonly Module[]): readonly number[] | null {
  const shadows = live.filter((m) => m.kind === "turret").map((m) => shadowsOn(m, live));
  if (shadows.length === 0) return null;
  return Array.from({ length: BEARINGS }, (_, i) => shadows.filter((s) => !isShadowed(s, (i / BEARINGS) * Math.PI * 2)).length / shadows.length);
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
    const d = lengthOf(p.x - from.x, p.y - from.y);
    if (d < distance) {
      distance = d;
      ship = p;
    }
  }
  return { ship, distance };
}
