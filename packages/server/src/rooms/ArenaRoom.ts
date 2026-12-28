import { Client, Room } from "colyseus";
import { Laps } from "../laps.js";
import { StateView } from "@colyseus/schema";
import {
  BUILD_INFO,
  TICK_RATE_HZ,
  type SuggestMessage,
  type TelemetryMessage,
  ASTEROID_COUNT,
  EMOTE_COOLDOWN_MS,
  EmoteMessage,
  isKnownEmote,
  SPAWN_INVULN_MS,
  ASTEROID_MIN_SPACING,
  ASTEROID_RESPAWN_DELAY_MS,
  ASTEROID_SPAWN_MARGIN,
  ASTEROID_TIERS,
  AsteroidTier,
  ArenaState,
  Asteroid,
  BuildModuleMessage,
  CREDITS_PER_ASTEROID_HP,
  DesignateTargetMessage,
  DEV_SANDBOX_CREDITS,
  DEV_SANDBOX_SUPPLY_CAP,
  DERELICT_COLOR,
  DERELICT_HP_SHARE,
  DERELICT_NAME,
  DERELICT_PARTS,
  SALVAGE_RADIUS,
  isDerelict,
  LeaderboardEntry,
  MAX_PLAYERS_PER_ROOM,
  MAX_UNITS_PER_PLAYER,
  MODULE_RADIUS,
  asteroidRadius,
  cellProblem,
  hullUnder,
  moduleWorth,
  cellToWorld,
  looseModules,
  hullReaches,
  RecycleModuleMessage,
  TurnGunMessage,
  ScrapDroneMessage,
  isFixedGun,
  UpgradeModuleMessage,
  UpgradeCoreMessage,
  isInert,
  lookupCombatant,
  moduleRecycleRefund,
  MODULE_BUILD_START_HP_FRAC,
  teamOf,
  isSpared,
  AllyAnswerMessage,
  AllyInviteMessage,
  PLAYER_COLORS,
  PLAYER_CONTACT_RADIUS,
  PLAYER_MAX_HP,
  Player,
  PlayerInput,
  STARTING_CREDITS,
  STARTING_SUPPLY_CAP,
  MODULE_KIND_META,
  SpawnUnitMessage,
  Module,
  TICK_MS,
  UNIT_KIND_META,
  UNIT_SPAWN_COOLDOWN_MS,
  Unit,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  isKnownKind,
  isKnownModuleKind,
  isCoreType,
  LIGHTEST_WEIGHT,
  lengthOf,
} from "@openspace/shared";
import {
  addAsteroidBody,
  addCombatantBody,
  BodyRef,
  addModuleCollider,
  addWorldWalls,
  createPhysicsWorld,
  disposePhysicsWorld,
  initPhysics,
  PhysicsWorld,
  removeBody,
  makeWreck,
  setBodyRotation,
} from "../physics.js";
import { dockUnit } from "../carrier.js";
import {
  SimContext,
  forgetUnit,
  hullOf,
  openSpawnPoint,
  pay,
  ownerSlotIndexes,
  positionModule,
  removeModule,
  upgradeCore,
  upgradeModule,
  turnGun,
  scrapDrone,
  isFacing,
  setModuleLevel,
  useCore,
  simulateTick,
  takeLowestFreeSlot,
} from "../simulation.js";
import { dropWreckage, nearestPart } from "../wreckage.js";
import { createTickGrids } from "../spatial.js";
import { provoke } from "../grudges.js";
import { Bounty } from "../bounty.js";
import { Alliances } from "../alliances.js";
import { Derelict } from "../derelict.js";
import { Pirates } from "../pirates.js";
import { armStrike } from "../strikes.js";
import { recomputeViews } from "../views.js";
import { ContactProbe } from "../contact-probe.js";
import { cleanSuggestion, keepSuggestion } from "../suggestions.js";
import { RateLimit, cleanReport, spread, telemetryFromEnv } from "../telemetry.js";

/** Dev-only: rich joins for testing big swarms. Set by `pnpm dev`. */
const DEV_SANDBOX = process.env.DEV_SANDBOX === "1";
/** Pirates roam unless the server is started with PIRATES=0. */
const PIRATES = process.env.PIRATES !== "0";
/** Most ticks one loop wake-up will run to catch up after a stall. */
const MAX_CATCHUP_TICKS = 5;

/** A tick that took this long, or began this late, goes on record, */
const SLOW_TICK_MS = 30;
/** but no more than one in this time. */
const SLOW_TICK_EVERY_MS = 2000;

/** Width of the static perimeter walls in world units. */

