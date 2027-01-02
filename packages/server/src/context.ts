import { GameEvent, LIMP_WEIGHT, type Module, PLAYER_CONTACT_RADIUS, PlayerInput, type Unit } from "@openspace/shared";
import { CarrierState } from "./carrier.js";
import type { ContactProbe } from "./contact-probe.js";
import type { CoreBlast } from "./core-blast.js";
import { FormationState } from "./formation.js";
import type { Dig, Lode } from "./digging.js";
import type { Laps } from "./laps.js";
import { RockPaths } from "./rock-paths.js";
import { TickGrids, createTickGrids } from "./spatial.js";
import type { Strike } from "./strikes.js";

/** What the parts of a tick share. The room owns it and threads it through
 *  `simulateTick`. */

/** A part of the derelict that came off. */
export interface LostPart {
  kind: string;
  x: number;
  y: number;
}

/** A ship's modules plus the totals derived from them. Rebuilt every tick. */
export interface Hull {
  modules: Module[];
  weight: number;
  radius: number;
  /** The levels its cores give its drones (`fleetOf`). */
  fleet: number;
}

const BARE_HULL: Hull = { modules: [], weight: LIMP_WEIGHT, radius: PLAYER_CONTACT_RADIUS, fleet: 0 };

/** The hull `ownerId` flies this tick (a bare core if it has no modules). */
export function hullOf(ctx: SimContext, ownerId: string): Hull {
  return ctx.hulls.get(ownerId) ?? BARE_HULL;
}

/**
 * Result of one server tick. Surfaces asteroid IDs culled this tick so
 * the room can schedule replacements; ArenaRoom owns the respawn queue.
 * `events` is a per-tick log of GameEvents the room broadcasts (kills,
 * bounties, etc.); pulled out and zeroed each tick.
 */
export interface TickResult {
  /** Pilots who came back to life this tick, as bare cores. */
  respawnedIds: string[];
  events: TickEvent[];
}

/** Event emitted by the simulation, augmented with optional `targetSessionId`
 *  for events that should be sent to one client only (e.g. module
 *  bounties). ArenaRoom uses the field to choose broadcast vs client.send. */
export type TickEvent = {
  event: GameEvent;
  /** When set, deliver only to this client; otherwise broadcast to all. */
  targetSessionId?: string;
};

/**
 * Mutable side tables the room owns and threads through the tick. Bundled
 * so adding new per-tick context (kill streaks, last-fire times, ...) is
 * a one-field change instead of a parameter cascade.
 */
