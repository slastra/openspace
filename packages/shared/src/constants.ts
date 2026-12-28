export const WORLD_WIDTH = 72000;
export const WORLD_HEIGHT = 72000;

/** Simulation rate. The server also sends exactly one snapshot per tick,
 *  stamped with the simulation clock (see ArenaRoom.update). */
export const TICK_RATE_HZ = 30;
export const TICK_DT = 1 / TICK_RATE_HZ;
export const TICK_MS = 1000 / TICK_RATE_HZ;

export const PLAYER_SPEED = 300;
export const PLAYER_MAX_HP = 150;
/** Collision radius of a ship's core: it fills its cell like any module. */
export const PLAYER_CONTACT_RADIUS = 16;
/** Cursor must be at least this far from the ship for any movement (deadzone). */
export const PLAYER_INPUT_DEADZONE = 35;
/** Cursor at this distance produces full PLAYER_SPEED; in between, speed scales linearly. */
export const PLAYER_FULL_SPEED_DIST = 180;

/** Default visual size for AI units. Per-kind sizing can override at render time. */
export const UNIT_SIZE = 18;
/** Smallest interval (ms) between unit-spawn requests honored per player. */
export const UNIT_SPAWN_COOLDOWN_MS = 250;
/** Credits a fresh player joins with: enough for a few miners or a first
 *  module without having to mine with the ship. */
export const STARTING_CREDITS = 20;
/** Supply cap of a bare core; every piece of hull adds to it. */
export const STARTING_SUPPLY_CAP = 4;
/** Dev sandbox (server started with DEV_SANDBOX=1, which only the
 *  `pnpm dev` script sets): joining players get these instead, so a big
 *  swarm can be fielded immediately for testing. Never set in production. */
export const DEV_SANDBOX_CREDITS = 100_000;
export const DEV_SANDBOX_SUPPLY_CAP = 2_000;
/** Edge length (world units) of one square cell of a ship's build grid. */
export const MODULE_CELL = 32;
/** Collision radius of a module: a ball filling its cell. */
export const MODULE_RADIUS = MODULE_CELL / 2;
/** One explosion hits at most this many cells of a ship (the nearest ones).
 *  Packed cells would otherwise multiply every blast by the hull's size. */
export const MAX_CELLS_PER_BLAST = 3;
/** A piece broken off a ship can't be salvaged for this long (ms): its owner
 *  is right there and would always win the race. */
export const SALVAGE_LOCK_MS = 3000;
/** How far (in cells) modules can sit from the ship's core, */
export const CORE_REACH = 3;
/** and from a sub core, by its level: 21, 37 and 69 cells in its circle. */
export const SUB_CORE_REACH = [2.5, 3.5, 4.5] as const;
export const MAX_SUB_CORES = 4;
/** Upper bound on a hull's radius: every sub core at its highest level, strung
 *  out in one line. */
export const MAX_HULL_RADIUS = (CORE_REACH + MAX_SUB_CORES * SUB_CORE_REACH[2]) * MODULE_CELL + MODULE_RADIUS;
/** A sub core going up hurts its own ship's modules this near (cells), by this much. */
export const SUB_CORE_BLAST_REACH = 1.5;
export const SUB_CORE_BLAST_DAMAGE = 40;

/** A core going up hurts every enemy around it (core-blast.ts). A ship's own
 *  core takes this long (ms) to go, so there is time to get away. */
export const CORE_BLAST_FUSE_MS = 1200;
/** How far it reaches, from a bare core */
export const CORE_BLAST_REACH_MIN = 220;
/** to a ship worth CORE_BLAST_FULL_WORTH minerals or more. */
export const CORE_BLAST_REACH_MAX = 600;
export const CORE_BLAST_FULL_WORTH = 800;
/** It reaches at least this far past the dead ship's hull. */
export const CORE_BLAST_PAST_HULL = 160;
/** The share of its full HP that anything right beside it loses, if it
 *  belongs to a ship worth as much as the one that died. */
