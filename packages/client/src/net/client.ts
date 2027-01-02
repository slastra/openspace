import { Client, getStateCallbacks } from "@colyseus/sdk";
import {
  ArenaState,
  Asteroid,
  BuildModuleMessage,
  CoreType,
  UpgradeCoreMessage,
  DesignateTargetMessage,
  OreFirstMessage,
  EmoteKind,
  AllyAnswerMessage,
  AllyInviteMessage,
  EmoteMessage,
  GameEvent,
  LeaderboardEntry,
  RecycleModuleMessage,
  ScrapDroneMessage,
  TurnGunMessage,
  UpgradeModuleMessage,
  Player,
  PlayerInput,
  SuggestMessage, TelemetryMessage,
  Projectile,
  type GiantsMessage,
  ROCK_MESSAGES,
  type RockBlocksMessage,
  type RockGoneMessage,
  type RockMessage,
  ROOM_NAME,
  SERVER_PORT,
  SpawnUnitMessage,
  Module,
  Unit,
  Wreckage,
} from "@openspace/shared";

/**
 * Plain snapshot of a player's state used by callbacks. Decouples game code
 * from the Colyseus Schema instance so we can swap transports later.
 */
export interface PlayerSnapshot {
  id: string;
  name: string;
  x: number;
  y: number;
  rotation: number;
  color: string;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  deathCount: number;
  lastProcessedInputSeq: number;
  coastedSteps: number;
  credits: number;
  /** The levels its cores give its drones, packed (`fleetLevel`). */
  fleet: number;
  /** The ore its miners take first, as an index into ORES; 0 for none. */
  oreFirst: number;
  /** The other ores aboard. */
  jade: number;
  cobalt: number;
  ruby: number;
  iron: number;
  hasCore: boolean;
  supplyCap: number;
  supplyUsed: number;
  chargeSeq: number;
  jumpReadySeq: number;
  jumpCount: number;
  kickVx: number;
  kickVy: number;
  crashCount: number;
  crashX: number;
  crashY: number;
  crashSpeed: number;
  /** Server time (ms) until which this ship ignores all incoming damage.
   *  Compare against `serverTime` to decide whether the spawn-invuln
   *  visual should render. Zero ⇒ not invulnerable. */
  invulnerableUntil: number;
  /** Player's click-designated focus target (combatant or asteroid id).
   *  Empty string ⇒ no focus. Drives the local crosshair render. */
  focusTargetId: string;
  foes: string;
  alliance: string;
  /** The Warden shielding this pirate, "" for none. */
  ward: string;
  /** Server's tick time when this state was sampled — use for jitter-free interpolation. */
  serverTime: number;
}

/** A suggestion that hears nothing for this long didn't arrive. */
const SUGGEST_WAIT_MS = 8000;

export interface WreckageSnapshot {
  id: string;
  x: number;
  y: number;
  color: string;
  ownerId: string;
  ownerName: string;
  credits: number;
  jade: number;
  cobalt: number;
  ruby: number;
  iron: number;
  core: boolean;
  halfSize: number;
  claimableAt: number;
  expiresAt: number;
}

export interface ModuleSnapshot {
  id: string;
  ownerId: string;
  kind: string;
  color: string;
  /** Cell on its ship's grid. */
  gx: number;
  gy: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  rotation: number;
  /** Monotonically increasing fire counter (uint16 with wrap). Client renders
   *  a beam visual on every increase. Replaces the old `cooldown` jump-edge
   *  detection so the schema no longer carries per-tick cooldown traffic. */
  fireCount: number;
  targetId: string;
  /** Server time construction finishes; 0 once complete. */
  completesAt: number;
  /** Sub cores: type and level (shared/cores.ts). */
  core: string;
  level: number;
  upgradesAt: number;
  /** Cannons: the side they fire from (shared/firing.ts). */
  facing: number;
}

