import { type SchemaType, schema, t } from "@colyseus/schema";

// Each synced type is a `schema({...})` value plus a same-named type alias
// (`SchemaType<typeof X>`), so `new Player()` and `MapSchema<Player>` both
// work. Every field carries an explicit `.default()`, which `schema()`
// applies at construction.
//
// Positions of moving things are float32: sub-unit precision matters for
// smooth snapshot interpolation. int16 (whole world units) was cheaper but
// quantized slow drift to ±0.5u per snapshot, which read as 30 Hz jitter on
// ships and units holding formation. What stands still has float32 positions
// too: the arena is wider than any 16-bit integer reaches. Velocities aren't sent: the client
// derives each sample's tangent from consecutive positions (see
// client/interpolation.ts), which is exactly what the server used to send.

/** Facing angle on the wire: 16 bits around the circle (~0.0001 rad), 2 bytes
 *  instead of a float64. Reads back wrapped to [-π, π). */
const angle = () => t.quantized({ min: -Math.PI, max: Math.PI, mode: "wrap" }).default(0);

export const Player = schema(
  {
    id: t.string().default(""),
    /** Display name — captured at join, sanitized server-side, defaults to "Player <N>". */
    name: t.string().default(""),
    /** Always "player" — explicit discriminator that distinguishes Player from Unit. */
    kind: t.string().default("player"),
    x: t.float32().default(0),
    y: t.float32().default(0),
    rotation: angle(),
    color: t.string().default("#ffffff"),
    hp: t.uint16().default(0),
    maxHp: t.uint16().default(0),
    /** Defensive layer in front of HP. Damage drains shield first. */
    shield: t.uint16().default(0),
    maxShield: t.uint16().default(0),
    /** Increments on every respawn — clients watch this to fire death+spawn FX. */
    deathCount: t.uint32().default(0),
    lastProcessedInputSeq: t.uint32().default(0),
    /** Steps the server flew ahead of that input while the next was late. It
     *  skips as many later inputs to make up, so the owner's client must not
     *  replay those. */
    coastedSteps: t.uint8().default(0),
    /** Resource counter — accrued by mining asteroids with owned miner units. */
    credits: t.uint32().default(0),
    /** The other ores aboard (ores.ts): what upgrades take besides. */
    jade: t.uint16().default(0),
    cobalt: t.uint16().default(0),
    ruby: t.uint16().default(0),
    iron: t.uint16().default(0),
    /** The levels its sub cores give its drones (fleet.ts), four bits to a
     *  type of core. */
    fleet: t.uint16().default(0),
    /** A broken core is aboard: to be repaired into a sub core, dropped onto
     *  one to upgrade it, or used up to heal the ship. One at a time. */
    hasCore: t.boolean().default(false),
    /** Max supply this player can field. Increases with built supply modules. */
    supplyCap: t.uint16().default(0),
    /** Supply currently consumed by living owned units. Decrements on unit death. */
    supplyUsed: t.uint16().default(0),
    /** The input that began charging a jump, 0 while not charging. Its drones
     *  are called home meanwhile. See jump.ts. */
    chargeSeq: t.uint32().default(0),
    /** The first input that can charge the next jump. */
    jumpReadySeq: t.uint32().default(0),
    /** Goes up with every jump, so clients can tell one from fast flight. */
    jumpCount: t.uint16().default(0),
    /** Speed a crash gave it, on top of its flight (crash.ts). */
    kickVx: t.float32().default(0),
    kickVy: t.float32().default(0),
    /** Goes up with every crash into another ship; where it was, and how
     *  fast they met. */
    crashCount: t.uint16().default(0),
    crashX: t.float32().default(0),
    crashY: t.float32().default(0),
    crashSpeed: t.uint16().default(0),
    /** Server time (ms) until which incoming damage to this ship is fully
     *  ignored. Set on join + respawn to give a fresh / just-respawned
     *  player a window to build / get oriented without being insta-
     *  killed. Zero ⇒ not invulnerable. */
    invulnerableUntil: t.number().default(0),
    /** Optional focus-target id (combatant or asteroid) the player has
     *  click-designated. Owned attack units pursue this target across the
     *  map; owned miners pursue it if it's an asteroid. Empty string ⇒
     *  no focus, units fall back to auto-acquire. Cleared on death and
     *  per-tick when the referenced entity no longer exists. */
    focusTargetId: t.string().default(""),
    /** The ore this pilot's miners take before any other, as an index into
     *  ORES; 0 for whatever is there. Set by ordering them at a block of it,
     *  or by name (`ore-first`). It outlasts the order and a death. */
    oreFirst: t.uint8().default(0),
    /** A pirate's: the ids of the pilots who provoked it, space-separated.
     *  It leaves everybody else alone (server/grudges.ts). */
    foes: t.string().default(""),
    /** Whom this pilot flies with: everyone with the same one ("" for nobody). */
    alliance: t.string().default(""),
    /** A pirate's: the Warden shielding it from afar, "" for none. */
    ward: t.string().default(""),
    /** Server-only: the ids of former allies a truce still holds with,
     *  space-separated. */
    truces: t.string().noSync().default(""),
    /** Server-only: minerals put into this ship since it last spawned. */
    invested: t.number().noSync().default(0),
    /** Live owned-unit count (excludes wreckage orphans). Maintained by
     *  the server alongside `supplyUsed`; server-only, for the unit cap. */
    ownedUnitCount: t.number().noSync().default(0),
    /** Server-only: how it really moved last tick, in units/s. Unlike the
     *  commanded velocity this is zero for a ship held up by a rock. */
    movedVx: t.number().noSync().default(0),
    movedVy: t.number().noSync().default(0),
    /** Server-only: how its hull lay at the end of last tick. */
    lastRotation: t.number().noSync().default(0),
    /** Server-only: minerals repairs leave alone (server/src/repairs.ts). */
    repairReserve: t.number().noSync().default(0),
  },
  "Player",
);
export type Player = SchemaType<typeof Player>;