export const CORE_BLAST_SHARE = 0.5;
/** The bigger its ship is next to the dead one the more it loses, and the
 *  other way around, up to this many times. */
export const CORE_BLAST_TILT_MAX = 2;
/** What is left of that at the edge. */
export const CORE_BLAST_EDGE = 0.5;
/** It takes no more than this share of anything's full HP, so what was whole
 *  survives, just. */
export const CORE_BLAST_MOST = 0.9;
/** A placed core's blast, next to that of a ship's own, and its reach by level. */
export const SUB_CORE_BLAST_POWER = 0.6;
export const SUB_CORE_BLAST_RADIUS = [180, 225, 270] as const;

/** Space jump (see jump.ts). Input ticks of charge for the shortest jump, */
export const JUMP_MIN_CHARGE_TICKS = 3;
/** and for the longest. Holding on past this changes nothing. */
export const JUMP_FULL_CHARGE_TICKS = 75;
export const JUMP_RANGE_MIN = 200;
export const JUMP_RANGE_MAX = 3200;
/** Speed factor on a ship that is charging. */
export const JUMP_CHARGE_SPEED = 0.5;
/** for a ship at JUMP_COOLDOWN_FULL_WEIGHT; one without weight keeps this. */
export const JUMP_CHARGE_SPEED_LIGHT = 0.85;
/** Seconds between jumps for a bare core, rising with hull weight */
export const JUMP_COOLDOWN_BASE_S = 5;
/** to this many */
export const JUMP_COOLDOWN_MAX_S = 12;
/** at this weight and up. */
export const JUMP_COOLDOWN_FULL_WEIGHT = 110;
/** Clear space a landing hull keeps to the deadly edge of the world. */
export const JUMP_EDGE_MARGIN = 60;
/** Enemy drones this near to a landing hull are thrown back, */
/** A ship that lands inside another plows into it: parts trade HP with what
 *  they meet. How much of two parts' touching distance counts as meeting, so
 *  one that only brushes past is left alone. */
export const JUMP_CRASH_WIDTH = 0.75;
/** A reactor is the hardest thing aboard: against a part that jumped into
 *  it, a ship's core holds out as if it had this many times its HP. The core
 *  of the ship that jumped gets no such help, so ramming takes armor up front
 *  and a ship with nothing but its core gains little by throwing itself away. */
export const JUMP_CRASH_CORE_TOUGHNESS = 5;
/** And one crash takes no more than this share of its full HP, however much
 *  armor came through it: a jump guts a ship, it doesn't end a healthy one. */
export const JUMP_CRASH_CORE_MOST = 0.4;
/** How hard the landing looks and sounds (a crash at this speed). */
export const JUMP_CRASH_SPEED = 900;
export const JUMP_SHOCK_REACH = 220;
/** at up to this speed (units/s), */
export const JUMP_SHOCK_SPEED = 700;
/** and can't steer for this long. */
export const JUMP_SHOCK_MS = 400;

/** Module weight one engine carries before the ship slows down. */
export const ENGINE_CARRIES = 16;
/** What each unit past that, per engine, counts for in `hullWeight`. */
export const OVERLOAD_WEIGHT = 4;
/** A ship heavier than this is slowed by its sheer mass, */
export const BULK_FREE = 60;
/** by this much `hullWeight` per unit past it, however many engines it has. */
export const BULK_WEIGHT = 0.25;
/** A ship lighter than this flies faster than normal, so it can get away from
 *  bigger ones, */
export const LIGHT_MASS = 60;
/** down to this `hullWeight` with next to nothing on it: 125% speed. */
export const LIGHTEST_WEIGHT = -20;
/** `hullWeight` at its worst while an engine still runs: 30% speed. */
export const MAX_ENGINE_WEIGHT = 233;
/** `hullWeight` with no engine running: the core's own thrusters push the
 *  ship along at 25% speed, and it can't jump. */