export class ArenaRoom extends Room<{ state: ArenaState }> {
  override maxClients = MAX_PLAYERS_PER_ROOM;
  override state = new ArenaState();
  private physics!: PhysicsWorld;
  private bodyRefs = new Map<string, BodyRef>();
  private inputQueues = new Map<string, PlayerInput[]>();
  private colorCursor = 0;
  private unitCounter = 0;
  private asteroidCounter = 0;
  private projectileCounter = 0;
  private moduleCounter = 0;
  private wreckageCounter = 0;
  private lastUnitSpawnAt = new Map<string, number>();
  /** Per-player wall-clock time of last accepted emote. Drives the
   *  EMOTE_COOLDOWN_MS rate limit so a player can't spam the feed. */
  private lastEmoteAt = new Map<string, number>();
  /** Simulation-clock times (serverTime) at which a fresh asteroid should spawn. */
  private pendingAsteroidRespawnAt: number[] = [];
  /** Per-player Rapier collision-group bit (0..14). Lets drones
   *  pass through their own ship — see physics.ts. Bits are recycled from
   *  the free pool on leave so a re-join doesn't exhaust the cap. */
  private ownerBitBySession = new Map<string, number>();
  /** Free-bit pool. `pop()` hands out the lowest bit first. Sized to
   *  MAX_PLAYERS_PER_ROOM so we always have one bit per connected client. */
  private freeOwnerBits: number[] = Array.from(
    { length: MAX_PLAYERS_PER_ROOM },
    (_, i) => MAX_PLAYERS_PER_ROOM - 1 - i,
  );
  /** Per-client previously-visible entity-id set. Used to apply hysteresis
   *  on AOI: an entity stays visible until it's past `AOI_RADIUS_U +
   *  AOI_HYSTERESIS_U` so units skating along the boundary don't pop in
   *  and out every few ticks. */
  private visibleByClient = new Map<string, Set<string>>();
  /** Wall-clock origin of the simulation clock (see `update`). */
  private simEpochMs = 0;
  /** Ticks simulated so far; tick n is due at `simEpochMs + (n + 1) * TICK_MS`
   *  plus `loopSlipMs`. */
  private simTick = 0;
  /** How far the loop's schedule has been pushed back after stalls too long
   *  to catch up. Moves the schedule only, never serverTime. */
  private loopSlipMs = 0;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** The record of play (`telemetry.ts`). Off unless `TELEMETRY_DIR` is set. */
  private telemetry = telemetryFromEnv({ build: BUILD_INFO.sha });
  /** How long each tick took, since the last `server` line. */
  private tickTimes: number[] = [];
  /** Which part of a tick took how long, while there is a record to keep. */
  private laps = this.telemetry.on ? new Laps() : undefined;
  private slowNotedAt = -Infinity;
  private joinedAt = new Map<string, number>();
  private reports = new RateLimit(12, 60_000);
  private suggestions = new RateLimit(5, 10 * 60_000);
  /** Mutable per-tick side tables threaded into `simulateTick`. */
  private simCtx: SimContext = {
    creditAccrual: new Map(),
    lostParts: [],
    repairDebt: new Map(),
    owed: new Map(),
    edgeDeaths: new Set(),
    lastAttackerByVictim: new Map(),
    allocProjectileId: () => `r${++this.projectileCounter}`,
    allocWreckageId: () => `w${++this.wreckageCounter}`,
    pendingRespawnSet: new Set(),
    deathsHandled: new Set(),
    extraCores: new Map(),
    killsByPlayer: new Map(),
    formations: new Map(),
    inputCursors: new Map(),
    grids: createTickGrids(),
    tickIndex: 0,
    unitCooldownById: new Map(),
    moduleCooldownById: new Map(),
    bubbles: new Map(),
    bubbleHitAt: new Map(),
    ownerBitOf: (sessionId: string) => this.ownerBitBySession.get(sessionId),
    hulls: new Map(),
    carriers: new Map(),
    crashedUntil: new Map(),
    rams: new Map(),
    grudges: new Map(),
    coreBlasts: [],
    laps: this.laps,
    strikes: [],
    queuedEvents: [],
    underFireUntil: new Map(),
    pendingEvents: [],
  };

  private derelict = new Derelict({
    state: this.state,
    takeLostParts: () => this.simCtx.lostParts.splice(0),
    isClear: (x, y, radius) => this.isAsteroidPlacementClear(x, y, radius),
    addDerelict: (id, x, y, rotation) => this.addDerelict(id, { x, y }, rotation),
    removeModules: (id) => this.removeModulesOf(id),
    removeShip: (id) => this.removeShip(id),
    addSalvage: (x, y, minerals) => {
      const chunk = this.addAsteroid(x, y, SALVAGE_RADIUS, minerals / CREDITS_PER_ASTEROID_HP);
      chunk.salvage = true;
      return chunk;
    },
    dropCore: (ship) => void dropWreckage(this.state, this.simCtx, ship, ship.x, ship.y, 0, 0, true),
    announce: (event) => this.broadcast("event", event),
  });

  private bounty = new Bounty({
    state: this.state,
    announce: (event) => this.broadcast("event", event),
    pay: (pilot, minerals) => pay(this.simCtx, pilot, minerals),
  });

  private pirates = new Pirates({
    state: this.state,
    hullOf: (id) => hullOf(this.simCtx, id),
    addShip: (id, name, color, at) =>
      this.freeOwnerBits.length > 0 ? this.addShip(id, name, color, at) : null,
    removeShip: (id) => this.removeShip(id),
    addModule: (ship, kind, gx, gy, level) => this.addBuiltModule(ship, kind, gx, gy, level),
    addDrone: (ship, kind) => {
      ship.supplyUsed += UNIT_KIND_META[kind]?.supplyCost ?? 0;
      this.spawnUnit(ship.id, kind, ship.x, ship.y);
    },
    queueOf: (id) => this.inputQueues.get(id),
    freeSlots: () => this.freeOwnerBits.length,
    stowCores: (id, count) => void this.simCtx.extraCores.set(id, count),
    derelict: () => this.derelict.ship,
    nearestPart: (shipId, to) => nearestPart(this.state, this.simCtx, shipId, to),
    wanted: () => this.bounty.wanted,
    provoke: (pirateId, pilotId) => provoke(this.state, this.simCtx, pirateId, pilotId),
    ram: (pirateId, preyId) => void (preyId ? this.simCtx.rams.set(pirateId, preyId) : this.simCtx.rams.delete(pirateId)),
    tell: (playerId, event) => this.clients.find((c) => c.sessionId === playerId)?.send("event", event),
    rocksNear: (x, y, radius, each) => this.simCtx.grids.asteroids.forEachInRadius(x, y, radius, each),
    strike: (strike) => armStrike(this.state, this.simCtx, strike),
    ended: (career) => this.telemetry.log("pirate", { ...career }),
  });