/**
 * AI-controlled minion. Behavior, stats, and visuals are dispatched on
 * `kind` (see UNIT_KIND_META, kindBehaviors, UNIT_BODIES). `shield` is a
 * universal defensive layer applied before HP for any kind a shielder can
 * target. Color isn't sent: clients derive it from the owner's color.
 */
export const Unit = schema(
  {
    id: t.string().default(""),
    ownerId: t.string().default(""),
    /** Discriminator — see UNIT_KIND_META in shared/kinds.ts. */
    kind: t.string().default(""),
    x: t.float32().default(0),
    y: t.float32().default(0),
    /** Facing angle in radians; derived from target (if any) or velocity. */
    rotation: angle(),
    hp: t.uint16().default(0),
    maxHp: t.uint16().default(0),
    shield: t.uint16().default(0),
    maxShield: t.uint16().default(0),
    /** Per-tick float cooldown lives in SimContext (not on the wire) to keep
     *  the schema clean of every-tick decrement traffic. Server fires increment
     *  `fireCount` (rolling uint16) so clients detect a fire as "value went up". */
    fireCount: t.uint16().default(0),
    /** Empty when in formation; entity id (unit or player) when chasing/targeting. */
    targetId: t.string().default(""),
    /** Server-only (noSync). Per-owner ordinal: a spawn or claim takes the
     *  owner's lowest free value, and survivors are never renumbered when a
     *  peer dies. Picks which units are grounded when over the supply cap, staggers
     *  target re-acquisition, and breaks ties in formation slot assignment. */
    slotIndex: t.number().noSync().default(0),
    /** Set when this unit is orphaned by its owner's death — it orbits the
     *  named wreckage instead of chasing/mining/etc. Cleared when claimed. */
    wreckageId: t.string().default(""),
    /** Server-only. Thrown by a landing ship: no steering until this server time. */
    knockedUntil: t.number().noSync().default(0),
    /** Whole minerals aboard a miner, for show. `hold` is the exact amount. */
    /** A repair drone with a twin beam: the second thing it is mending, "" with none. */
    aidId: t.string().default(""),
    /** Its level, from its ship's cores for its kind (fleet.ts): 0 with none. */
    level: t.uint8().default(0),
    cargo: t.uint8().default(0),
    hold: t.number().noSync().default(0),
    /** The ore that most of it is, as `oreIndex` numbers them: gold is 0. */
    cargoOre: t.uint8().default(0),
    /** Server-only: how much of `hold` is each of the other ores. */
    heldJade: t.number().noSync().default(0),
    heldCobalt: t.number().noSync().default(0),
    heldRuby: t.number().noSync().default(0),
    heldIron: t.number().noSync().default(0),
    /** Inside its ship: hidden, untouchable and healing. `x`, `y` are stale. */
    docked: t.boolean().default(false),
    /** Server-only. On its way back to a bay (see server/src/carrier.ts). */
    returning: t.boolean().noSync().default(false),
    /** Server-only. Seconds it has been on its way back. */
    returnSeconds: t.number().noSync().default(0),
    /** Server-only. Seconds deployed without a target. */
    idleSeconds: t.number().noSync().default(0),
    /** Server-only. Over the supply cap: stays docked until there is room. */
    grounded: t.boolean().noSync().default(false),
    /** Server-only. Claimed from a wreck rather than paid for. */
    captured: t.boolean().noSync().default(false),
  },
  "Unit",
);
export type Unit = SchemaType<typeof Unit>;