export const LIMP_WEIGHT = 300;
/** Share of its thrust an engine keeps on its last hit point. */
export const ENGINE_HURT_THRUST = 0.5;

/** Hull weight (see hullWeight) at which the ship flies at half speed. Drag is
 *  hyperbolic, 1 / (1 + weight / this). */
export const HULL_HALF_SPEED_WEIGHT = 100;
/** Lowest speed factor hull weight can reach. */
export const HULL_DRAG_FLOOR = 0.25;
/** Turn rate (radians/s) of a bare core; weight slows it like it slows flight. */
export const HULL_TURN_RATE = 14;
/** Hull weight at which the ship turns at half that rate. */
export const HULL_HALF_TURN_WEIGHT = 25;
/** Slowest turn rate (radians/s) hull weight can reach. */
export const HULL_TURN_RATE_FLOOR = 1.2;

/** Smallest wreckage square (player died with no credits) — still claimable. */
export const WRECKAGE_HALF_SIZE_MIN = 12;
/** What using up a core heals, shared out over the ship. */
export const CORE_HEAL = 600;
/** A pilot has to have put this much into their ship for killing them to be
 *  worth a core: bare ships would be too easy to farm. */
export const CORE_DROP_WORTH = 60;
/** Smallest one with a core in it. */
export const CORE_WRECK_HALF_SIZE = 22;
/** Largest wreckage square (capped so a hoarder's death isn't an entire screen). */
export const WRECKAGE_HALF_SIZE_MAX = 40;
/** How long a wreckage lingers before its credits + orphan units vanish. */
export const WRECKAGE_LIFETIME_MS = 30000;

/**
 * Visual + hitbox size of a wreckage scaled to its credit pile. Sqrt-ish so
 * the area grows roughly linearly with credits — small piles read as small,
 * big piles read as a juicy target without visually overwhelming the field.
 */
export function wreckageHalfSize(credits: number): number {
  const raw = WRECKAGE_HALF_SIZE_MIN + Math.sqrt(Math.max(0, credits)) * 2.5;
  return Math.min(WRECKAGE_HALF_SIZE_MAX, raw);
}

/** HP per unit of relative impact speed. Damage = clamp(relSpeed * this, MIN, MAX). */
export const COLLISION_DAMAGE_PER_SPEED = 0.02;
/** Floor — even a brush at near-zero relative speed costs 1 HP, so contact always stings. */
export const COLLISION_DAMAGE_MIN = 1;
/** Cap — prevents pathological burst damage from any solver-induced velocity spike. */
export const COLLISION_DAMAGE_MAX = 20;

export const ROOM_NAME = "arena";
export const SERVER_PORT = 2567;

/** Per-player live unit cap. Worst-case room load is MAX_PLAYERS_PER_ROOM ×
 *  MAX_UNITS_PER_PLAYER + asteroids + projectiles + modules. The schema
 *  encodes Unit slot indexes in a uint8, which also caps this at 255. */
export const MAX_UNITS_PER_PLAYER = 255;
/** Hard cap on concurrent players per ArenaRoom. Wired into Room.maxClients
 *  so Colyseus matchmaker rejects extra joins. */
export const MAX_PLAYERS_PER_ROOM = 15;
/** Most ships in one alliance. */
export const MAX_ALLIANCE = 3;
/** How long an invitation stands, and how soon after a no the same pilots may
 *  ask again. */
export const INVITE_MS = 20_000;
export const INVITE_AGAIN_MS = 30_000;
/** Former allies can't hurt each other for this long. */
export const TRUCE_MS = 10_000;
/** Total live projectiles allowed per room. Prevents gunner-spam DoS where
 *  an alt swarm flooding the snapshot stream starves everyone else. */