export interface AsteroidSnapshot {
  id: string;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  resourceValue: number;
  lastHitBy: string;
  /** Came off the derelict. */
  salvage: boolean;
  serverTime: number;
}

export interface ProjectileSnapshot {
  id: string;
  ownerId: string;
  team: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  /** A gunner's flak: the radius it bursts in where it lands, 0 with none. */
  flak: number;
  expiresAt: number;
  serverTime: number;
}

export interface LeaderboardSnapshot {
  id: string;
  name: string;
  color: string;
  unitCount: number;
  deathCount: number;
  kills: number;
  isDead: boolean;
  alliance: string;
}

export interface UnitSnapshot {
  id: string;
  ownerId: string;
  /** Resolved client-side from `players.get(ownerId).color`, not on the wire. */
  color: string;
  kind: string;
  x: number;
  y: number;
  rotation: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  /** Per-fire counter — see ModuleSnapshot.fireCount. */
  fireCount: number;
  targetId: string;
  /** Minerals a miner has aboard. */
  cargo: number;
  /** The ore most of that is, as `oreIndex` numbers them. */
  cargoOre: number;
  /** Its level, from its ship's cores for its kind: 0 with none. */
  level: number;
  /** A repair drone with a twin beam: the second thing it is mending, or "". */
  aidId: string;
  docked: boolean;
  /** Its ship is dead: it belongs to a wreck until someone claims it. */
  orphaned: boolean;
  serverTime: number;
}

export interface NetClientHandlers {
  onLocalSpawn?: (snap: PlayerSnapshot) => void;
  onLocalUpdate?: (snap: PlayerSnapshot) => void;
  onRemoteAdd?: (snap: PlayerSnapshot) => void;
  onRemoteUpdate?: (snap: PlayerSnapshot) => void;
  onRemoteRemove?: (sessionId: string) => void;
  onUnitAdd?: (snap: UnitSnapshot) => void;
  onUnitUpdate?: (snap: UnitSnapshot) => void;
  onUnitRemove?: (id: string) => void;
  /** A rock came into sight, lost blocks, or is out of sight or used up. */
  onRock?: (rock: RockMessage) => void;
  onRockBlocks?: (change: RockBlocksMessage) => void;
  onRockGone?: (rock: RockGoneMessage) => void;
  onGiants?: (giants: GiantsMessage) => void;
  /** Chunks of the derelict. */
  onAsteroidAdd?: (snap: AsteroidSnapshot) => void;
  onAsteroidUpdate?: (snap: AsteroidSnapshot) => void;
  onAsteroidRemove?: (id: string) => void;
  onProjectileAdd?: (snap: ProjectileSnapshot) => void;
  onProjectileUpdate?: (snap: ProjectileSnapshot) => void;
  onProjectileRemove?: (id: string) => void;
  onModuleAdd?: (snap: ModuleSnapshot) => void;
  onModuleUpdate?: (snap: ModuleSnapshot) => void;
  onModuleRemove?: (id: string) => void;
  onWreckageAdd?: (snap: WreckageSnapshot) => void;
  onWreckageUpdate?: (snap: WreckageSnapshot) => void;
  onWreckageRemove?: (id: string) => void;
  onDisconnect?: (code: number) => void;
  onError?: (code: number, message: string) => void;
  /** Every patch, after its entity callbacks, with the snapshot's serverTime. */
  onSnapshot?: (serverTime: number) => void;
  /** Server-broadcast game event (kill, emote, bounty). Fired from
   *  the Colyseus message channel — NOT in-state, so AOI filtering
   *  doesn't apply. Callers feed these into the toast feed + (for
   *  emotes) the world-space bubble effect. */
  onEvent?: (event: GameEvent) => void;
}