/**
 * Mineable static rock. Not a Combatant — has its own hp track and damage
 * path. `lastHitBy` records the ownerId of the most recent miner.
 */
export const Asteroid = schema(
  {
    id: t.string().default(""),
    x: t.float32().default(0),
    y: t.float32().default(0),
    radius: t.uint16().default(0),
    hp: t.uint16().default(0),
    maxHp: t.uint16().default(0),
    resourceValue: t.uint32().default(0),
    lastHitBy: t.string().default(""),
    /** Came off the derelict: only miners can take it. */
    salvage: t.boolean().default(false),
  },
  "Asteroid",
);
export type Asteroid = SchemaType<typeof Asteroid>;

/**
 * Server-stepped projectile fired by a gunner-class unit. Travels along
 * (vx, vy) until it overlaps a non-friendly Combatant, leaves the world,
 * or hits its `expiresAt`. `team` is the firing unit's owner id — used
 * for friendly-fire skip in collision checks.
 */
export const Projectile = schema(
  {
    id: t.string().default(""),
    ownerId: t.string().default(""),
    team: t.string().default(""),
    color: t.string().default("#ffffff"),
    x: t.float32().default(0),
    y: t.float32().default(0),
    vx: t.int16().default(0),
    vy: t.int16().default(0),
    /** Server-only: radius of the hole it makes in rock. */
    hole: t.number().noSync().default(0),
    /** A gunner's flak: the radius it bursts in where it lands, 0 with none. */
    flak: t.uint8().default(0),
    damage: t.uint16().default(0),
    expiresAt: t.number().default(0),
  },
  "Projectile",
);
export type Projectile = SchemaType<typeof Projectile>;

/**
 * One piece of a player's ship, fixed to a cell of its hull grid. Satisfies
 * the Combatant shape so every damage / heal / shield path applies to it.
 * Its world position isn't sent: the server derives it from the ship's pose
 * each tick, and clients from the pose they are drawing, so a module can
 * never lag behind its hull.
 */