export const MAX_PROJECTILES_PER_ROOM = 600;
/** Area-of-interest radius (world units) for per-client snapshot filtering.
 *  An entity within this distance of the player ship is included in that
 *  client's view. Roughly 1.5 viewports so units pop in well before they
 *  enter visible range. */
export const AOI_RADIUS_U = 1500;
/** Hysteresis band added to AOI_RADIUS_U on the way out — once visible,
 *  an entity stays visible until it passes RADIUS + this distance. Kills
 *  in/out flicker for entities skating along the boundary. */
export const AOI_HYSTERESIS_U = 300;

/** Ships spawn within this distance (per axis) of the world center, or of a
 *  spot SPAWN_NEAR_PILOTS from somebody already flying: the arena is far too big
 *  to find each other from its middle. */
export const SPAWN_AREA_HALF_EXTENT = 2000;
export const SPAWN_NEAR_PILOTS = 4000;

/** Duration (ms) the player ship is invulnerable to all damage after
 *  spawning or respawning. Lets a fresh / just-respawned player set up
 *  a first few modules + miners without being insta-killed at the spawn
 *  point. Indicated visually on the ship while active. */
export const SPAWN_INVULN_MS = 20000;

/** Team colors: the muted accents of the vague.nvim palette, ordered so the
 *  first few pilots in a room get the most distinct hues. */
export const PLAYER_COLORS = [
  "#7e98e8", // blue
  "#f3be7c", // amber
  "#7fa563", // green
  "#d8647e", // rose
  "#b4d4cf", // mint
  "#bb9dbd", // mauve
  "#c48282", // salmon
  "#aeaed1", // lavender
] as const;

/** Pirates fly bone white, which no pilot is given. */
export const PIRATE_COLOR = "#cdcdcd";
/** Pirate ship ids start with this; session ids never contain a colon. */
export const PIRATE_ID_PREFIX = "pirate:";

export function isPirate(id: string): boolean {
  return id.startsWith(PIRATE_ID_PREFIX);
}

export const BACKGROUND_COLOR = 0x000000;
export const GRID_SPACING = 100;

/** Drift between local prediction and server authority above which we snap
 *  the visible position rather than smooth-correct via the error vector.
 *  Tuned for VPS RTT: at PLAYER_SPEED 300 u/s with ~30ms one-way latency,
 *  steady-state drift while moving is ~9u just from network lag — that's
 *  not a desync, it's the fundamental client-server gap. The snap branch
 *  is reserved for *real* desyncs (respawn teleport). */
export const RECONCILE_SNAP_THRESHOLD = 60;
/** The same while a crash is throwing the ship back. Its pilot hears of the
 *  bounce a moment late, still flying forward, and should be swept into it
 *  rather than jump. */
export const RECONCILE_SNAP_THROWN = 240;

/** Number of asteroids the room maintains in the field: about one to every
 *  1150 by 1150 units. */
export const ASTEROID_COUNT = 3888;
/** HP of a fresh asteroid; mining damage chips this down. */
export const ASTEROID_HP = 60;
/** A rock shrinks as it is mined; this is the fraction of its full radius it
 *  has left just before it is gone. See `asteroidRadius`. */
export const ASTEROID_MIN_RADIUS_FRAC = 0.4;
/** Credits awarded to the owning player on asteroid destruction. */
export const ASTEROID_REWARD = 5;
/** Delay (ms) between an asteroid being mined out and a fresh one spawning. */
export const ASTEROID_RESPAWN_DELAY_MS = 4000;
/** Inset from the arena edges where new asteroids may spawn: clear of the
 *  warning a pilot gets on nearing the deadly edge. */
export const ASTEROID_SPAWN_MARGIN = 700;
/** Minimum distance between a new asteroid and any existing entity (asteroid or player). */
export const ASTEROID_MIN_SPACING = 120;
/** Credits awarded per point of asteroid HP mined. Total per rock = HP * this. */
export const CREDITS_PER_ASTEROID_HP = ASTEROID_REWARD / ASTEROID_HP;