export interface NetClient {
  readonly sessionId: string;
  readonly playerCount: number;
  readonly unitCount: number;
  readonly asteroidCount: number;
  /** How hard the pirates come (shared/threat.ts). */
  readonly threat: number;
  /** Snapshot of the server-broadcast leaderboard (~15 entries). The server
   *  maintains this map authoritatively from non-AOI-filtered counts so
   *  rank/death/unit-count display works even when AOI hides distant units. */
  getLeaderboard(): LeaderboardSnapshot[];
  send(input: PlayerInput): void;
  /** Something the player would like to see. Whether the server kept it. */
  suggest(text: string): Promise<boolean>;
  /** For the server's record of play. */
  telemetry(msg: TelemetryMessage): void;
  spawnUnit(kind?: string): void;
  /** Scrap one of your drones of this kind. */
  scrapDrone(kind: string): void;
  /** `core`: what a sub core is repaired into. `facing`: where a cannon points. */
  buildModule(kind: string, gx: number, gy: number, core?: CoreType, facing?: number): void;
  /** Point one of your cannons to another side. */
  turnGun(id: string, facing: number): void;
  /** Drop the broken core aboard onto one of your sub cores. */
  upgradeCore(id: string): void;
  /** Pay for the next level of an owned module. */
  upgradeModule(id: string): void;
  /** Reclaim an owned module. Server validates ownership and refunds
   *  credits scaled by the module's current HP fraction. */
  recycleModule(id: string): void;
  /** Use up the broken core aboard to heal the ship. */
  useCore(): void;
  /** Ask the server to respawn the local player. No-op server-side if alive. */
  respawn(): void;
  /** Set the player's click-designated focus target. Pass an empty string
   *  to clear. Server validates ownership/team and writes through to
   *  `Player.focusTargetId`, which unit AI overrides auto-acquire on. */
  designateTarget(targetId: string): void;
  /** Have the miners take one ore before any other: an index into ORES, 0
   *  for whatever is there. */
  oreFirst(ore: number): void;
  /** Send an emote — server validates the enum, rate-limits, then
   *  broadcasts an EmoteEvent that all clients render as a toast and
   *  (when the sender is in their AOI) a world-space bubble. */
  emote(kind: EmoteKind): void;
  /** Ask another pilot to ally, answer one who asked, or leave. */
  inviteAlly(id: string): void;
  answerAlly(id: string, accept: boolean): void;
  leaveAlliance(): void;
  setHandlers(handlers: NetClientHandlers): void;
  leave(): Promise<void>;
}

export interface ConnectOptions {
  endpoint?: string;
  /** Display name shown in the player list — captured at the join overlay. */
  name?: string;
}