export const Module = schema(
  {
    id: t.string().default(""),
    ownerId: t.string().default(""),
    kind: t.string().default(""),
    color: t.string().default("#ffffff"),
    gx: t.int8().default(0),
    gy: t.int8().default(0),
    /** Sub cores only: what it was repaired into (cores.ts), "" for a plain
     *  one. */
    core: t.string().default(""),
    /** Sub cores: 0 until built. Others: 0 until first upgraded (moduleLevel). */
    level: t.uint8().default(0),
    /** Server time the upgrade under way is done, 0 with none. */
    upgradesAt: t.number().default(0),
    /** Server-only world position (see above). */
    x: t.number().noSync().default(0),
    y: t.number().noSync().default(0),
    hp: t.uint16().default(0),
    maxHp: t.uint16().default(0),
    shield: t.uint16().default(0),
    maxShield: t.uint16().default(0),
    /** Weapon modules only: barrel facing in the world, not the hull. */
    rotation: angle(),
    /** Per-fire signal — see Unit.fireCount. */
    fireCount: t.uint16().default(0),
    /** Weapon modules only: id of currently-acquired target (empty if none). */
    targetId: t.string().default(""),
    /** Server time construction finishes; 0 once the module is complete.
     *  Clients derive the progress bar from it and the kind's buildSeconds,
     *  so construction costs no per-tick traffic beyond the rising hp. */
    completesAt: t.number().default(0),
    /** Cannons only: the side of the ship it fires from, in quarter turns
     *  clockwise from the bow (gunHeading). */
    facing: t.uint8().default(0),
  },
  "Module",
);
export type Module = SchemaType<typeof Module>;

/**
 * A dead player's loot drop. Holds the credits they had at death and any
 * units they owned (orphan units carry `wreckageId` pointing here, orbit
 * the wreckage in formation, and can be picked off by enemies). First live
 * player to touch it claims everything and the wreckage despawns.
 */
export const Wreckage = schema(
  {
    id: t.string().default(""),
    x: t.float32().default(0),
    y: t.float32().default(0),
    color: t.string().default("#ffffff"),
    ownerId: t.string().default(""),
    ownerName: t.string().default(""),
    credits: t.uint32().default(0),
    /** The other ores in it (ores.ts). */
    jade: t.uint16().default(0),
    cobalt: t.uint16().default(0),
    ruby: t.uint16().default(0),
    iron: t.uint16().default(0),
    /** There is a core in it for whoever has room for one. */
    core: t.boolean().default(false),
    /** Visual + claim-hitbox half-extent. Scaled from credits at spawn so a
     *  fat wreck visibly screams "claim me" while a tiny one is a quick grab. */
    halfSize: t.uint8().default(0),
    /** Server time (ms) from which it can be claimed. */
    claimableAt: t.number().default(0),
    /** Server time (ms) at which this wreckage despawns if unclaimed. */
    expiresAt: t.number().default(0),
  },
  "Wreckage",
);
export type Wreckage = SchemaType<typeof Wreckage>;

/**
 * Compact per-player roll-up sent to every client (NOT view-filtered) so
 * the leaderboard, kill counts, and minimap legends keep working even
 * when AOI hides the actual unit objects from a far-away client. Server
 * updates this map each tick from authoritative `state.players` /
 * `state.units` walks.
 */
export const LeaderboardEntry = schema(
  {
    id: t.string().default(""),
    name: t.string().default(""),
    color: t.string().default("#ffffff"),
    unitCount: t.uint16().default(0),
    deathCount: t.uint32().default(0),
    /** Enemy ships destroyed this session. */
    kills: t.uint16().default(0),
    isDead: t.boolean().default(false),
    alliance: t.string().default(""),
  },
  "LeaderboardEntry",
);
export type LeaderboardEntry = SchemaType<typeof LeaderboardEntry>;

// .view() marks each entity map as per-client-filtered: the encoder only
// emits patches for entities the client's StateView has .add()-ed.
// recomputeViews() in ArenaRoom decides what's visible each tick using the
// spatial grid + AOI radius + hysteresis. `leaderboard` is intentionally
// NOT view-filtered so distant players still appear on the rank list and
// minimap legend.
export const ArenaState = schema(
  {
    players: t.map(Player).view(),
    units: t.map(Unit).view(),
    asteroids: t.map(Asteroid).view(),
    projectiles: t.map(Projectile).view(),
    modules: t.map(Module).view(),
    wreckages: t.map(Wreckage).view(),
    /** Always-visible per-player roll-up; survives AOI filtering. */
    leaderboard: t.map(LeaderboardEntry),
    /** Simulation clock (ms): advances exactly TICK_MS per tick. */
    serverTime: t.number().default(0),
    /** How hard the pirates come, from 1 (server/src/threat.ts). */
    threat: t.uint8().default(1),
  },
  "ArenaState",
);
export type ArenaState = SchemaType<typeof ArenaState>;