  private alliances = new Alliances({
    state: this.state,
    lastAttackerByVictim: this.simCtx.lastAttackerByVictim,
    tell: (playerId, event) => this.clients.find((c) => c.sessionId === playerId)?.send("event", event),
  });

  override async onCreate() {
    await initPhysics();
    this.physics = createPhysicsWorld();
    addWorldWalls(this.physics);
    for (let i = 0; i < ASTEROID_COUNT; i++) this.spawnAsteroid();

    // Fixed-dt loop: every step advances the sim by exactly TICK_DT and
    // serverTime by exactly TICK_MS, and a late wake-up runs catch-up steps
    // instead of stretching one. Patches go out from update() itself
    // (patchRate null), so every snapshot carries exactly one tick.
    this.patchRate = null;
    this.simEpochMs = performance.now();
    this.runLoop();

    this.onMessage<PlayerInput>("input", (client, payload) => {
      if (!isValidInput(payload)) return;
      const queue = this.inputQueues.get(client.sessionId);
      if (!queue) return;
      const player = this.state.players.get(client.sessionId);
      if (player && payload.seq <= player.lastProcessedInputSeq) return;
      queue.push(payload);
    });

    this.onMessage<SpawnUnitMessage>("spawn-unit", (client, payload) => {
      const kind = payload?.kind ?? "rammer";
      if (!isKnownKind(kind)) return;
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp <= 0) return;
      const meta = UNIT_KIND_META[kind];
      if (!meta) return;
      if (player.credits < meta.cost) return;
      if (player.supplyUsed + meta.supplyCost > player.supplyCap) return;
      // Hard per-player live-unit cap. ownedUnitCount counts only non-orphan
      // units, so a dead player's wreckage swarm doesn't block their respawn
      // from spawning fresh units.
      if (player.ownedUnitCount >= MAX_UNITS_PER_PLAYER) return;
      const now = performance.now();
      const last = this.lastUnitSpawnAt.get(client.sessionId) ?? 0;
      if (now - last < UNIT_SPAWN_COOLDOWN_MS) return;
      this.lastUnitSpawnAt.set(client.sessionId, now);
      player.credits -= meta.cost;
      player.invested += meta.cost;
      player.supplyUsed += meta.supplyCost;
      this.spawnUnit(client.sessionId, kind, player.x, player.y);
    });

    this.onMessage<ScrapDroneMessage>("scrap-drone", (client, payload) => {
      if (!payload || !isKnownKind(payload.kind)) return;
      const refund = scrapDrone(this.state, this.bodyRefs, this.physics, this.simCtx, client.sessionId, payload.kind);
      if (refund !== null) client.send("event", { kind: "scrapped" as const, unitKind: payload.kind, refund });
    });