export async function connectToArena(opts: ConnectOptions = {}): Promise<NetClient> {
  const endpoint = opts.endpoint ?? defaultEndpoint();
  const client = new Client(endpoint);
  const room = await client.joinOrCreate<ArenaState>(ROOM_NAME, { name: opts.name });
  // The 0.18 SDK auto-reconnects by default. The server has no
  // allowReconnection, and our own disconnect flow (build-info poll +
  // ReconnectOverlay) rejoins from scratch, so keep drops terminal; it also
  // stops queued stale inputs from replaying after a reconnect.
  room.reconnection.enabled = false;

  let handlers: NetClientHandlers = {};
  const $ = getStateCallbacks(room);

  $(room.state).players.onAdd((player: Player, sessionId: string) => {
    const isLocal = sessionId === room.sessionId;
    if (isLocal) {
      handlers.onLocalSpawn?.(toPlayerSnapshot(player, room.state.serverTime));
      $(player).onChange(() =>
        handlers.onLocalUpdate?.(toPlayerSnapshot(player, room.state.serverTime)),
      );
    } else {
      handlers.onRemoteAdd?.(toPlayerSnapshot(player, room.state.serverTime));
      $(player).onChange(() =>
        handlers.onRemoteUpdate?.(toPlayerSnapshot(player, room.state.serverTime)),
      );
    }
  });

  $(room.state).players.onRemove((_player: Player, sessionId: string) => {
    if (sessionId !== room.sessionId) {
      handlers.onRemoteRemove?.(sessionId);
    }
  });

  $(room.state).units.onAdd((unit: Unit, id: string) => {
    handlers.onUnitAdd?.(toUnitSnapshot(unit, id, room.state, room.state.serverTime));
    $(unit).onChange(() =>
      handlers.onUnitUpdate?.(
        toUnitSnapshot(unit, id, room.state, room.state.serverTime),
      ),
    );
  });
  $(room.state).units.onRemove((_unit: Unit, id: string) => {
    handlers.onUnitRemove?.(id);
  });

  $(room.state).asteroids.onAdd((asteroid: Asteroid, id: string) => {
    handlers.onAsteroidAdd?.(toAsteroidSnapshot(asteroid, id, room.state.serverTime));
    $(asteroid).onChange(() =>
      handlers.onAsteroidUpdate?.(toAsteroidSnapshot(asteroid, id, room.state.serverTime)),
    );
  });
  $(room.state).asteroids.onRemove((_asteroid: Asteroid, id: string) => {
    handlers.onAsteroidRemove?.(id);
  });

  $(room.state).projectiles.onAdd((projectile: Projectile, id: string) => {
    handlers.onProjectileAdd?.(toProjectileSnapshot(projectile, id, room.state.serverTime));
    $(projectile).onChange(() =>
      handlers.onProjectileUpdate?.(toProjectileSnapshot(projectile, id, room.state.serverTime)),
    );
  });
  $(room.state).projectiles.onRemove((_p: Projectile, id: string) => {
    handlers.onProjectileRemove?.(id);
  });

  $(room.state).modules.onAdd((module: Module, id: string) => {
    handlers.onModuleAdd?.(toModuleSnapshot(module, id));
    $(module).onChange(() =>
      handlers.onModuleUpdate?.(toModuleSnapshot(module, id)),
    );
  });
  $(room.state).modules.onRemove((_s: Module, id: string) => {
    handlers.onModuleRemove?.(id);
  });

  $(room.state).wreckages.onAdd((w: Wreckage, id: string) => {
    handlers.onWreckageAdd?.(toWreckageSnapshot(w, id));
    $(w).onChange(() => handlers.onWreckageUpdate?.(toWreckageSnapshot(w, id)));
  });
  $(room.state).wreckages.onRemove((_w: Wreckage, id: string) => {
    handlers.onWreckageRemove?.(id);
  });

  room.onStateChange((state) => handlers.onSnapshot?.(state.serverTime));
  room.onLeave((code) => handlers.onDisconnect?.(code));
  room.onError((code, message) => handlers.onError?.(code, message ?? ""));
  room.onMessage("event", (event: GameEvent) => handlers.onEvent?.(event));
  // Rocks come as messages, each only once, so what arrives before there is
  // anyone to hand it to is kept.
  let early: (() => void)[] | null = [];
  const deliver = (hand: () => void) => void (early ? early.push(hand) : hand());
  room.onMessage(ROCK_MESSAGES.rock, (m: RockMessage) => deliver(() => handlers.onRock?.(m)));
  room.onMessage(ROCK_MESSAGES.blocks, (m: RockBlocksMessage) => deliver(() => handlers.onRockBlocks?.(m)));
  room.onMessage(ROCK_MESSAGES.gone, (m: RockGoneMessage) => deliver(() => handlers.onRockGone?.(m)));
  room.onMessage(ROCK_MESSAGES.giants, (m: GiantsMessage) => deliver(() => handlers.onGiants?.(m)));
  let answerSuggestion: ((ok: boolean) => void) | null = null;
  room.onMessage("suggested", ({ ok }: { ok: boolean }) => answerSuggestion?.(ok));

  return {
    get sessionId() {
      return room.sessionId;
    },
    get playerCount() {
      return room.state?.players?.size ?? 0;
    },
    get unitCount() {
      return room.state?.units?.size ?? 0;
    },
    get asteroidCount() {
      return room.state?.asteroids?.size ?? 0;
    },
    get threat() {
      return room.state?.threat ?? 1;
    },
    getLeaderboard() {
      const out: LeaderboardSnapshot[] = [];
      const board = room.state?.leaderboard;
      if (!board) return out;
      for (const [, entry] of board as unknown as Iterable<[string, LeaderboardEntry]>) {
        out.push({
          id: entry.id,
          name: entry.name,
          color: entry.color,
          unitCount: entry.unitCount,
          deathCount: entry.deathCount,
          kills: entry.kills,
          isDead: entry.isDead,
          alliance: entry.alliance,
        });
      }
      return out;
    },
    send(input) {
      room.send("input", input satisfies PlayerInput);
    },
    spawnUnit(kind = "rammer") {
      const msg: SpawnUnitMessage = { kind };
      room.send("spawn-unit", msg);
    },
    scrapDrone(kind) {
      const msg: ScrapDroneMessage = { kind };
      room.send("scrap-drone", msg);
    },
    buildModule(kind, gx, gy, core, facing) {
      const msg: BuildModuleMessage = { kind, gx, gy, core, facing };
      room.send("build-module", msg);
    },
    turnGun(id, facing) {
      const msg: TurnGunMessage = { id, facing };
      room.send("turn-gun", msg);
    },
    upgradeCore(id) {
      const msg: UpgradeCoreMessage = { id };
      room.send("upgrade-core", msg);
    },
    upgradeModule(id) {
      const msg: UpgradeModuleMessage = { id };
      room.send("upgrade-module", msg);
    },
    recycleModule(id) {
      const msg: RecycleModuleMessage = { id };
      room.send("recycle-module", msg);
    },
    useCore() {
      room.send("use-core");
    },
    respawn() {
      room.send("respawn");
    },
    designateTarget(targetId) {
      const msg: DesignateTargetMessage = { targetId };
      room.send("designate-target", msg);
    },
    oreFirst(ore) {
      const msg: OreFirstMessage = { ore };
      room.send("ore-first", msg);
    },
    emote(kind) {
      const msg: EmoteMessage = { emote: kind };
      room.send("emote", msg);
    },
    inviteAlly(id) {
      const msg: AllyInviteMessage = { id };
      room.send("ally-invite", msg);
    },
    answerAlly(id, accept) {
      const msg: AllyAnswerMessage = { id, accept };
      room.send("ally-answer", msg);
    },
    leaveAlliance() {
      room.send("ally-leave");
    },
    suggest(text) {
      return new Promise((resolve) => {
        // One at a time, so a late answer can't be taken for the next one's.
        answerSuggestion?.(false);
        const late = setTimeout(() => answer(false), SUGGEST_WAIT_MS);
        const answer = (ok: boolean) => {
          clearTimeout(late);
          if (answerSuggestion === answer) answerSuggestion = null;
          resolve(ok);
        };
        answerSuggestion = answer;
        room.send("suggest", { text } satisfies SuggestMessage);
      });
    },
    telemetry(msg) {
      room.send("telemetry", msg satisfies TelemetryMessage);
    },
    setHandlers(next) {
      handlers = next;
      const waiting = early ?? [];
      early = null;
      for (const hand of waiting) hand();
    },
    async leave() {
      await room.leave();
    },
  };
}