/**
 * Spawnable asteroid tier. ArenaRoom picks one weighted-randomly each spawn
 * — `weight` is unitless, summed across tiers for the roll. HP scales linearly
 * with reward via `CREDITS_PER_ASTEROID_HP` (so big rocks pay more total but
 * the per-second-per-miner rate stays consistent).
 */
export interface AsteroidTier {
  radius: number;
  hp: number;
  weight: number;
}

export const ASTEROID_TIERS: AsteroidTier[] = [
  { radius: 14, hp: 18, weight: 25 }, // tiny — pop in seconds
  { radius: 22, hp: 40, weight: 30 }, // small
  { radius: 32, hp: 75, weight: 25 }, // medium
  { radius: 50, hp: 160, weight: 15 }, // large
  { radius: 252, hp: 2400, weight: 5 }, // giant — rare, very juicy
];
/** The biggest there are. */
export const ASTEROID_MAX_RADIUS = Math.max(...ASTEROID_TIERS.map((t) => t.radius));
/** Share of a turret's damage that drones near the one it hit take. */
export const BURST_SHARE = 0.6;

/** Mining DPS the player ship itself contributes when parked on an asteroid.
 *  Intentionally far below MINER.miningDps so dedicated miners stay worth buying. */
export const PLAYER_MINING_DPS = 5;
/** Extra slack beyond ship+asteroid radii at which the ship still mines. */
export const PLAYER_MINING_REACH = 4;

/** Visual + collision radius of a fired projectile. */
export const PROJECTILE_RADIUS = 2.5;
/** Extra ms tacked onto computed projectile lifetime so it doesn't pop just before reaching max range. */
export const PROJECTILE_LIFETIME_GRACE_MS = 100;

// --- Ships running into each other (crash.ts). ---
/** Closing speed (units/s) under which contact is only a nudge. Scraping
 *  along another hull closes slowly, however fast the ships are. */
export const CRASH_MIN_SPEED = 120;
/** For this long after an enemy hits a ship, its hull heals at only this share
 *  of the usual rate. Otherwise a medbay and a repair drone keep up with a
 *  pair of turrets, and gun fights never end. Drones heal as always. */
export const UNDER_FIRE_TICKS = 90;
export const UNDER_FIRE_HEALING = 0.3;
/** Share of a crash that armor feels, and the lift it gives what it hits: an
 *  armored bow is a ram. */
export const CRASH_ARMOR_TAKES = 0.5;
export const CRASH_ARMOR_DEALS = 1.5;
/** A saw feels nothing of a crash it is flown into (`crush`): it is made to be
 *  driven into things, and would otherwise break against what it was brought
 *  to cut. It is no ram, though: what it runs into feels this much of it. */
export const CRASH_SAW_DEALS = 0.5;
/** Damage per unit/s of speed into a rock. */
export const ROCK_DAMAGE_PER_SPEED = 0.08;
/** Damage per unit/s of closing speed, for two ships of equal mass. */
export const CRASH_DAMAGE_PER_SPEED = 0.15;
/** Cells on each side that share a crash's damage, deepest contact first. */
export const CRASH_CELLS = 3;
/** Share of the closing speed two equal ships are thrown back at. */
export const CRASH_KICK_RESTITUTION = 0.6;
export const CRASH_KICK_MAX = 420;
/** Share of a kick left after each tick. */
export const CRASH_KICK_DECAY = 0.86;
/** At a kick this fast the engines have no grip at all. */
export const CRASH_GRIP_SPEED = 220;
/** The same two ships don't crash again for this long; they just shove. */
export const CRASH_AGAIN_TICKS = 45;
/** Steps a tick of flight is cut into while two ships are close, at least and
 *  at most. In between, no part of either moves farther than this in one. */
export const CONTACT_STEPS_MIN = 4;
export const CONTACT_STEPS_MAX = 14;
export const CONTACT_STEP_REACH = 4;