    this.onMessage<BuildModuleMessage>("build-module", (client, payload) => {
      if (!payload || !isKnownModuleKind(payload.kind)) return;
      const { kind, gx, gy } = payload;
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp <= 0) return;
      const meta = MODULE_KIND_META[kind]!;
      if (meta.captured && !(player.hasCore && isCoreType(payload.core))) return;
      const all = this.modulesOf(client.sessionId);
      const replaced = hullUnder(all, kind, gx, gy);
      const modules = replaced ? all.filter((m) => m !== replaced) : all;
      if (cellProblem(modules, gx, gy) !== null) return;
      const cost = meta.cost - (replaced ? refundFor(replaced) : 0);
      if (player.credits < cost) return;
      if (
        meta.maxPerPlayer !== undefined &&
        modules.filter((m) => m.kind === kind).length >= meta.maxPerPlayer
      ) {
        return;
      }
      const at = cellToWorld(player, gx, gy);
      if (this.isCellBlocked(client.sessionId, at.x, at.y)) return;
      player.credits -= cost;
      player.invested += cost;
      // Swapped at once, so nothing that hangs on the old piece comes loose.
      if (replaced) removeModule(this.state, replaced, this.bodyRefs, this.physics, this.simCtx);
      // Supply is added when construction finishes (advanceConstruction).
      const module = this.spawnModule(player, kind, gx, gy);
      if (module && isFixedGun(kind) && isFacing(payload.facing)) module.facing = payload.facing;
      // It starts out as sound as what it replaces, not as a weak spot.
      if (module && replaced) module.hp = Math.min(module.maxHp, Math.max(module.hp, replaced.hp));
      if (module && meta.captured && isCoreType(payload.core)) {
        player.hasCore = false;
        module.core = payload.core;
      }
    });

    this.onMessage<UpgradeCoreMessage>("upgrade-core", (client, payload) => {
      if (!payload || typeof payload.id !== "string") return;
      upgradeCore(this.state, client.sessionId, payload.id);
    });

    this.onMessage<UpgradeModuleMessage>("upgrade-module", (client, payload) => {
      if (!payload || typeof payload.id !== "string") return;
      upgradeModule(this.state, client.sessionId, payload.id);
    });

    this.onMessage<TurnGunMessage>("turn-gun", (client, payload) => {
      if (!payload || typeof payload.id !== "string") return;
      turnGun(this.state, this.simCtx, client.sessionId, payload.id, payload.facing);
    });

    this.onMessage<RecycleModuleMessage>("recycle-module", (client, payload) => {
      if (!payload || typeof payload.id !== "string") return;
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp <= 0) return;
      const module = this.state.modules.get(payload.id);
      if (!module || module.ownerId !== client.sessionId) return;
      const meta = MODULE_KIND_META[module.kind];
      if (!meta) return;
      // Only pieces nothing else hangs from: recycling is never a way to
      // drop half a ship by accident.
      const rest = this.modulesOf(client.sessionId).filter((m) => m !== module);
      if (looseModules(rest).length > 0) return;
      const unfinished = module.completesAt > 0;
      const refund = refundFor(module);
      player.credits += refund;
      player.invested = Math.max(0, player.invested - refund);
      if (unfinished && meta.captured) player.hasCore = true;
      removeModule(this.state, module, this.bodyRefs, this.physics, this.simCtx);
    });

    this.onMessage("use-core", (client) => {
      if (!useCore(this.state, this.simCtx, client.sessionId)) return;
      this.broadcast("event", { kind: "core-used" as const, playerId: client.sessionId });
    });

    this.onMessage("respawn", (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp > 0) return;
      this.simCtx.pendingRespawnSet.add(client.sessionId);
    });

    this.onMessage<DesignateTargetMessage>("designate-target", (client, payload) => {
      if (!payload || typeof payload.targetId !== "string") return;
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp <= 0) return;
      // Empty string clears focus — same write path as a successful set,
      // just unconditional.
      if (payload.targetId === "") {
        player.focusTargetId = "";
        return;
      }
      // Try combatant first (player/unit/module), then asteroid.
      // Asteroids aren't in the Combatant union — separate map lookup.
      const combatant = lookupCombatant(this.state, payload.targetId);
      if (combatant) {
        // Reject our own and our allies (no friendly-fire focus) and neutral
        // (orphan wreckage units). Repair drones still pick damaged friendlies
        // automatically; this slot is for offense.
        if (isSpared(this.state, client.sessionId, teamOf(combatant))) return;
        if (isInert(combatant)) return;
        player.focusTargetId = payload.targetId;
        return;
      }
      const asteroid = this.state.asteroids.get(payload.targetId);
      if (asteroid && asteroid.hp > 0) {
        player.focusTargetId = payload.targetId;
        return;
      }
      // Unknown id — silently ignore (stale click during a fast respawn).
    });

    this.onMessage<AllyInviteMessage>("ally-invite", (client, payload) => {
      if (!payload || typeof payload.id !== "string") return;
      this.alliances.invite(client.sessionId, payload.id);
    });

    this.onMessage<AllyAnswerMessage>("ally-answer", (client, payload) => {
      if (!payload || typeof payload.id !== "string" || typeof payload.accept !== "boolean") return;
      this.alliances.answer(client.sessionId, payload.id, payload.accept);
    });

    this.onMessage("ally-leave", (client) => this.alliances.leave(client.sessionId));

    this.onMessage<EmoteMessage>("emote", (client, payload) => {
      if (!payload || !isKnownEmote(payload.emote)) return;
      const player = this.state.players.get(client.sessionId);
      if (!player) return; // emoting while dead is fine — no hp gate
      const now = performance.now();
      const last = this.lastEmoteAt.get(client.sessionId) ?? 0;
      if (now - last < EMOTE_COOLDOWN_MS) return;
      this.lastEmoteAt.set(client.sessionId, now);
      // Broadcast directly (no need to route through pendingEvents — this
      // isn't tied to a sim tick). Same channel as other GameEvents.
      this.broadcast("event", {
        kind: "emote" as const,
        senderId: client.sessionId,
        senderName: player.name,
        senderColor: player.color,
        emote: payload.emote,
      });
    });

    this.onMessage<SuggestMessage>("suggest", (client, payload) => void this.suggested(client, payload));
    this.onMessage<TelemetryMessage>("telemetry", (client, payload) => this.heard(client.sessionId, payload));
    if (this.telemetry.on) {
      this.simCtx.probe = new ContactProbe(this.telemetry, (id) => ({
        name: this.state.players.get(id)?.name ?? id,
        hull: hullOf(this.simCtx, id).modules,
      }));
      this.telemetry.log("room", { room: this.roomId });
    }

    console.log(`[ArenaRoom ${this.roomId}] created${DEV_SANDBOX ? " (DEV_SANDBOX)" : ""}`);
  }

  private spawnUnit(ownerId: string, kind: string, x: number, y: number) {
    const meta = UNIT_KIND_META[kind];
    if (!meta) return;

    const unit = new Unit();
    unit.id = `u${++this.unitCounter}`;
    unit.ownerId = ownerId;
    unit.kind = kind;
    unit.x = x;
    unit.y = y;
    unit.hp = meta.maxHp;
    unit.maxHp = meta.maxHp;
    unit.shield = meta.maxShield;
    unit.maxShield = meta.maxShield;
    unit.targetId = "";
    unit.slotIndex = this.allocSlot(ownerId);
    this.state.units.set(unit.id, unit);
    // Counted here, alongside the supplyUsed bump at the call site.
    const owner = this.state.players.get(ownerId);
    if (owner) owner.ownedUnitCount++;

    const ref = addCombatantBody(this.physics, {
      entityId: unit.id,
      x,
      y,
      radius: meta.contactRadius,
      ownerBit: this.ownerBitBySession.get(ownerId),
      // Same-team unit pairs share collision passthrough so dense
      // formations don't fight the solver. Cross-team contacts (rammer
      // detonation, mutual collision damage) keep the standard path.
      passSameOwner: true,
    });
    this.bodyRefs.set(unit.id, ref);
    // Built inside the ship; it launches when there is something to do.
    dockUnit(unit, this.bodyRefs);
  }

  override onJoin(client: Client, options?: { name?: unknown }) {
    // Pilots come first: a pirate gives up its slot.
    if (this.freeOwnerBits.length === 0) this.pirates.makeRoom();
    const name = sanitizeName(options?.name, this.colorCursor);
    const color = PLAYER_COLORS[this.colorCursor % PLAYER_COLORS.length] ?? "#ffffff";
    const player = this.addShip(client.sessionId, name, color, openSpawnPoint(this.state));
    this.addStarterEngine(player);
    if (DEV_SANDBOX) {
      player.credits = DEV_SANDBOX_CREDITS;
      player.supplyCap = DEV_SANDBOX_SUPPLY_CAP;
      player.hasCore = true;
    }
    this.colorCursor++;
    // Per-client view: every entity map in ArenaState is view-filtered, so
    // without a view the client receives nothing. recomputeViews in the
    // tick loop populates it with everything inside AOI of this player's
    // ship plus their own owned entities.
    client.view = new StateView();
    this.visibleByClient.set(client.sessionId, new Set());

    console.log(`[ArenaRoom] join ${client.sessionId} name=${player.name} color=${player.color}`);
    this.joinedAt.set(client.sessionId, Date.now());
    this.telemetry.log("join", { id: client.sessionId, name: player.name, pilots: this.clients.length });
  }

  /** A bare ship with its body and input queue, for a pilot or a pirate. */
  private addShip(id: string, name: string, color: string, at: { x: number; y: number }, slot = true): Player {
    const player = new Player();
    player.id = id;
    player.name = name;
    player.x = at.x;
    player.y = at.y;
    player.rotation = player.lastRotation = 0;
    player.color = color;
    player.hp = PLAYER_MAX_HP;
    player.maxHp = PLAYER_MAX_HP;
    player.credits = STARTING_CREDITS;
    // Fresh ship is invulnerable for SPAWN_INVULN_MS so the new player
    // has time to build a few modules + miners without being insta-
    // killed at spawn. Same window applies on respawn (cullAndRespawn).
    player.invulnerableUntil = this.state.serverTime + SPAWN_INVULN_MS;
    player.supplyCap = STARTING_SUPPLY_CAP;
    player.supplyUsed = 0;

    this.state.players.set(id, player);
    this.inputQueues.set(id, []);
    // Allocate this player's owner-bit for collision groups — must happen
    // BEFORE the player ship body is created so the ship's collision
    // group is set correctly on its first tick.
    const ownerBit = slot ? this.freeOwnerBits.pop() : undefined;
    if (ownerBit !== undefined) {
      this.ownerBitBySession.set(id, ownerBit);
    }
    const ref = addCombatantBody(this.physics, {
      entityId: id,
      x: at.x,
      y: at.y,
      radius: PLAYER_CONTACT_RADIUS,
      isShip: true,
      ownerBit,
    });
    this.bodyRefs.set(id, ref);
    return player;
  }

  override onLeave(client: Client) {
    const ship = this.state.players.get(client.sessionId);
    const since = this.joinedAt.get(client.sessionId);
    this.telemetry.log("leave", {
      id: client.sessionId,
      name: ship?.name,
      secs: since ? Math.round((Date.now() - since) / 1000) : 0,
      parts: hullOf(this.simCtx, client.sessionId).modules.length,
      minerals: ship?.credits,
    });
    this.joinedAt.delete(client.sessionId);
    this.reports.forget(client.sessionId);
    this.suggestions.forget(client.sessionId);
    this.removeShip(client.sessionId);
    console.log(`[ArenaRoom] leave ${client.sessionId}`);
  }

  private removeModulesOf(id: string) {
    for (const m of this.modulesOf(id)) removeModule(this.state, m, this.bodyRefs, this.physics, this.simCtx);
  }

  /** The derelict takes no slot and is nailed in place. */
  private addDerelict(id: string, at: { x: number; y: number }, rotation: number): Player {
    const ship = this.addShip(id, DERELICT_NAME, DERELICT_COLOR, at, false);
    ship.credits = 0;
    ship.invulnerableUntil = 0;
    ship.rotation = ship.lastRotation = rotation;
    const { body } = this.bodyRefs.get(id)!;
    setBodyRotation(body, rotation);
    for (const part of DERELICT_PARTS) {
      const m = this.spawnModule(ship, part.kind, part.gx, part.gy);
      if (!m) continue;
      m.completesAt = 0;
      m.hp = m.maxHp = Math.round(m.maxHp * DERELICT_HP_SHARE);
    }
    makeWreck(body);
    return ship;
  }

  /** Take a ship out of the arena, with its modules, drones and records. */
  private removeShip(id: string) {
    this.alliances.remove(id);
    this.removeModulesOf(id);
    const playerRef = this.bodyRefs.get(id);
    if (playerRef) {
      removeBody(this.physics, playerRef);
      this.bodyRefs.delete(id);
    }
    this.state.players.delete(id);
    this.state.leaderboard.delete(id);
    this.inputQueues.delete(id);
    this.simCtx.inputCursors.delete(id);
    this.lastUnitSpawnAt.delete(id);
    this.lastEmoteAt.delete(id);
    this.visibleByClient.delete(id);
    // Recycle the leaver's owner-bit so a future join can take it. The
    // leaver's ship and units are torn down here too, so no live body
    // still references this bit by the time we hand it out again.
    const leaverBit = this.ownerBitBySession.get(id);
    if (leaverBit !== undefined) {
      this.ownerBitBySession.delete(id);
      this.freeOwnerBits.push(leaverBit);
    }
    this.simCtx.creditAccrual.delete(id);
    this.simCtx.repairDebt.delete(id);
    this.simCtx.owed.delete(id);
    this.simCtx.lastAttackerByVictim.delete(id);
    this.simCtx.pendingRespawnSet.delete(id);
    this.simCtx.deathsHandled.delete(id);
    this.simCtx.extraCores.delete(id);
    this.simCtx.killsByPlayer.delete(id);
    this.simCtx.underFireUntil.delete(id);
    // Also drop any entries where the leaver was the attacker — stale references.
    for (const [victimId, attackerId] of this.simCtx.lastAttackerByVictim) {
      if (attackerId === id) this.simCtx.lastAttackerByVictim.delete(victimId);
    }

    // Remove every unit owned by the leaving player + their physics bodies.
    const owned: string[] = [];
    for (const unit of this.state.units.values()) {
      if (unit.ownerId === id) owned.push(unit.id);
    }
    for (const unitId of owned) {
      const ref = this.bodyRefs.get(unitId);
      if (ref) removeBody(this.physics, ref);
      this.bodyRefs.delete(unitId);
      this.state.units.delete(unitId);
      forgetUnit(this.simCtx, unitId);
    }
  }

  /**
   * Run every tick that is due, then sleep until the next one. Colyseus'
   * setFixedTimestep drives its accumulator from `setInterval(33.33)`, which
   * Node truncates to 33 ms; with timer jitter some wake-ups ran no step and
   * others two, so snapshots left in uneven pairs (66 ms gaps) and clients
   * padded their interpolation delay to cover them. Waking at each tick's
   * own due time sends every snapshot within a millisecond or so of it.
   */
  private runLoop = () => {
    try {
      let ran = 0;
      while (performance.now() >= this.tickDueAt() && ran < MAX_CATCHUP_TICKS) {
        const began = performance.now();
        const late = began - this.tickDueAt();
        this.laps?.start();
        this.update(this.simTick);
        this.laps?.lap("events");
        if (this.telemetry.on) {
          const took = performance.now() - began;
          this.timed(took);
          // The catch-up ticks after a slow one are late because of it.
          if (ran === 0) this.noteSlow(took, late, began);
        }
        this.simTick++;
        ran++;
      }
      if (ran === MAX_CATCHUP_TICKS) {
        // Too far behind (a long GC or a suspended VM): skip ahead rather
        // than replay a burst of stale ticks.
        this.loopSlipMs += Math.max(0, performance.now() - this.tickDueAt());
      }
    } finally {
      if (!this.disposed) this.loopTimer = setTimeout(this.runLoop, Math.max(0, Math.ceil(this.tickDueAt() - performance.now())));
    }
  };

  /** Write down where the time went in a tick players would feel, or how late
   *  it began when something outside of the ticks held it up. */
  private noteSlow(took: number, late: number, now: number) {
    if (took < SLOW_TICK_MS && late < SLOW_TICK_MS) return;
    if (now - this.slowNotedAt < SLOW_TICK_EVERY_MS) return;
    this.slowNotedAt = now;
    this.telemetry.log("slow-tick", {
      tick: this.simTick,
      ms: Math.round(took * 10) / 10,
      late: Math.round(late * 10) / 10,
      parts: this.laps?.slowest(2),
      units: this.state.units.size,
      modules: this.state.modules.size,
      ships: this.state.players.size,
    });
  }

  /** Note a tick's cost, and once a minute write how the server is doing. */
  private timed(ms: number) {
    this.tickTimes.push(ms);
    if (this.tickTimes.length < 60 * TICK_RATE_HZ) return;
    let pirates = 0;
    for (const id of this.state.players.keys()) if (!this.joinedAt.has(id)) pirates++;
    this.telemetry.log("server", {
      tick: this.simTick,
      tickMs: spread(this.tickTimes),
      slipMs: Math.round(this.loopSlipMs),
      pilots: this.clients.length,
      others: pirates,
      units: this.state.units.size,
      parts: this.state.modules.size,
      shots: this.state.projectiles.size,
      rocks: this.state.asteroids.size,
      rssMb: Math.round(process.memoryUsage.rss() / 1e6),
    });
    this.tickTimes = [];
  }

  /** A client's word about itself (`TelemetryMessage`). */
  private heard(id: string, payload: TelemetryMessage | undefined) {
    if (!this.telemetry.on || !payload || !this.reports.allow(id, Date.now())) return;
    const data = cleanReport(payload.data) ?? {};
    const name = this.state.players.get(id)?.name;
    if (payload.what === "mark") {
      const ship = this.state.players.get(id);
      const traced = this.simCtx.probe?.mark(id, this.simCtx.tickIndex) ?? 0;
      this.telemetry.log("mark", { id, name, tick: this.simCtx.tickIndex, traced, x: ship && Math.round(ship.x), y: ship && Math.round(ship.y), ...data });
    } else if (payload.what === "hello" || payload.what === "perf" || payload.what === "error") {
      this.telemetry.log(`client-${payload.what}`, { id, name, ...data });
    }
  }

  /** A player would like to see something; they hear whether it was kept. */
  private async suggested(client: Client, payload: SuggestMessage | undefined) {
    const text = cleanSuggestion(payload?.text);
    const allowed = text !== null && this.suggestions.allow(client.sessionId, Date.now());
    const ship = this.state.players.get(client.sessionId);
    const kept = allowed && (await keepSuggestion(process.env.TELEMETRY_DIR, { name: ship?.name ?? "", text, threat: this.state.threat }));
    client.send("suggested", { ok: kept });
  }

  private tickDueAt(): number {
    return this.simEpochMs + this.loopSlipMs + (this.simTick + 1) * TICK_MS;
  }

  override onDispose() {
    this.disposed = true;
    this.simCtx.probe?.close();
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = null;
    if (this.physics) disposePhysicsWorld(this.physics);
    this.bodyRefs.clear();
    console.log(`[ArenaRoom ${this.roomId}] disposed`);
  }

  private update(tick: number) {
    // Simulation clock, not wall time: positions advance by a fixed dt per
    // tick, so timestamps must too or client interpolation sees the
    // timer jitter as speed changes.
    const now = this.simEpochMs + (tick + 1) * TICK_MS;
    this.state.serverTime = now;
    this.derelict.update();
    this.alliances.update();
    const threat = this.state.threat;
    this.laps?.lap("derelict");
    if (PIRATES) this.pirates.update();
    this.laps?.lap("pirates");
    if (this.state.threat !== threat) this.telemetry.log("threat", { level: this.state.threat, was: threat, pilots: this.clients.length });
    const result = simulateTick(
      this.state,
      this.inputQueues,
      this.bodyRefs,
      this.physics,
      this.simCtx,
    );
    this.laps?.lap("deaths");
    for (const id of result.respawnedIds) {
      const ship = this.state.players.get(id);
      if (ship) this.addStarterEngine(ship);
    }
    for (let i = 0; i < result.culledAsteroidIds.length; i++) {
      this.pendingAsteroidRespawnAt.push(now + ASTEROID_RESPAWN_DELAY_MS);
    }
    // Flush whole-credit parts from the accrual map onto player.credits.
    // Fractional remainder stays in the accumulator until it crosses 1.
    for (const [sessionId, accrued] of this.simCtx.creditAccrual) {
      if (accrued < 1) continue;
      const whole = Math.floor(accrued);
      this.simCtx.creditAccrual.set(sessionId, accrued - whole);
      const player = this.state.players.get(sessionId);
      if (player) player.credits += whole;
    }
    if (this.pendingAsteroidRespawnAt.length > 0) {
      // Drain any that are due. Order doesn't matter — each entry is just
      // a "spawn one fresh asteroid now" cue.
      let kept: number[] | null = null;
      for (let i = 0; i < this.pendingAsteroidRespawnAt.length; i++) {
        const due = this.pendingAsteroidRespawnAt[i]!;
        if (due <= now) {
          this.spawnAsteroid();
        } else {
          (kept ??= []).push(due);
        }
      }
      this.pendingAsteroidRespawnAt = kept ?? [];
    }
    this.recomputeLeaderboard();
    this.laps?.lap("leaderboard");
    recomputeViews(this.state, this.simCtx.grids, this.clients, this.visibleByClient, (id) => {
      const last = this.simCtx.inputCursors.get(id)?.last;
      return last ? { x: last.targetX, y: last.targetY } : null;
    });
    // One snapshot per tick (patchRate is null, see onCreate), sent before
    // this tick's events so clients see the state an event refers to.
    this.laps?.lap("views");
    this.broadcastPatch();
    this.laps?.lap("sending");
    // Drain GameEvents emitted this tick. Most go via room.broadcast()
    // (kills, emotes); events with `targetSessionId` set (bounties) go to
    // that one client.
    if (result.events.length > 0) {
      for (const tev of result.events) {
        if (tev.targetSessionId) {
          const client = this.clients.find(
            (c) => c.sessionId === tev.targetSessionId,
          );
          if (client) client.send("event", tev.event);
        } else {
          this.broadcast("event", tev.event);
        }
      }
    }
    this.bounty.update(result.events.map((e) => e.event));
    if (this.telemetry.on) {
      this.simCtx.probe?.endTick(this.simCtx.tickIndex);
      for (const { event } of result.events) {
        if (event.kind === "kill") this.telemetry.log("kill", { by: event.killerName, of: event.victimName, edge: event.byEdge === true });
        else if (event.kind === "core-used") this.telemetry.log("core-used", { id: event.playerId });
      }
    }
  }

  /**
   * Refresh the leaderboard MapSchema from authoritative state. Runs every
   * tick — it's small (≤ MAX_PLAYERS_PER_ROOM entries) and clients use it
   * for the rank list and minimap legends, neither of which can derive
   * counts from the AOI-filtered units map.
   */
  private recomputeLeaderboard() {
    const unitCounts = new Map<string, number>();
    for (const u of this.state.units.values()) {
      if (u.wreckageId) continue;
      unitCounts.set(u.ownerId, (unitCounts.get(u.ownerId) ?? 0) + 1);
    }
    for (const [sessionId, player] of this.state.players) {
      if (isDerelict(sessionId)) continue;
      let entry = this.state.leaderboard.get(sessionId);
      if (!entry) {
        entry = new LeaderboardEntry();
        entry.id = sessionId;
        this.state.leaderboard.set(sessionId, entry);
      }
      // Only assign when changed — Colyseus dirty-tracking is field-level,
      // and most ticks only `unitCount` shifts. Skipping no-op writes keeps
      // the patch stream small.
      if (entry.name !== player.name) entry.name = player.name;
      if (entry.color !== player.color) entry.color = player.color;
      if (entry.deathCount !== player.deathCount) entry.deathCount = player.deathCount;
      const isDead = player.hp <= 0;
      if (entry.isDead !== isDead) entry.isDead = isDead;
      const count = unitCounts.get(sessionId) ?? 0;
      if (entry.unitCount !== count) entry.unitCount = count;
      const kills = this.simCtx.killsByPlayer.get(sessionId) ?? 0;
      if (entry.kills !== kills) entry.kills = kills;
      if (entry.alliance !== player.alliance) entry.alliance = player.alliance;
    }
  }

  /**
   * Pick a position not too close to any existing asteroid or player and
   * drop a fresh asteroid there. Bails after a few attempts (the field
   * just stays one short for a tick — next cull adds another respawn cue).
   */
  private spawnAsteroid() {
    const tier = pickAsteroidTier();
    const lo = ASTEROID_SPAWN_MARGIN + tier.radius;
    const hiX = WORLD_WIDTH - ASTEROID_SPAWN_MARGIN - tier.radius;
    const hiY = WORLD_HEIGHT - ASTEROID_SPAWN_MARGIN - tier.radius;
    let x = 0;
    let y = 0;
    let placed = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      x = lo + Math.random() * (hiX - lo);
      y = lo + Math.random() * (hiY - lo);
      if (this.isAsteroidPlacementClear(x, y, tier.radius)) {
        placed = true;
        break;
      }
    }
    if (placed) this.addAsteroid(x, y, tier.radius, tier.hp);
  }

  private addAsteroid(x: number, y: number, radius: number, hp: number): Asteroid {
    const asteroid = new Asteroid();
    asteroid.id = `a${++this.asteroidCounter}`;
    asteroid.x = Math.round(x);
    asteroid.y = Math.round(y);
    asteroid.radius = radius;
    asteroid.hp = hp;
    asteroid.maxHp = hp;
    asteroid.resourceValue = Math.round(hp * CREDITS_PER_ASTEROID_HP);
    asteroid.lastHitBy = "";
    this.state.asteroids.set(asteroid.id, asteroid);
    this.simCtx.grids.rocksIndexed = -1;

    const ref = addAsteroidBody(this.physics, {
      entityId: asteroid.id,
      x,
      y,
      radius,
    });
    this.bodyRefs.set(asteroid.id, ref);
    return asteroid;
  }

  private modulesOf(ownerId: string): Module[] {
    return [...this.state.modules.values()].filter((m) => m.ownerId === ownerId);
  }

  /** Whether a rock or someone else's ship is in the way of a new module. */
  private isCellBlocked(ownerId: string, x: number, y: number): boolean {
    for (const a of this.state.asteroids.values()) {
      if (a.salvage) continue; // ships fly over it
      const r = asteroidRadius(a.radius, a.hp, a.maxHp) + MODULE_RADIUS;
      if (lengthOf(a.x - x, a.y - y) < r) return true;
    }
    for (const p of this.state.players.values()) {
      if (p.id === ownerId || p.hp <= 0) continue;
      if (hullReaches(p, hullOf(this.simCtx, p.id).modules, x, y, MODULE_RADIUS)) return true;
    }
    return false;
  }

  /** The engine every pilot starts with, behind the core. */
  private addStarterEngine(ship: Player) {
    this.addBuiltModule(ship, "engine", -1, 0);
  }

  private addBuiltModule(ship: Player, kind: string, gx: number, gy: number, level = 1) {
    const m = this.spawnModule(ship, kind, gx, gy);
    if (!m) return;
    if (level > 1) setModuleLevel(m, level);
    m.hp = m.maxHp;
    // Due already: the next tick finishes it and adds its supply.
    m.completesAt = this.state.serverTime;
  }

  private spawnModule(ship: Player, kind: string, gx: number, gy: number): Module | null {
    const meta = MODULE_KIND_META[kind];
    const shipRef = this.bodyRefs.get(ship.id);
    if (!meta || !shipRef) return null;
    const m = new Module();
    m.id = `m${++this.moduleCounter}`;
    m.ownerId = ship.id;
    m.kind = kind;
    m.color = ship.color;
    m.gx = gx;
    m.gy = gy;
    positionModule(m, ship);
    m.maxHp = meta.hp;
    m.hp = Math.max(1, meta.hp * MODULE_BUILD_START_HP_FRAC);
    m.completesAt = this.state.serverTime + meta.buildSeconds * 1000;
    this.state.modules.set(m.id, m);
    const ownerBit = this.ownerBitBySession.get(ship.id);
    this.bodyRefs.set(m.id, addModuleCollider(this.physics, shipRef, { entityId: m.id, gx, gy, ownerBit }));
    return m;
  }

  /**
   * Lowest unused formation slot for `ownerId`. Walks the owner's live units
   * and finds the first non-taken integer ≥ 0. Stable per-unit: when one
   * dies its slot frees up and the next spawn fills the gap, so survivors
   * keep their stations instead of reshuffling.
   */
  private allocSlot(ownerId: string): number {
    return takeLowestFreeSlot(ownerSlotIndexes(this.state, ownerId));
  }

  private isAsteroidPlacementClear(x: number, y: number, radius: number): boolean {
    // ASTEROID_MIN_SPACING is the minimum *gap* between rock surfaces
    // (and between any rock surface and a player). Adding the candidate's
    // radius + the existing rock's radius keeps giants from overlapping.
    for (const a of this.state.asteroids.values()) {
      if (lengthOf(a.x - x, a.y - y) < radius + a.radius + ASTEROID_MIN_SPACING) return false;
    }
    for (const p of this.state.players.values()) {
      const reach = radius + hullOf(this.simCtx, p.id).radius + ASTEROID_MIN_SPACING;
      if (lengthOf(p.x - x, p.y - y) < reach) return false;
    }
    return true;
  }
}