function toPlayerSnapshot(p: Player, serverTime: number): PlayerSnapshot {
  return {
    id: p.id,
    name: p.name,
    x: p.x,
    y: p.y,
    rotation: p.rotation,
    color: p.color,
    hp: p.hp,
    maxHp: p.maxHp,
    shield: p.shield,
    maxShield: p.maxShield,
    deathCount: p.deathCount,
    lastProcessedInputSeq: p.lastProcessedInputSeq,
    coastedSteps: p.coastedSteps,
    credits: p.credits,
    fleet: p.fleet,
    oreFirst: p.oreFirst,
    jade: p.jade,
    cobalt: p.cobalt,
    ruby: p.ruby,
    iron: p.iron,
    hasCore: p.hasCore,
    supplyCap: p.supplyCap,
    supplyUsed: p.supplyUsed,
    chargeSeq: p.chargeSeq,
    jumpReadySeq: p.jumpReadySeq,
    jumpCount: p.jumpCount,
    kickVx: p.kickVx,
    kickVy: p.kickVy,
    crashCount: p.crashCount,
    crashX: p.crashX,
    crashY: p.crashY,
    crashSpeed: p.crashSpeed,
    invulnerableUntil: p.invulnerableUntil,
    focusTargetId: p.focusTargetId,
    foes: p.foes,
    alliance: p.alliance,
    ward: p.ward,
    serverTime,
  };
}

