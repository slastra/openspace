import { Client, Room } from "colyseus";
import { StateView } from "@colyseus/schema";
import {
  AOI_HYSTERESIS_U,
  AOI_RADIUS_U,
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
  LeaderboardEntry,
  MAX_PLAYERS_PER_ROOM,
  MAX_UNITS_PER_PLAYER,
  MODULE_RADIUS,
  asteroidRadius,
  cellProblem,
  cellToWorld,
  disconnectedModules,
  hullReaches,
  isModule,
  RecycleModuleMessage,
  isInert,
  lookupCombatant,
  moduleRecycleRefund,
  MODULE_BUILD_START_HP_FRAC,
  teamOf,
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
} from "../physics.js";
import { RECALL_HOLD_MS, dockUnit } from "../carrier.js";
import {
  SimContext,
  forgetUnit,
  hullOf,
  openSpawnPoint,
  ownerSlotIndexes,
  positionModule,
  removeModule,
  simulateTick,
  takeLowestFreeSlot,
} from "../simulation.js";
import { createTickGrids } from "../spatial.js";

/** Dev-only: rich joins for testing big swarms. Set by `pnpm dev`. */
const DEV_SANDBOX = process.env.DEV_SANDBOX === "1";
/** Most ticks one loop wake-up will run to catch up after a stall. */
const MAX_CATCHUP_TICKS = 5;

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
  /** Mutable per-tick side tables threaded into `simulateTick`. */
  private simCtx: SimContext = {
    creditAccrual: new Map(),
    lastAttackerByVictim: new Map(),
    allocProjectileId: () => `r${++this.projectileCounter}`,
    allocWreckageId: () => `w${++this.wreckageCounter}`,
    pendingRespawnSet: new Set(),
    deathsHandled: new Set(),
    killsByPlayer: new Map(),
    formations: new Map(),
    inputCursors: new Map(),
    grids: createTickGrids(),
    tickIndex: 0,
    unitCooldownById: new Map(),
    moduleCooldownById: new Map(),
    ownerBitOf: (sessionId: string) => this.ownerBitBySession.get(sessionId),
    hulls: new Map(),
    carriers: new Map(),
    pendingEvents: [],
  };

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
      player.supplyUsed += meta.supplyCost;
      this.spawnUnit(client.sessionId, kind, player.x, player.y);
    });

    this.onMessage<BuildModuleMessage>("build-module", (client, payload) => {
      if (!payload || !isKnownModuleKind(payload.kind)) return;
      const { kind, gx, gy } = payload;
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp <= 0) return;
      const meta = MODULE_KIND_META[kind]!;
      if (player.credits < meta.cost) return;
      const modules = this.modulesOf(client.sessionId);
      if (cellProblem(modules, gx, gy) !== null) return;
      if (
        meta.maxPerPlayer !== undefined &&
        modules.filter((m) => m.kind === kind).length >= meta.maxPerPlayer
      ) {
        return;
      }
      const at = cellToWorld(player, gx, gy);
      if (this.isCellBlocked(client.sessionId, at.x, at.y)) return;
      player.credits -= meta.cost;
      // Supply is added when construction finishes (advanceConstruction).
      this.spawnModule(player, kind, gx, gy);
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
      if (disconnectedModules(rest).length > 0) return;
      // Canceling an unfinished module refunds it in full; a finished
      // one is recycled for scrap scaled by its HP.
      const unfinished = module.completesAt > 0;
      const refund = unfinished
        ? meta.cost
        : moduleRecycleRefund(meta.cost, module.maxHp > 0 ? module.hp / module.maxHp : 0);
      player.credits += refund;
      removeModule(this.state, module, this.bodyRefs, this.physics, this.simCtx);
    });

    this.onMessage("respawn", (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.hp > 0) return;
      this.simCtx.pendingRespawnSet.add(client.sessionId);
    });

    this.onMessage("recall", (client) => {
      // Everyone back inside, and nobody out again for a moment.
      const player = this.state.players.get(client.sessionId);
      if (player) player.recallUntil = this.state.serverTime + RECALL_HOLD_MS;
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
        // Reject self-team (no friendly-fire focus) and neutral (orphan
        // wreckage units). Repair drones still pick damaged friendlies
        // automatically; this slot is for offense.
        if (teamOf(combatant) === client.sessionId) return;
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
    const { x: spawnX, y: spawnY } = openSpawnPoint(this.state);

    const player = new Player();
    player.id = client.sessionId;
    player.name = sanitizeName(options?.name, this.colorCursor);
    player.x = spawnX;
    player.y = spawnY;
    player.rotation = 0;
    player.color = PLAYER_COLORS[this.colorCursor % PLAYER_COLORS.length] ?? "#ffffff";
    player.hp = PLAYER_MAX_HP;
    player.maxHp = PLAYER_MAX_HP;
    player.credits = STARTING_CREDITS;
    // Fresh ship is invulnerable for SPAWN_INVULN_MS so the new player
    // has time to build a few modules + miners without being insta-
    // killed at spawn. Same window applies on respawn (cullAndRespawn).
    player.invulnerableUntil = this.state.serverTime + SPAWN_INVULN_MS;
    player.supplyCap = STARTING_SUPPLY_CAP;
    player.supplyUsed = 0;
    if (DEV_SANDBOX) {
      player.credits = DEV_SANDBOX_CREDITS;
      player.supplyCap = DEV_SANDBOX_SUPPLY_CAP;
    }
    this.colorCursor++;

    this.state.players.set(client.sessionId, player);
    this.inputQueues.set(client.sessionId, []);
    // Allocate this player's owner-bit for collision groups — must happen
    // BEFORE the player ship body is created so the ship's collision
    // group is set correctly on its first tick.
    const ownerBit = this.freeOwnerBits.pop();
    if (ownerBit !== undefined) {
      this.ownerBitBySession.set(client.sessionId, ownerBit);
    }
    // Per-client view: every entity map in ArenaState is view-filtered, so
    // without a view the client receives nothing. recomputeViews() in the
    // tick loop populates it with everything inside AOI of this player's
    // ship plus their own owned entities.
    client.view = new StateView();
    this.visibleByClient.set(client.sessionId, new Set());

    const ref = addCombatantBody(this.physics, {
      entityId: client.sessionId,
      x: spawnX,
      y: spawnY,
      radius: PLAYER_CONTACT_RADIUS,
      isShip: true,
      ownerBit,
    });
    this.bodyRefs.set(client.sessionId, ref);

    console.log(`[ArenaRoom] join ${client.sessionId} name=${player.name} color=${player.color}`);
  }

  override onLeave(client: Client) {
    for (const m of this.modulesOf(client.sessionId)) {
      removeModule(this.state, m, this.bodyRefs, this.physics, this.simCtx);
    }
    const playerRef = this.bodyRefs.get(client.sessionId);
    if (playerRef) {
      removeBody(this.physics, playerRef);
      this.bodyRefs.delete(client.sessionId);
    }
    this.state.players.delete(client.sessionId);
    this.state.leaderboard.delete(client.sessionId);
    this.inputQueues.delete(client.sessionId);
    this.simCtx.inputCursors.delete(client.sessionId);
    this.lastUnitSpawnAt.delete(client.sessionId);
    this.lastEmoteAt.delete(client.sessionId);
    this.visibleByClient.delete(client.sessionId);
    // Recycle the leaver's owner-bit so a future join can take it. The
    // leaver's ship and units are torn down here too, so no live body
    // still references this bit by the time we hand it out again.
    const leaverBit = this.ownerBitBySession.get(client.sessionId);
    if (leaverBit !== undefined) {
      this.ownerBitBySession.delete(client.sessionId);
      this.freeOwnerBits.push(leaverBit);
    }
    this.simCtx.creditAccrual.delete(client.sessionId);
    this.simCtx.lastAttackerByVictim.delete(client.sessionId);
    this.simCtx.pendingRespawnSet.delete(client.sessionId);
    this.simCtx.deathsHandled.delete(client.sessionId);
    this.simCtx.killsByPlayer.delete(client.sessionId);
    // Also drop any entries where the leaver was the attacker — stale references.
    for (const [victimId, attackerId] of this.simCtx.lastAttackerByVictim) {
      if (attackerId === client.sessionId) this.simCtx.lastAttackerByVictim.delete(victimId);
    }

    // Remove every unit owned by the leaving player + their physics bodies.
    const owned: string[] = [];
    for (const [id, unit] of this.state.units) {
      if (unit.ownerId === client.sessionId) owned.push(id);
    }
    for (const id of owned) {
      const ref = this.bodyRefs.get(id);
      if (ref) removeBody(this.physics, ref);
      this.bodyRefs.delete(id);
      this.state.units.delete(id);
      forgetUnit(this.simCtx, id);
    }

    console.log(`[ArenaRoom] leave ${client.sessionId}`);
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
        this.update(this.simTick);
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

  private tickDueAt(): number {
    return this.simEpochMs + this.loopSlipMs + (this.simTick + 1) * TICK_MS;
  }

  override onDispose() {
    this.disposed = true;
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
    const result = simulateTick(
      this.state,
      this.inputQueues,
      this.bodyRefs,
      this.physics,
      this.simCtx,
    );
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
    this.recomputeViews();
    // One snapshot per tick (patchRate is null, see onCreate), sent before
    // this tick's events so clients see the state an event refers to.
    this.broadcastPatch();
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
    }
  }

  /**
   * Per-client AOI: walk every connected client, compute which entities lie
   * within `AOI_RADIUS_U` of their ship (with a small hysteresis band so
   * boundary-skating entities don't flicker), and update the client's
   * StateView accordingly. Entities outside the view aren't encoded into
   * that client's snapshot patches.
   *
   * A module is visible exactly when its ship is, since clients place it by
   * the ship's pose.
   *
   * Always-visible: the client's own ship, owned units, and owned modules
   * (so the camera entourage doesn't pop in/out as the ship moves).
   */
  private recomputeViews() {
    const grids = this.simCtx.grids;
    const radius = AOI_RADIUS_U;
    const radiusSq = radius * radius;
    const outerSq = (radius + AOI_HYSTERESIS_U) * (radius + AOI_HYSTERESIS_U);

    // Index owned entities once, so each client walks only its own rather
    // than every unit and module in the room.
    const unitsByOwner = groupByOwner(this.state.units.values());
    const modulesByOwner = groupByOwner(this.state.modules.values());

    for (const client of this.clients) {
      const view = client.view;
      if (!view) continue;
      const sessionId = client.sessionId;
      const player = this.state.players.get(sessionId);
      if (!player) continue;

      const prev = this.visibleByClient.get(sessionId) ?? new Set<string>();
      const next = new Set<string>();

      // Own player + own units + own modules are always visible.
      view.add(player);
      next.add(sessionId);
      for (const u of unitsByOwner.get(sessionId) ?? []) {
        if (!prev.has(u.id)) view.add(u);
        next.add(u.id);
      }
      // Other entities — gated on AOI radius. Hysteresis: an entity that
      // was visible last tick stays visible until it crosses the outer
      // band. We query at outer radius and re-check below.
      grids.combatants.forEachInRadius(player.x, player.y, radius + AOI_HYSTERESIS_U, (c) => {
        // Entities killed after the grid rebuild are already culled from
        // state; don't add them to a view.
        if (c.hp <= 0 || next.has(c.id) || isModule(c)) return;
        const dx = c.x - player.x;
        const dy = c.y - player.y;
        const d2 = dx * dx + dy * dy;
        const wasVisible = prev.has(c.id);
        const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
        if (!visible) return;
        if (!wasVisible) view.add(c);
        next.add(c.id);
      });

      // A ship that dies in view stays there as a wreck in progress: clients
      // need it to show the hull coming apart. One that respawned this tick
      // isn't in the grid yet either.
      for (const [id, p] of this.state.players) {
        if (next.has(id) || !prev.has(id)) continue;
        if ((p.x - player.x) ** 2 + (p.y - player.y) ** 2 <= outerSq) next.add(id);
      }

      // Modules, with whichever ships made it into view.
      for (const [ownerId, modules] of modulesByOwner) {
        if (!next.has(ownerId)) continue;
        for (const m of modules) {
          if (!prev.has(m.id)) view.add(m);
          next.add(m.id);
        }
      }
      // Docked drones too: if they left the view as they docked, clients
      // couldn't tell that from being shot down.
      for (const [ownerId, units] of unitsByOwner) {
        if (!next.has(ownerId)) continue;
        for (const u of units) {
          if (!u.docked || next.has(u.id)) continue;
          if (!prev.has(u.id)) view.add(u);
          next.add(u.id);
        }
      }

      // Asteroids: same AOI gate, simpler (no team filter).
      grids.asteroids.forEachInRadius(player.x, player.y, radius + AOI_HYSTERESIS_U, (a) => {
        if (next.has(a.id)) return;
        const dx = a.x - player.x;
        const dy = a.y - player.y;
        const d2 = dx * dx + dy * dy;
        const wasVisible = prev.has(a.id);
        const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
        if (!visible) return;
        if (!wasVisible) view.add(a);
        next.add(a.id);
      });

      // Projectiles + wreckages aren't in the spatial grid (transient /
      // sparse). Linear walk — projectile cap is small (~600) so this stays
      // cheap; a dedicated grid is overkill at this scale.
      for (const [id, p] of this.state.projectiles) {
        if (next.has(id)) continue;
        const dx = p.x - player.x;
        const dy = p.y - player.y;
        const d2 = dx * dx + dy * dy;
        const wasVisible = prev.has(id);
        const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
        if (!visible) continue;
        if (!wasVisible) view.add(p);
        next.add(id);
      }
      for (const [id, w] of this.state.wreckages) {
        if (next.has(id)) continue;
        const dx = w.x - player.x;
        const dy = w.y - player.y;
        const d2 = dx * dx + dy * dy;
        const wasVisible = prev.has(id);
        // Your own stays in view at any distance, so you can find it again.
        const visible = w.ownerId === sessionId || d2 <= (wasVisible ? outerSq : radiusSq);
        if (!visible) continue;
        if (!wasVisible) view.add(w);
        next.add(id);
      }

      // Anything that was visible last tick but isn't this tick — remove
      // from the view. The `next` set is authoritative for this tick.
      for (const id of prev) {
        if (next.has(id)) continue;
        const ent =
          this.state.players.get(id) ??
          this.state.units.get(id) ??
          this.state.modules.get(id) ??
          this.state.asteroids.get(id) ??
          this.state.projectiles.get(id) ??
          this.state.wreckages.get(id);
        if (ent) view.remove(ent);
      }
      this.visibleByClient.set(sessionId, next);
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
    if (!placed) return;

    const asteroid = new Asteroid();
    asteroid.id = `a${++this.asteroidCounter}`;
    asteroid.x = Math.round(x);
    asteroid.y = Math.round(y);
    asteroid.radius = tier.radius;
    asteroid.hp = tier.hp;
    asteroid.maxHp = tier.hp;
    asteroid.resourceValue = Math.round(tier.hp * CREDITS_PER_ASTEROID_HP);
    asteroid.lastHitBy = "";
    this.state.asteroids.set(asteroid.id, asteroid);

    const ref = addAsteroidBody(this.physics, {
      entityId: asteroid.id,
      x,
      y,
      radius: tier.radius,
    });
    this.bodyRefs.set(asteroid.id, ref);
  }

  private modulesOf(ownerId: string): Module[] {
    return [...this.state.modules.values()].filter((m) => m.ownerId === ownerId);
  }

  /** Whether a rock or someone else's ship is in the way of a new module. */
  private isCellBlocked(ownerId: string, x: number, y: number): boolean {
    for (const a of this.state.asteroids.values()) {
      const r = asteroidRadius(a.radius, a.hp, a.maxHp) + MODULE_RADIUS;
      if (Math.hypot(a.x - x, a.y - y) < r) return true;
    }
    for (const p of this.state.players.values()) {
      if (p.id === ownerId || p.hp <= 0) continue;
      if (hullReaches(p, hullOf(this.simCtx, p.id).modules, x, y, MODULE_RADIUS)) return true;
    }
    return false;
  }

  private spawnModule(ship: Player, kind: string, gx: number, gy: number) {
    const meta = MODULE_KIND_META[kind];
    const shipRef = this.bodyRefs.get(ship.id);
    if (!meta || !shipRef) return;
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
      if (Math.hypot(a.x - x, a.y - y) < radius + a.radius + ASTEROID_MIN_SPACING) return false;
    }
    for (const p of this.state.players.values()) {
      const reach = radius + hullOf(this.simCtx, p.id).radius + ASTEROID_MIN_SPACING;
      if (Math.hypot(p.x - x, p.y - y) < reach) return false;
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

function groupByOwner<T extends { ownerId: string }>(items: Iterable<T>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    let list = out.get(item.ownerId);
    if (!list) {
      list = [];
      out.set(item.ownerId, list);
    }
    list.push(item);
  }
  return out;
}

function isValidInput(p: unknown): p is PlayerInput {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  return (
    Number.isFinite(o.seq) &&
    Number.isFinite(o.targetX) &&
    Number.isFinite(o.targetY) &&
    typeof o.dash === "boolean" &&
    Number.isFinite(o.weight) &&
    (o.weight as number) >= 0
  );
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