/**
 * Cap and trim a join-time name. Empty / non-string falls back to
 * "Player <colorCursor>" so every player has a readable identifier.
 */
function sanitizeName(raw: unknown, fallbackIndex: number): string {
  if (typeof raw !== "string") return `Player ${fallbackIndex + 1}`;
  const trimmed = raw.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : `Player ${fallbackIndex + 1}`;
}

function isValidInput(p: unknown): p is PlayerInput {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  return (
    Number.isFinite(o.seq) &&
    Number.isFinite(o.targetX) &&
    Number.isFinite(o.targetY) &&
    typeof o.charge === "boolean" &&
    typeof o.jump === "boolean" &&
    Number.isFinite(o.weight) &&
    (o.weight as number) >= LIGHTEST_WEIGHT
  );
}

/** What a module pays back. Canceling an unfinished one refunds it in full; a
 *  finished one is scrap, scaled by its HP. */
function refundFor(m: Module): number {
  const cost = moduleWorth(m);
  return m.completesAt > 0 ? cost : moduleRecycleRefund(cost, m.maxHp > 0 ? m.hp / m.maxHp : 0);
}

/** Weighted random pick from `ASTEROID_TIERS` using each tier's `weight`. */
function pickAsteroidTier(): AsteroidTier {
  const total = ASTEROID_TIERS.reduce((s, t) => s + t.weight, 0);
  let roll = Math.random() * total;
  for (const tier of ASTEROID_TIERS) {
    roll -= tier.weight;
    if (roll <= 0) return tier;
  }
  return ASTEROID_TIERS[ASTEROID_TIERS.length - 1]!;
}