function toWreckageSnapshot(w: Wreckage, id: string): WreckageSnapshot {
  return {
    id: id || w.id,
    x: w.x,
    y: w.y,
    color: w.color,
    ownerId: w.ownerId,
    ownerName: w.ownerName,
    credits: w.credits,
    jade: w.jade,
    cobalt: w.cobalt,
    ruby: w.ruby,
    iron: w.iron,
    core: w.core,
    halfSize: w.halfSize,
    claimableAt: w.claimableAt,
    expiresAt: w.expiresAt,
  };
}

function toModuleSnapshot(s: Module, id: string): ModuleSnapshot {
  return {
    id: id || s.id,
    ownerId: s.ownerId,
    kind: s.kind,
    color: s.color,
    gx: s.gx,
    gy: s.gy,
    hp: s.hp,
    maxHp: s.maxHp,
    shield: s.shield,
    maxShield: s.maxShield,
    rotation: s.rotation,
    fireCount: s.fireCount,
    targetId: s.targetId,
    completesAt: s.completesAt,
    core: s.core,
    level: s.level,
    upgradesAt: s.upgradesAt,
    facing: s.facing,
  };
}

function toAsteroidSnapshot(
  a: Asteroid,
  id: string,
  serverTime: number,
): AsteroidSnapshot {
  return {
    id: id || a.id,
    x: a.x,
    y: a.y,
    radius: a.radius,
    hp: a.hp,
    maxHp: a.maxHp,
    resourceValue: a.resourceValue,
    lastHitBy: a.lastHitBy,
    salvage: a.salvage,
    serverTime,
  };
}

function toProjectileSnapshot(
  p: Projectile,
  id: string,
  serverTime: number,
): ProjectileSnapshot {
  return {
    id: id || p.id,
    ownerId: p.ownerId,
    team: p.team,
    color: p.color,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    damage: p.damage,
    flak: p.flak,
    expiresAt: p.expiresAt,
    serverTime,
  };
}

function toUnitSnapshot(
  u: Unit,
  id: string,
  state: ArenaState,
  serverTime: number,
): UnitSnapshot {
  // Resolve color from the owner Player rather than carrying it on every
  // unit snapshot (~7B/unit/snapshot saved). A drone can be in view while its
  // ship isn't, so fall back to the leaderboard, which lists everyone. White
  // is for orphans whose owner has left the room.
  const owner = state.players.get(u.ownerId) ?? state.leaderboard.get(u.ownerId);
  return {
    id: id || u.id,
    ownerId: u.ownerId,
    color: owner?.color ?? "#ffffff",
    kind: u.kind,
    x: u.x,
    y: u.y,
    rotation: u.rotation,
    hp: u.hp,
    maxHp: u.maxHp,
    shield: u.shield,
    maxShield: u.maxShield,
    fireCount: u.fireCount,
    targetId: u.targetId,
    cargo: u.cargo,
    cargoOre: u.cargoOre,
    level: u.level,
    aidId: u.aidId,
    docked: u.docked,
    orphaned: u.wreckageId !== "",
    serverTime,
  };
}

function defaultEndpoint(): string {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  return import.meta.env.DEV
    ? `${protocol}://${location.hostname}:${SERVER_PORT}`
    : `${protocol}://${location.host}`;
}