export interface SimContext {
  /** Per-player fractional credit accumulator. Mining drips into this and
   *  the room flushes integer parts into player.credits each tick. */
  creditAccrual: Map<string, number>;
  /** The same for the other ores, by `oreIndex` (see `credit` in mining.ts). */
  fineAccrual: Map<string, number[]>;
  /** What came off the derelict this tick (derelict.ts turns it to salvage). */
  lostParts: LostPart[];
  /** Per-pilot minerals owed for repairs, under one (see `mend`). */
  repairDebt: Map<string, number>;
  /** Minerals a pilot earned after their ship was destroyed, paid with the next one (`pay`). */
  owed: Map<string, number>;
  /** Ships whose core touched the edge of the arena, until their death is told. */
  edgeDeaths: Set<string>;
  /** And those that a knock against a rock finished. */
  rockDeaths: Set<string>;
  /** Watches ships in contact, when play is being recorded (`contact-probe.ts`). */
  probe?: ContactProbe;
  /** victim sessionId → sessionId of the player credited with most recent
   *  damage. Used to award bounty on death. Wall instakills clear the entry. */
  lastAttackerByVictim: Map<string, string>;
  /** Allocates a unique projectile id. Owned by the room (counter). */
  allocProjectileId: () => string;
  /** Allocates a unique wreckage id. Owned by the room (counter). */
  allocWreckageId: () => string;
  /** Session ids that asked to respawn this tick — `cullAndRespawn` consumes
   *  the set and teleports + heals each one. Players stay dead until they
   *  appear here, so dying never auto-respawns. */
  pendingRespawnSet: Set<string>;
  /** Dead players whose death has been processed (kill event, wreckage).
   *  Cleared on respawn, so each death is handled exactly once. */
  deathsHandled: Set<string>;
  /** Cores aboard on top of the one in `hasCore`: a Dreadnought's. */
  extraCores: Map<string, number>;
  /** sessionId → ship kills credited this session (leaderboard score). */
  killsByPlayer: Map<string, number>;
  /** Per-anchor formation frame and slot assignment (anchor = owner id,
   *  or wreckage id for orphans). Maintained by `planFormations`. */
  formations: Map<string, FormationState>;
  /** Per-player input cursor (last applied input + coast debt). See
   *  `applyPlayerInputs`. The room deletes a player's entry on leave. */
  inputCursors: Map<string, InputCursor>;
  /** Pairs of ships that crashed lately, and the tick they can again. */
  crashedUntil: Map<string, number>;
  /** Pirates out to ram, and whom: the one ship each will land a jump in. */
  rams: Map<string, string>;
  /** What each pirate holds against whom, and until when (grudges.ts). */
  grudges: Map<string, Map<string, number>>;
  /** Cores about to go up (core-blast.ts). */
  coreBlasts: CoreBlast[];
  /** Times the parts of each tick, for the record of play. */
  laps?: Laps;
  /** Blows a named boss has announced (strikes.ts), */
  strikes: Strike[];
  /** and events from outside a tick, sent with the next one. */
  queuedEvents: GameEvent[];
  /** Per ship: the tick until which its hull heals slowly. */
  underFireUntil: Map<string, number>;
  /** Per side: the shielders whose bubbles are up this tick (bubbles.ts). */
  bubbles: Map<string, Unit[]>;
  /** Per shielder: the tick its bubble last took a hit. */
  bubbleHitAt: Map<string, number>;
  /** A laser with focus: what it last fired at, and how many shots in a row. */
  focusById: Map<string, { targetId: string; shots: number }>;
  /** What is near what: rebuilt at the top of every tick, and again once
   *  everything has moved. */
  grids: TickGrids;
  /** Ways through the rocks (rock-paths.ts). */
  paths: RockPaths;
  /** Per ship: the ore its miners are at. */
  lodes: Map<string, Lode>;
  /** Per miner: the block it is working on. */
  digs: Map<string, Dig>;
  /** Monotonically increasing tick counter. Used to stagger heavy AI
   *  passes (e.g. target re-acquisition) across ticks so we don't pay the
   *  full cost every frame. */
  tickIndex: number;
  /** Per-unit fire-cooldown clock (seconds). Lives off-schema so the
   *  every-tick decrement doesn't dirty the network state — only
   *  `Unit.fireCount` goes on the wire, and only when it actually fires. */
  unitCooldownById: Map<string, number>;
  /** Per-module fire-cooldown clock (seconds). Same role as above. */
  moduleCooldownById: Map<string, number>;
  /** Every ship's hull, by owner. Rebuilt at the top of every tick. */
  hulls: Map<string, Hull>;
  /** Per-ship drone launch state, by owner. Maintained by `runCarriers`. */
  carriers: Map<string, CarrierState>;
  /** Owner-bit lookup from sessionId — lets claimed units pass through
   *  their new ship. Optional so existing test SimContexts that don't
   *  build the room scaffolding still construct cleanly. */
  ownerBitOf?: (sessionId: string) => number | undefined;
  /** Per-tick scratch list of GameEvents to broadcast (kills,
   *  bounties). Cleared at the start of every `simulateTick`; ArenaRoom
   *  drains it from TickResult.events at the end. */
  pendingEvents: TickEvent[];
}

/** Per-player input cursor. `debt` counts ticks the server coasted on `last`
 *  because the queue was empty; each is repaid by acking one later input
 *  without simulating it, so the ship takes exactly one step per client
 *  input, the same as the client's predictor. */
export interface InputCursor {
  last: PlayerInput | null;
  debt: number;
  /** The ship's hull weight over the last WEIGHT_HISTORY_TICKS ticks. An
   *  input's claimed `weight` is floored at the smallest of these: an honest
   *  client's figure is at most a round trip stale, while a client can't
   *  claim a lighter hull than it has had recently to go faster. */
  weightHistory: number[];
  /** Server ticks when the current charge began and when the next jump may
   *  be charged. Jumps count in the client's own sequence numbers, which it
   *  could skip ahead; these hold it to the clock. */
  chargeTick: number;
  readyTick: number;
}

/** Everything empty, with what only the room can say: its ids and owner bits. */
export function createSimContext(room: Pick<SimContext, "allocProjectileId" | "allocWreckageId" | "ownerBitOf" | "laps">): SimContext {
  return {
    ...room,
    creditAccrual: new Map(),
    fineAccrual: new Map(),
    lostParts: [],
    repairDebt: new Map(),
    owed: new Map(),
    edgeDeaths: new Set(),
    rockDeaths: new Set(),
    lastAttackerByVictim: new Map(),
    pendingRespawnSet: new Set(),
    deathsHandled: new Set(),
    extraCores: new Map(),
    killsByPlayer: new Map(),
    formations: new Map(),
    inputCursors: new Map(),
    grids: createTickGrids(),
    paths: new RockPaths(),
    lodes: new Map(),
    digs: new Map(),
    tickIndex: 0,
    unitCooldownById: new Map(),
    moduleCooldownById: new Map(),
    bubbles: new Map(),
    bubbleHitAt: new Map(),
    focusById: new Map(),
    hulls: new Map(),
    carriers: new Map(),
    crashedUntil: new Map(),
    rams: new Map(),
    grudges: new Map(),
    coreBlasts: [],
    strikes: [],
    queuedEvents: [],
    underFireUntil: new Map(),
    pendingEvents: [],
  };
}
