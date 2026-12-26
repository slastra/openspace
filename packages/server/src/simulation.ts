import {
  ASTEROID_TIERS,
  ASTEROID_MIN_SPACING,
  Asteroid,
  asteroidRadius,
  ArenaState,
  COLLISION_DAMAGE_MAX,
  COLLISION_DAMAGE_MIN,
  COLLISION_DAMAGE_PER_SPEED,
  BURST_SHARE,
  CORE_DROP_WORTH,
  CORE_HEAL,
  CORE_LEVEL_HP,
  CORE_WRECK_HALF_SIZE,
  MAX_CORE_LEVEL,
  coreBonus,
  CREDITS_PER_ASTEROID_HP,
  MAX_PROJECTILES_PER_ROOM,
  PLAYER_CONTACT_RADIUS,
  PLAYER_MAX_HP,
  SPAWN_INVULN_MS,
  PLAYER_MINING_DPS,
  PLAYER_MINING_REACH,
  PROJECTILE_LIFETIME_GRACE_MS,
  PROJECTILE_RADIUS,
  PlayerInput,
  Projectile,
  MODULE_CELL,
  MODULE_RADIUS,
  SPAWN_AREA_HALF_EXTENT,
  STARTING_CREDITS,
  cellToWorld,
  type HullPose,
  hullRadius,
  hullReaches,
  hullWeight,
  LIMP_WEIGHT,
  looseModules,
  MAX_HULL_RADIUS,
  SUB_CORE_BLAST_DAMAGE,
  SUB_CORE_BLAST_REACH,
  areAllies,
  isDerelict,
  SALVAGE_LOADING,
  severedModules,
  CRASH_AGAIN_TICKS,
  CRASH_ARMOR_DEALS,
  CRASH_ARMOR_TAKES,
  CRASH_CELLS,
  CRASH_MIN_SPEED,
  ROCK_DAMAGE_PER_SPEED,
  UNDER_FIRE_HEALING,
  UNDER_FIRE_TICKS,
  lerp,
  type Shadow,
  crashEffect,
  decayKick,
  firstCellHit,
  isShadowed,
  kickedVelocity,
  CONTACT_SUBSTEPS,
  shadowsOn,
  MAX_CELLS_PER_BLAST,
  SALVAGE_LOCK_MS,
  CircleObstacle,
  resolveHull,
  salvageValue,
  moduleLevel,
  moduleMaxHp,
  modulePower,
  SHIELD_FILL_SECONDS,
  SHIELD_REACH,
  repairCost,
  upgradeCost,
  upgradeSeconds,
  turnHull,
  moduleBuildProgress,
  moduleKillBounty,
  MODULE_BUILD_START_HP_FRAC,
  TICK_DT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  WRECKAGE_LIFETIME_MS,
  Wreckage,
  wreckageHalfSize,
  JUMP_SHOCK_MS,
  JUMP_SHOCK_REACH,
  JUMP_SHOCK_SPEED,
  MODULE_KIND_META,
  Combatant,
  applyDamage,
  clamp,
  contactRadiusOf,
  isInert,
  isPlayer,
  GameEvent,
  isInvulnerable,
  isModule,
  isPirate,
  isUnit,
  lookupCombatant,
  playerDesiredVelocity,
  hullDragFactor,
  jumpChargeDrag,
  stepJump,
  shortestAngleDelta,
  teamOf,
  UNIT_KIND_META,
} from "@openspace/shared";
import { WALL_ENTITY_ID } from "./physics.js";
import {
  BodyRef,
  bodyPosition,
  bodyVelocity,
  drainContacts,
  PhysicsWorld,
  removeBody,
  setBodyPosition,
  setBodyRotation,
  setBodyVelocity,
  setColliderOwnerBit,
  stepWorld,
} from "./physics.js";
import { CarrierState, homeTarget, load, runCarriers, undock } from "./carrier.js";
import { KindBehavior, Velocity, lookupKind } from "./behaviors.js";
import {
  FormationState,
  holdFormation,
  planFormations,
  detourVelocity,
} from "./formation.js";
import {
  TickGrids,
  gridNearestEnemy,
  rebuildTickGrids,
  reindexMovers,
} from "./spatial.js";
import { coolGrudges, mayAttack, provoke } from "./grudges.js";
import type { Player, Module, Unit, UnitKindMeta } from "@openspace/shared";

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
}

const BARE_HULL: Hull = { modules: [], weight: LIMP_WEIGHT, radius: PLAYER_CONTACT_RADIUS };

/** What the rest of its ship casts on each gun, kept until the hull changes. */
const shadowCache = new WeakMap<Module, { hull: string; shadows: Shadow[] }>();
/** Which cells a hull fills, worked out once per rebuild. */
const layouts = new WeakMap<Hull, string>();

function gunShadows(gun: Module, hull: Hull): Shadow[] {
  let layout = layouts.get(hull);
  if (layout === undefined) {
    layout = "";
    for (const m of hull.modules) if (m.hp > 0) layout += `${m.gx},${m.gy} `;
    layouts.set(hull, layout);
  }
  const kept = shadowCache.get(gun);
  if (kept?.hull === layout) return kept.shadows;
  const shadows = shadowsOn(gun, hull.modules.filter((m) => m.hp > 0));
  shadowCache.set(gun, { hull: layout, shadows });
  return shadows;
}

/** The hull `ownerId` flies this tick (a bare core if it has no modules). */
export function hullOf(ctx: SimContext, ownerId: string): Hull {
  return ctx.hulls.get(ownerId) ?? BARE_HULL;
}

function rebuildHulls(state: ArenaState, hulls: Map<string, Hull>) {
  hulls.clear();
  for (const m of state.modules.values()) {
    const hull = hulls.get(m.ownerId);
    if (hull) hull.modules.push(m);
    else hulls.set(m.ownerId, { modules: [m], weight: 0, radius: 0 });
  }
  for (const hull of hulls.values()) {
    hull.weight = hullWeight(hull.modules);
    hull.radius = hullRadius(hull.modules);
  }
}

/** Put a module at its cell of its ship, in world coordinates. */
export function positionModule(m: Module, ship: Player) {
  const p = cellToWorld(ship, m.gx, m.gy);
  m.x = p.x;
  m.y = p.y;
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
  culledAsteroidIds: string[];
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
 * One server tick.
 *   1. Apply each player's most-recent queued input as a velocity to their body.
 *   2. Run unit AI: dispatch by kind to compute desired velocity; write it.
 *   3. Step the physics world (queues collision events).
 *   4. Drain collision events; cross-team starts apply damage to both sides;
 *      miner-vs-asteroid contacts chip asteroid HP.
 *   5. Read body positions back into the schema; derive rotation from velocity.
 *   6. Cull dead units + asteroids; respawn dead players (and clear their owned units).
 */
/**
 * Mutable side tables the room owns and threads through the tick. Bundled
 * so adding new per-tick context (kill streaks, last-fire times, ...) is
 * a one-field change instead of a parameter cascade.
 */
export interface SimContext {
  /** Per-player fractional credit accumulator. Mining drips into this and
   *  the room flushes integer parts into player.credits each tick. */
  creditAccrual: Map<string, number>;
  /** What came off the derelict this tick (derelict.ts turns it to salvage). */
  lostParts: LostPart[];
  /** Per-pilot minerals owed for repairs, under one (see `mend`). */
  repairDebt: Map<string, number>;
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
  /** sessionId → ship kills credited this session (leaderboard score). */
  killsByPlayer: Map<string, number>;
  /** Per-anchor formation frame and slot assignment (anchor = owner id,
   *  or wreckage id for orphans). Maintained by `planFormations`. */
  formations: Map<string, FormationState>;
  /** Per-player input cursor (last applied input + coast debt). See
   *  `applyPlayerInputs`. The room deletes a player's entry on leave. */
  inputCursors: Map<string, InputCursor>;
  /** Per-tick spatial indexes — replaces O(N) walks in target acquisition
   *  and unit separation with cell-local scans. Rebuilt at the top of
   *  every `simulateTick`. */
  /** Pairs of ships that crashed lately, and the tick they can again. */
  crashedUntil: Map<string, number>;
  /** What each pirate holds against whom, and until when (grudges.ts). */
  grudges: Map<string, Map<string, number>>;
  /** Per ship: the tick until which its hull heals slowly. */
  underFireUntil: Map<string, number>;
  grids: TickGrids;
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

export function simulateTick(
  state: ArenaState,
  inputQueues: Map<string, PlayerInput[]>,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
): TickResult {
  ctx.tickIndex = (ctx.tickIndex + 1) | 0;
  ctx.pendingEvents.length = 0;
  rebuildHulls(state, ctx.hulls);
  coolGrudges(state, ctx);
  applyPlayerInputs(state, inputQueues, bodyRefs, ctx);
  advanceConstruction(state);
  rebuildTickGrids(ctx.grids, state);
  runCarriers(state, bodyRefs, (id) => hullOf(ctx, id), ctx);
  runUnitAI(state, bodyRefs, ctx);
  stepWorld(phys);
  // Ships first: contact damage uses how fast they really moved.
  moveShips(state, bodyRefs, ctx);
  resolveCollisions(state, phys, bodyRefs, ctx);
  readBackUnits(state, bodyRefs);
  // Re-index at the post-step positions so every pass below (abilities,
  // auras, projectiles, explosions, and the room's AOI views) queries
  // where things are now, not where they were before the physics step.
  reindexMovers(ctx.grids, state);
  mineAsteroids(state, ctx, phys, bodyRefs);
  runUnitAbilities(state, ctx);
  runModuleAbilities(state, ctx);
  runRepairs(state, ctx);
  runMedbays(state, ctx);
  runShieldAuras(state, ctx);
  runShieldGenerators(state, ctx);
  stepProjectiles(state, ctx);
  runExplosions(state, ctx);
  claimWreckages(state, bodyRefs, phys, ctx);
  return cullAndRespawn(state, bodyRefs, phys, ctx);
}

/** Queued inputs beyond this many are dropped (acked unsimulated) so a burst
 *  after a network stall can't leave the ship replaying stale intent. */
const MAX_INPUT_BACKLOG = 3;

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

/** One second of hull-weight history: comfortably longer than a round trip. */
const WEIGHT_HISTORY_TICKS = 30;
/** Ticks an honest client's jump can run ahead of the server's clock after
 *  its packets were held up. */
const JUMP_CLOCK_SLACK = 10;

function applyPlayerInputs(
  state: ArenaState,
  queues: Map<string, PlayerInput[]>,
  bodyRefs: Map<string, BodyRef>,
  ctx: SimContext,
) {
  for (const [sessionId, player] of state.players) {
    if (isDerelict(sessionId)) continue;
    const queue = queues.get(sessionId) ?? [];
    const ref = bodyRefs.get(sessionId);
    if (!ref) continue;
    let cursor = ctx.inputCursors.get(sessionId);
    if (!cursor) {
      cursor = { last: null, debt: 0, weightHistory: [], chargeTick: 0, readyTick: 0 };
      ctx.inputCursors.set(sessionId, cursor);
    }

    cursor.weightHistory.push(hullOf(ctx, sessionId).weight);
    if (cursor.weightHistory.length > WEIGHT_HISTORY_TICKS) cursor.weightHistory.shift();

    if (player.hp <= 0) {
      for (const input of queue) player.lastProcessedInputSeq = input.seq;
      queue.length = 0;
      cursor.last = null;
      cursor.debt = 0;
      cursor.readyTick = 0;
      player.coastedSteps = 0;
      player.chargeSeq = 0;
      player.jumpReadySeq = 0;
      player.kickVx = 0;
      player.kickVy = 0;
      setBodyVelocity(ref.body, 0, 0);
      continue;
    }

    const recentWeight = Math.min(...cursor.weightHistory);
    const jump = (from: PlayerInput) => runJump(state, player, ref, from, Math.max(from.weight, recentWeight), cursor, bodyRefs, ctx);
    // A skipped input takes no step, but letting go of a charge must count.
    const skip = () => {
      const skipped = queue.shift()!;
      player.lastProcessedInputSeq = skipped.seq;
      jump(skipped);
    };

    let input: PlayerInput;
    if (queue.length === 0) {
      // Starved (late packet): coast on the last intent rather than
      // stalling the ship for everyone watching it, and owe a step.
      if (!cursor.last) continue;
      input = cursor.last;
      cursor.debt = Math.min(cursor.debt + 1, MAX_INPUT_BACKLOG);
    } else {
      // Repay coasted steps from any surplus, then trim a stale backlog.
      while (cursor.debt > 0 && queue.length > 1) {
        skip();
        cursor.debt--;
      }
      while (queue.length > MAX_INPUT_BACKLOG) skip();
      input = queue.shift()!;
      player.lastProcessedInputSeq = input.seq;
      cursor.last = input;
    }
    player.coastedSteps = cursor.debt;

    if (jump(input)) {
      player.kickVx = 0;
      player.kickVy = 0;
      setBodyVelocity(ref.body, 0, 0);
      continue;
    }
    // Simulate the input with the charge and hull weight the client
    // predicted it with, so the two can't drift apart when a charge starts
    // or ends or in the moments after a module is built or lost.
    const weight = Math.max(input.weight, recentWeight);
    const desired = playerDesiredVelocity(
      player.x,
      player.y,
      input.targetX,
      input.targetY,
      hullDragFactor(weight) * jumpChargeDrag(player),
    );
    const v = kickedVelocity(desired.vx, desired.vy, player);
    decayKick(player);
    setBodyVelocity(ref.body, v.vx, v.vy);
    // Turn toward the cursor (desired direction), not the actual velocity,
    // which wiggles while the ship is pressed against an obstacle. Matches
    // the client predictor (stepPlayer).
    if (desired.speed > 0) {
      player.rotation = turnHull(player.rotation, Math.atan2(desired.vy, desired.vx), weight, TICK_DT);
      setBodyRotation(ref.body, player.rotation);
    }
  }
}

/** Advance a ship's jump by one input. True when it jumped. */
function runJump(
  state: ArenaState,
  player: Player,
  ref: BodyRef,
  input: PlayerInput,
  weight: number,
  cursor: InputCursor,
  bodyRefs: Map<string, BodyRef>,
  ctx: SimContext,
): boolean {
  const early = ctx.tickIndex < cursor.readyTick - JUMP_CLOCK_SLACK;
  const wasCharging = player.chargeSeq > 0;
  const hull = hullOf(ctx, player.id);
  const at = stepJump(
    player,
    player,
    early ? { ...input, charge: false, jump: false } : input,
    weight,
    hull.modules,
    () => landingObstacles(state, player, ctx),
    ctx.tickIndex - cursor.chargeTick + JUMP_CLOCK_SLACK,
  );
  if (!wasCharging && player.chargeSeq > 0) cursor.chargeTick = ctx.tickIndex;
  if (!at) return false;
  cursor.readyTick = ctx.tickIndex + player.jumpReadySeq - input.seq;
  player.jumpCount = (player.jumpCount + 1) & 0xffff;
  // Move the ship itself along with its body: `moveShips` takes its speed
  // from how far it got this tick, and a jump isn't speed.
  player.x = at.x;
  player.y = at.y;
  setBodyPosition(ref.body, at.x, at.y);
  for (const m of hull.modules) positionModule(m, player);
  shockwave(state, player, hull.radius + JUMP_SHOCK_REACH, bodyRefs);
  return true;
}

/** What a landing hull has to fit between: rocks and other ships. A client
 *  predicts with the rocks alone, and is corrected if a ship was in the way. */
function landingObstacles(state: ArenaState, jumper: Player, ctx: SimContext): CircleObstacle[] {
  const out: CircleObstacle[] = [];
  for (const a of state.asteroids.values()) {
    if (a.hp > 0) out.push({ x: a.x, y: a.y, radius: asteroidRadius(a.radius, a.hp, a.maxHp) });
  }
  for (const p of state.players.values()) {
    if (p === jumper || p.hp <= 0) continue;
    out.push({ x: p.x, y: p.y, radius: PLAYER_CONTACT_RADIUS });
    for (const m of hullOf(ctx, p.id).modules) out.push({ x: m.x, y: m.y, radius: MODULE_RADIUS });
  }
  return out;
}

/** Throw enemy drones near a landing ship outward, the nearest hardest. */
function shockwave(state: ArenaState, ship: Player, reach: number, bodyRefs: Map<string, BodyRef>) {
  for (const u of state.units.values()) {
    if (areAllies(u.ownerId, ship.id) || u.hp <= 0 || isInert(u)) continue;
    const dx = u.x - ship.x;
    const dy = u.y - ship.y;
    const d = Math.hypot(dx, dy);
    const ref = d < reach ? bodyRefs.get(u.id) : undefined;
    if (!ref) continue;
    const angle = d > 0 ? Math.atan2(dy, dx) : ship.rotation;
    const speed = JUMP_SHOCK_SPEED * (1 - (0.6 * d) / reach);
    setBodyVelocity(ref.body, Math.cos(angle) * speed, Math.sin(angle) * speed);
    u.knockedUntil = state.serverTime + JUMP_SHOCK_MS;
  }
}

function runUnitAI(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  // Each owner's commanded velocity this tick (set by applyPlayerInputs):
  // the feed-forward that keeps a formation locked to a moving ship.
  const formation = planFormations(
    state,
    ctx.formations,
    (ownerId) => {
      const ref = bodyRefs.get(ownerId);
      return ref ? bodyVelocity(ref.body) : { x: 0, y: 0 };
    },
    (ownerId) => hullOf(ctx, ownerId).radius,
    TICK_DT,
  );

  for (const [unitId, unit] of state.units) {
    if (unit.docked) continue;
    const ref = bodyRefs.get(unitId);
    if (!ref) continue;
    if (unit.hp <= 0) {
      setBodyVelocity(ref.body, 0, 0);
      continue;
    }
    if (state.serverTime < unit.knockedUntil) {
      const v = bodyVelocity(ref.body);
      setBodyVelocity(ref.body, v.x * KNOCK_DRAG, v.y * KNOCK_DRAG);
      continue;
    }
    const resolved = lookupKind(unit.kind);
    if (!resolved) continue;
    const { behavior, meta } = resolved;
    const owner = state.players.get(unit.ownerId) ?? null;

    // Orphans hold formation around their wreck. Everyone else may engage.
    let desired: Velocity | null = null;
    if (unit.returning && owner) {
      // Home to the nearest bay, around any rocks on the way.
      const home = homeTarget(unit, owner, hullOf(ctx, owner.id));
      desired =
        detourVelocity(unit, home, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR) ??
        holdFormation(unit, home, meta.formationSpeed);
    } else if (unit.wreckageId) {
      unit.targetId = "";
    } else {
      const target = currentTarget(unit, behavior, meta, state, ctx);
      unit.targetId = target ? target.id : "";
      const engaged = behavior.engage(unit, target, meta);
      // Separation only while engaging: chasers converge on one point, while
      // formation slots are already spaced apart (and same-owner units
      // don't collide physically).
      if (engaged) desired = applySeparation(unit, engaged, ctx, meta);
    }
    if (!desired) {
      const slot = formation.get(unitId);
      if (slot) {
        // Rounding an obstacle goes slower, so the unit can follow the
        // rim's curve instead of skidding into it.
        desired =
          detourVelocity(unit, slot, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR) ??
          holdFormation(unit, slot, meta.formationSpeed);
      } else {
        desired = { vx: 0, vy: 0 };
      }
    }
    // Acceleration cap: clamp the per-tick velocity *change* so sharp AI
    // intent flips (formation→chase, target switch, asteroid death) don't
    // produce single-tick discontinuities that snapshot interp renders as a
    // visible kink. The AI is still authoritative on intent; the body just
    // ramps to it over a few ticks.
    const cur = bodyVelocity(ref.body);
    const limited = limitAcceleration(cur.x, cur.y, desired.vx, desired.vy);
    setBodyVelocity(ref.body, limited.vx, limited.vy);
  }
}

/** Speed a thrown drone keeps from one tick to the next. */
const KNOCK_DRAG = 0.9;

/** Correction-speed factor while a formation unit detours around an obstacle. */
const DETOUR_SPEED_FACTOR = 0.5;

/**
 * The unit's target this tick. Acquisition is staggered to ~10Hz (slot
 * index + tick index mod 3 spreads the passes across ticks, so no tick
 * searches for the whole world). That includes idle units: a parked swarm
 * with nothing in range would otherwise search every tick for every unit,
 * and a new threat is still picked up within 100 ms. A unit whose target
 * died or docked re-acquires immediately.
 */
function currentTarget(
  unit: Unit,
  behavior: KindBehavior,
  meta: UnitKindMeta,
  state: ArenaState,
  ctx: SimContext,
): Combatant | null {
  const due = (ctx.tickIndex + unit.slotIndex) % 3 === 0;
  if (!unit.targetId && !due) return null;
  if (!due) {
    const held =
      lookupCombatant(state, unit.targetId) ??
      ((state.asteroids.get(unit.targetId) as unknown as Combatant) || null);
    // Projectiles skip inert units, so a gunner held on one would fire at a
    // ghost forever.
    if (held && held.hp > 0 && !isInert(held)) return held;
  }
  return behavior.acquireTarget(unit, state, meta, ctx.grids);
}

/** Per-tick velocity-change cap, in world units. At 30Hz with MAX_ACCEL =
 *  4000 u/s², that's 133 u/tick — roughly 75ms to change from 0 to ship
 *  speed (300), 150ms from 0 to rammer attack speed (600). Snappy enough to
 *  feel responsive, smooth enough to hide single-tick AI flips. */
const MAX_VELOCITY_CHANGE_PER_TICK = 4000 * TICK_DT;

function limitAcceleration(
  curVx: number,
  curVy: number,
  wantVx: number,
  wantVy: number,
): { vx: number; vy: number } {
  const dx = wantVx - curVx;
  const dy = wantVy - curVy;
  const mag = Math.hypot(dx, dy);
  if (mag <= MAX_VELOCITY_CHANGE_PER_TICK) return { vx: wantVx, vy: wantVy };
  const scale = MAX_VELOCITY_CHANGE_PER_TICK / mag;
  return { vx: curVx + dx * scale, vy: curVy + dy * scale };
}

/**
 * Boid-style separation: nudge an engaging unit's velocity away from any
 * friendly unit within `SEPARATION_RADIUS` (3.5× contact radius). Repulsion
 * scales linearly with overlap depth so distant neighbors barely register
 * and near-touching ones get a strong push. Without it, chasers and miners
 * converging on one point bunch into a buzzing cluster.
 */
function applySeparation(
  unit: Unit,
  desired: { vx: number; vy: number },
  ctx: SimContext,
  meta: UnitKindMeta,
): { vx: number; vy: number } {
  const radius = meta.contactRadius * 3.5;
  const radSq = radius * radius;
  const team = teamOf(unit);
  let sx = 0;
  let sy = 0;
  ctx.grids.units.forEachSameTeamInRadius(team, unit.x, unit.y, radius, (other) => {
    if (other.id === unit.id) return;
    if (teamOf(other) !== team) return;
    const dx = unit.x - other.x;
    const dy = unit.y - other.y;
    const d2 = dx * dx + dy * dy;
    if (d2 > radSq || d2 < 1e-4) return;
    const d = Math.sqrt(d2);
    const strength = 1 - d / radius;
    sx += (dx / d) * strength;
    sy += (dy / d) * strength;
  });
  if (sx === 0 && sy === 0) return desired;
  // Cap the accumulator to unit magnitude. Without this, a unit with
  // many same-team neighbors (a packed rammer swarm) sees
  // sx/sy grow with neighbor count and the blend explodes — boid push
  // ends up rivaling or exceeding the unit's chase velocity, causing
  // tick-to-tick lateral oscillation as the cluster reshuffles. With
  // the cap, the cumulative push is always ≤ blend regardless of how
  // crowded the neighborhood is.
  const sLen = Math.hypot(sx, sy);
  if (sLen > 1) {
    sx /= sLen;
    sy /= sLen;
  }
  const blend = meta.attackSpeed * 0.6;
  return { vx: desired.vx + sx * blend, vy: desired.vy + sy * blend };
}

/** Farthest two ships are pushed apart in one tick, so a hull wedged into a
 *  pileup slides out instead of jumping. */
const MAX_SHIP_PUSH = MODULE_CELL;

/** Ships this much farther apart than touching are looked at for contact. */
const SHIP_PAIR_SLACK = 40;

/**
 * Push ships that overlap apart, the lighter one farther. Rapier stops
 * them driving into each other, but turning is set directly, so a hull
 * rotating against another would sweep its cells right through it.
 */
function separateShips(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  for (const [pair, until] of ctx.crashedUntil) if (ctx.tickIndex >= until) ctx.crashedUntil.delete(pair);
  const ships: MovingShip[] = [];
  for (const [id, player] of state.players) {
    const ref = bodyRefs.get(id);
    if (!ref || player.hp <= 0) continue;
    const to = bodyPosition(ref.body);
    ships.push({
      player,
      body: ref.body,
      to: { ...to, rotation: player.rotation },
      pose: { ...to, rotation: player.rotation },
      hull: hullOf(ctx, id),
      step: { x: 0, y: 0 },
    });
  }
  const pairs: [MovingShip, MovingShip][] = [];
  // Last, so it is always the second of a pair (partShips).
  ships.sort((a, b) => Number(isDerelict(a.player.id)) - Number(isDerelict(b.player.id)));
  ships.forEach((a, i) => {
    for (const b of ships.slice(i + 1)) {
      const reach = a.hull.radius + b.hull.radius + SHIP_PAIR_SLACK;
      if (Math.hypot(a.to.x - b.to.x, a.to.y - b.to.y) < reach) pairs.push([a, b]);
    }
  });
  if (pairs.length === 0) return;
  // Fly this tick again in small steps, parting them after each. Letting them
  // sink in a whole tick's worth first made two interlocked hulls hop from
  // one side of a notch to the other, tick after tick.
  const close = new Set(pairs.flat());
  for (const s of close) {
    const { player, to } = s;
    s.step = { x: (to.x - player.x) / CONTACT_SUBSTEPS, y: (to.y - player.y) / CONTACT_SUBSTEPS };
    s.pose = { x: player.x, y: player.y, rotation: player.rotation };
  }
  for (let n = 0; n < CONTACT_SUBSTEPS; n++) {
    for (const s of close) {
      s.pose.x += s.step.x;
      s.pose.y += s.step.y;
    }
    for (const [a, b] of pairs) partShips(a, b, state, ctx);
  }
  for (const s of close) setBodyPosition(s.body, s.pose.x, s.pose.y);
}

/** Push two ships out of each other, if they overlap. */
function partShips(a: MovingShip, b: MovingShip, state: ArenaState, ctx: SimContext) {
  if (Math.hypot(a.pose.x - b.pose.x, a.pose.y - b.pose.y) >= a.hull.radius + b.hull.radius) return;
  // Only what of b is near enough to touch a: the derelict is mostly not.
  const cells: ShipCell[] = [];
  const consider = (part: Combatant, at: { x: number; y: number }, radius: number) => {
    if (Math.hypot(at.x - a.pose.x, at.y - a.pose.y) < a.hull.radius + radius) cells.push({ ...at, radius, part });
  };
  consider(b.player, { x: b.pose.x, y: b.pose.y }, PLAYER_CONTACT_RADIUS);
  for (const m of b.hull.modules) consider(m, cellToWorld(b.pose, m.gx, m.gy), MODULE_RADIUS);
  if (cells.length === 0) return;
  const clear = resolveHull(a.pose, a.hull.modules, cells);
  const dx = clear.x - a.pose.x;
  const dy = clear.y - a.pose.y;
  const depth = Math.hypot(dx, dy);
  if (depth === 0) return;
  // The derelict doesn't budge.
  const share = isDerelict(b.player.id) ? 1 : (b.hull.modules.length + 1) / (a.hull.modules.length + b.hull.modules.length + 2);
  crashShips(a, b, { x: dx / depth, y: dy / depth }, share, cells, state, ctx);
  const push = Math.min(depth, (MAX_SHIP_PUSH * 2) / CONTACT_SUBSTEPS) / depth;
  a.pose.x += dx * push * share;
  a.pose.y += dy * push * share;
  b.pose.x -= dx * push * (1 - share);
  b.pose.y -= dy * push * (1 - share);
}

/** One part of a ship, where it is in the world. */
interface ShipCell extends CircleObstacle {
  part: Combatant;
}

interface MovingShip {
  player: Player;
  body: BodyRef["body"];
  hull: Hull;
  /** Where physics put it this tick. */
  to: HullPose;
  /** Where it is, as contact is worked out. */
  pose: HullPose;
  step: { x: number; y: number };
}

/**
 * Two ships just met: if they closed fast enough, both take damage where they
 * touch and are thrown apart, the lighter one harder. `normal` points from b
 * to a; `share` is b's part of their mass. What counts is how fast they really
 * moved, so ships already leaning on each other don't crash.
 */
function crashShips(
  a: MovingShip,
  b: MovingShip,
  normal: { x: number; y: number },
  share: number,
  cellsOfB: ShipCell[],
  state: ArenaState,
  ctx: SimContext,
) {
  const pair = a.player.id < b.player.id ? `${a.player.id} ${b.player.id}` : `${b.player.id} ${a.player.id}`;
  if (ctx.crashedUntil.has(pair)) return;
  const closing =
    (b.player.movedVx - a.player.movedVx) * normal.x + (b.player.movedVy - a.player.movedVy) * normal.y;
  const onA = crashEffect(closing, share);
  const onB = crashEffect(closing, 1 - share);
  if (!onA || !onB) return;
  ctx.crashedUntil.set(pair, ctx.tickIndex + CRASH_AGAIN_TICKS);

  // Every pair of touching cells, deepest first.
  const partsOfA: Combatant[] = [a.player, ...a.hull.modules];
  const touching: { partA: Combatant; partB: Combatant; depth: number; x: number; y: number }[] = [];
  for (const partA of partsOfA) {
    if (partA.hp <= 0) continue;
    const at = isModule(partA) ? cellToWorld(a.pose, partA.gx, partA.gy) : a.pose;
    const radius = contactRadiusOf(partA);
    for (const c of cellsOfB) {
      const partB = c.part;
      const depth = radius + c.radius - Math.hypot(at.x - c.x, at.y - c.y);
      if (depth > 0 && partB.hp > 0) touching.push({ partA, partB, depth, x: (at.x + c.x) / 2, y: (at.y + c.y) / 2 });
    }
  }
  touching.sort((p, q) => q.depth - p.depth);
  if (!areAllies(a.player.id, b.player.id)) {
    const front = (parts: Combatant[]) => [...new Set(parts)].slice(0, CRASH_CELLS);
    const partsHitA = front(touching.map((t) => t.partA));
    const partsHitB = front(touching.map((t) => t.partB));
    // Whoever flew into the other started it: a pirate drifting into a pilot
    // is no reason for the pirate to be angry.
    const intoB = -(a.player.movedVx * normal.x + a.player.movedVy * normal.y);
    const aStarted = intoB > closing / 2;
    const forA = onA.damage * ramming(partsHitB);
    const forB = onB.damage * ramming(partsHitA);
    // Flying into the derelict is an accident, as with a rock.
    crush(partsHitA, forA, isDerelict(b.player.id) ? undefined : b.player.id, !aStarted, state, ctx);
    crush(partsHitB, forB, a.player.id, aStarted, state, ctx);
  }

  const at = touching[0] ?? a.pose;
  for (const [ship, kick, sign] of [[a.player, onA.kick, 1], [b.player, onB.kick, -1]] as const) {
    ship.kickVx = normal.x * kick * sign;
    ship.kickVy = normal.y * kick * sign;
    reportCrash(ship, at, closing);
  }
}

/** How much harder these cells hit what they run into. */
function ramming(parts: Combatant[]): number {
  const armored = parts.filter((p) => isModule(p) && p.kind === "armor").length;
  return parts.length === 0 ? 1 : lerp(1, CRASH_ARMOR_DEALS, armored / parts.length);
}

/** Share a crash out over the cells that took it. What is left over from one
 *  that breaks goes on into the next. */
function crush(
  parts: Combatant[],
  total: number,
  attacker: string | undefined,
  provokes: boolean,
  state: ArenaState,
  ctx: SimContext,
) {
  let left = total;
  parts.forEach((part, i) => {
    const takes = isModule(part) && part.kind === "armor" ? CRASH_ARMOR_TAKES : 1;
    const dealt = left / (parts.length - i);
    const health = (part.hp + part.shield) / takes;
    damage(part, dealt * takes, attacker, ctx, state, provokes);
    left -= Math.min(dealt, health);
  });
}

/**
 * A ship ran into rock: one knock where it touched, by how fast it was going
 * into it. Sliding along or resting against one costs nothing. `sunk` is where
 * it would have ended up and `clear` where the rock left it.
 */
function hitRock(
  ship: Player,
  hull: Hull,
  sunk: { x: number; y: number },
  clear: { x: number; y: number },
  rocks: CircleObstacle[],
  state: ArenaState,
  ctx: SimContext,
) {
  const key = `${ship.id} rock`;
  if (ctx.crashedUntil.has(key)) return;
  const depth = Math.hypot(clear.x - sunk.x, clear.y - sunk.y);
  const speed = -(ship.movedVx * (clear.x - sunk.x) + ship.movedVy * (clear.y - sunk.y)) / depth;
  if (speed < CRASH_MIN_SPEED) return;
  ctx.crashedUntil.set(key, ctx.tickIndex + CRASH_AGAIN_TICKS);
  let hit: Combatant = ship;
  let deepest = -Infinity;
  let at = { x: ship.x, y: ship.y };
  for (const part of [ship, ...hull.modules]) {
    if (part.hp <= 0) continue;
    const p = isModule(part) ? cellToWorld({ ...sunk, rotation: ship.rotation }, part.gx, part.gy) : sunk;
    for (const r of rocks) {
      const d = Math.hypot(r.x - p.x, r.y - p.y);
      const overlap = contactRadiusOf(part) + r.radius - d;
      if (overlap <= deepest) continue;
      deepest = overlap;
      hit = part;
      at = { x: r.x + ((p.x - r.x) / d) * r.radius, y: r.y + ((p.y - r.y) / d) * r.radius };
    }
  }
  crush([hit], (speed - CRASH_MIN_SPEED / 2) * ROCK_DAMAGE_PER_SPEED, undefined, false, state, ctx);
  reportCrash(ship, at, speed);
}

/** Tell clients about it, for the sparks. */
function reportCrash(ship: Player, at: { x: number; y: number }, speed: number) {
  ship.crashCount = (ship.crashCount + 1) & 0xffff;
  ship.crashX = clamp(Math.round(at.x), 0, WORLD_WIDTH);
  ship.crashY = clamp(Math.round(at.y), 0, WORLD_HEIGHT);
  ship.crashSpeed = Math.min(0xffff, Math.round(speed));
}

function moveShips(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  separateShips(state, bodyRefs, ctx);
  for (const [sessionId, player] of state.players) {
    const ref = bodyRefs.get(sessionId);
    if (!ref || isDerelict(sessionId)) continue; // that one never moves
    const hull = hullOf(ctx, sessionId);
    const pos = bodyPosition(ref.body);
    if (player.hp > 0) {
      const rocks: CircleObstacle[] = [];
      const query = hull.radius * 2 + MAX_ASTEROID_RADIUS;
      ctx.grids.asteroids.forEachInRadius(pos.x, pos.y, query, (a) => {
        rocks.push({ x: a.x, y: a.y, radius: asteroidRadius(a.radius, a.hp, a.maxHp) });
      });
      const clear = resolveHull({ ...pos, rotation: player.rotation }, hull.modules, rocks);
      if (clear.x !== pos.x || clear.y !== pos.y) {
        hitRock(player, hull, pos, clear, rocks, state, ctx);
        setBodyPosition(ref.body, clear.x, clear.y);
        setBodyVelocity(ref.body, (clear.x - player.x) / TICK_DT, (clear.y - player.y) / TICK_DT);
        pos.x = clear.x;
        pos.y = clear.y;
      }
    }
    const x = clamp(pos.x, 0, WORLD_WIDTH);
    const y = clamp(pos.y, 0, WORLD_HEIGHT);
    player.movedVx = (x - player.x) / TICK_DT;
    player.movedVy = (y - player.y) / TICK_DT;
    player.x = x;
    player.y = y;
    // Rotation was already set in applyPlayerInputs.
    for (const m of hull.modules) positionModule(m, player);
  }
}

function readBackUnits(state: ArenaState, bodyRefs: Map<string, BodyRef>) {
  for (const [unitId, unit] of state.units) {
    if (unit.docked) continue;
    const ref = bodyRefs.get(unitId);
    if (!ref) continue;
    const pos = bodyPosition(ref.body);
    unit.x = clamp(pos.x, 0, WORLD_WIDTH);
    unit.y = clamp(pos.y, 0, WORLD_HEIGHT);

    // Facing: aim at target if we have one (resolved across players, units,
    // and asteroids — miners face their rock). Else fall back to velocity
    // direction. Else preserve last rotation so a parked unit doesn't snap
    // to 0 every tick.
    let aimX: number | null = null;
    let aimY: number | null = null;
    if (unit.targetId) {
      const t =
        lookupCombatant(state, unit.targetId) ??
        state.asteroids.get(unit.targetId);
      if (t) {
        aimX = t.x - pos.x;
        aimY = t.y - pos.y;
      }
    }
    if (aimX === null || (aimX === 0 && aimY === 0)) {
      const vel = bodyVelocity(ref.body);
      if (Math.hypot(vel.x, vel.y) > 5) {
        aimX = vel.x;
        aimY = vel.y;
      }
    }
    if (aimX !== null && aimY !== null && (aimX !== 0 || aimY !== 0)) {
      const desired = Math.atan2(aimY, aimX);
      const meta = UNIT_KIND_META[unit.kind];
      const rate = meta?.rotationRateRadPerSec;
      if (rate !== undefined) {
        // Turret-style: rotate toward desired at capped angular speed.
        const delta = shortestAngleDelta(unit.rotation, desired);
        const maxStep = rate * TICK_DT;
        unit.rotation += clamp(delta, -maxStep, maxStep);
      } else {
        unit.rotation = desired;
      }
    }
  }
}

/**
 * Drain Rapier's contact events from the just-stepped world. We only care
 * about `started` (contact begin):
 *   - Wall contact → instakill the combatant (drain shield, zero HP).
 *   - Asteroid contact → static rock takes nothing; the moving combatant
 *     eats damage scaled to its impact speed.
 *   - Cross-team combatant contact → both sides take damage scaled by
 *     their RELATIVE speed (head-on collisions hurt more than glancing taps).
 *
 * Mining is handled per-tick by `mineAsteroids` (proximity-based) — asteroid
 * contact events are purely for impact damage now.
 *
 * Rapier's solver pushes overlapping bodies apart, so sustained pressure
 * produces repeated begin events as they re-contact, throttling damage.
 */
function resolveCollisions(
  state: ArenaState,
  phys: PhysicsWorld,
  bodyRefs: Map<string, BodyRef>,
  ctx: SimContext,
) {
  const { lastAttackerByVictim } = ctx;
  drainContacts(phys, (idA, idB, started) => {
    if (!started) return;
    const aIsWall = idA === WALL_ENTITY_ID;
    const bIsWall = idB === WALL_ENTITY_ID;
    if (aIsWall && bIsWall) return;
    if (aIsWall || bIsWall) {
      const victim = lookupCombatant(state, aIsWall ? idB : idA);
      // Whatever touches the edge is destroyed: a drone, one module, or the
      // whole ship if it's the core. Spawn protection covers all of it.
      if (victim && victim.hp > 0 && !isProtected(state, victim)) {
        victim.shield = 0;
        victim.hp = 0;
        // The wall is environmental: no attacker, so no bounty or kill.
        lastAttackerByVictim.delete(victim.id);
      }
      return;
    }

    // Asteroid contact: rock takes no damage, but the moving combatant
    // does, scaled by its own impact speed.
    const aIsAsteroid = state.asteroids.has(idA);
    const bIsAsteroid = state.asteroids.has(idB);
    if (aIsAsteroid && bIsAsteroid) return;
    if (aIsAsteroid || bIsAsteroid) {
      // Drones work in between the chunks of salvage, and bump them all the time.
      if (state.asteroids.get(aIsAsteroid ? idA : idB)?.salvage) return;
      const victim = lookupCombatant(state, aIsAsteroid ? idB : idA);
      if (!victim || victim.hp <= 0) return;
      if (!isUnit(victim)) return; // ships: see hitRock
      const ref = bodyRefs.get(victim.id);
      if (!ref) return;
      const v = bodyVelocity(ref.body);
      const speed = Math.hypot(v.x, v.y);
      applyDamage(victim, impactDamage(speed));
      return;
    }

    const a = lookupCombatant(state, idA);
    const b = lookupCombatant(state, idB);
    if (!a || !b) return;
    if (!mayAttack(state, teamOf(a), teamOf(b)) && !mayAttack(state, teamOf(b), teamOf(a))) return;
    // Two ships: `separateShips` saw to that, once for the whole hull.
    if (!isUnit(a) && !isUnit(b)) return;
    if (a.hp <= 0 || b.hp <= 0) return;
    // Orphans (wreckage swarm) are inert — bodies still bump physically
    // (Rapier already resolved separation), but no damage is exchanged.
    if (isInert(a) || isInert(b)) return;
    // Working around the derelict, drones brush against it all the time.
    if ((isDerelict(teamOf(a)) && b.kind !== "rammer") || (isDerelict(teamOf(b)) && a.kind !== "rammer")) return;
    const refA = bodyRefs.get(a.id);
    const refB = bodyRefs.get(b.id);
    if (!refA || !refB) return;
    const va = bodyVelocity(refA.body);
    const vb = bodyVelocity(refB.body);
    const relSpeed = Math.hypot(va.x - vb.x, va.y - vb.y);
    const dmg = impactDamage(relSpeed);
    damage(a, dmg, teamOf(b), ctx, state);
    damage(b, dmg, teamOf(a), ctx, state);
    // Rammers carry a payload — any cross-team contact detonates them. The
    // existing `runExplosions` pass picks up the dead rammer this same tick
    // and applies its `explodeRadius`/`explodeDamage` AOE (with chain
    // reactions). The client visual auto-fires from the death event.
    if (isUnit(a) && a.kind === "rammer") {
      a.shield = 0;
      a.hp = 0;
    }
    if (isUnit(b) && b.kind === "rammer") {
      b.shield = 0;
      b.hp = 0;
    }
    // Cross-team contact: each combatant's attacker is the other side's team.
    if (isPlayer(a)) lastAttackerByVictim.set(a.id, teamOf(b));
    if (isPlayer(b)) lastAttackerByVictim.set(b.id, teamOf(a));
  });
}

/**
 * Apply damage and credit the kill: any player victim records `attackerId`
 * as their most-recent attacker so cullAndRespawn can pay the bounty.
 * Non-player victims (units, modules) skip attribution since they
 * don't pay bounties.
 */
function damage(
  victim: Combatant,
  amount: number,
  attackerId: string | undefined,
  ctx: SimContext,
  state: ArenaState,
  /** Whether a pirate takes it personally. */
  provokes = true,
) {
  // Spawn invulnerability — fresh / just-respawned ships fully ignore
  // incoming damage for SPAWN_INVULN_MS. We also skip attribution so a
  // hit that landed during invuln doesn't queue up a stale "killed by"
  // record for the next time they actually die.
  if (isProtected(state, victim)) return;
  applyDamage(victim, amount * (1 - armorBonus(victim, ctx)));
  if (attackerId && !isUnit(victim)) ctx.underFireUntil.set(teamOf(victim), ctx.tickIndex + UNDER_FIRE_TICKS);
  if (attackerId && provokes) provoke(state, ctx, teamOf(victim), attackerId);
  // Players track for the kill toast, modules for the kill bounty.
  if (attackerId && (isPlayer(victim) || isModule(victim))) {
    ctx.lastAttackerByVictim.set(victim.id, attackerId);
  }
}

/** The share of a hit that a Bastion core near this part of the ship takes. */
function armorBonus(victim: Combatant, ctx: SimContext): number {
  if (isUnit(victim)) return 0;
  const at = isModule(victim) ? victim : { gx: 0, gy: 0 };
  return coreBonus(hullOf(ctx, teamOf(victim)).modules, "bastion", at);
}

/** Spawn protection covers a ship's modules along with its core. */
function isProtected(state: ArenaState, c: Combatant): boolean {
  const ship = isModule(c) ? state.players.get(c.ownerId) : c;
  return ship !== undefined && isInvulnerable(ship, state.serverTime);
}

/** Map an impact speed to HP damage, clamped between MIN and MAX. */
function impactDamage(speed: number): number {
  const raw = speed * COLLISION_DAMAGE_PER_SPEED;
  if (raw < COLLISION_DAMAGE_MIN) return COLLISION_DAMAGE_MIN;
  if (raw > COLLISION_DAMAGE_MAX) return COLLISION_DAMAGE_MAX;
  return raw;
}

/**
 * Per-tick mining pass. Each live miner whose target asteroid is within
 * mining reach drains `miningDps * TICK_DT` from that asteroid's HP and
 * tags `lastHitBy` with its owner. Contributions from concurrent miners
 * add linearly (each one applies its own slice every tick); the player
 * whose miner lands the killing tick takes the reward.
 *
 * "Reach" is the sum of the unit's contactRadius, the asteroid's radius,
 * and the kind's `miningReach` slack — so a drone parked just outside its
 * physical contact still chips the rock without needing to bounce.
 */
/**
 * Per-tick ranged-ability pass. Decrements every unit's `cooldown` clock;
 * for kinds with `abilityRange + abilityDamage` configured, fires once the
 * cooldown is ready and a live target is in range. Damage is applied via
 * `applyDamage` (drains shield first), and the cooldown jumps back to
 * `abilityCooldownSeconds` — the client treats that rising edge as a fire
 * event and renders a beam visual.
 */
function runUnitAbilities(state: ArenaState, ctx: SimContext) {
  for (const unit of state.units.values()) {
    let cooldown = ctx.unitCooldownById.get(unit.id) ?? 0;
    if (cooldown > 0) {
      cooldown = Math.max(0, cooldown - TICK_DT);
      ctx.unitCooldownById.set(unit.id, cooldown);
    }
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    const meta = UNIT_KIND_META[unit.kind];
    if (!meta) continue;
    const dmg = meta.abilityDamage ?? 0;
    const range = meta.abilityRange ?? 0;
    const cd = meta.abilityCooldownSeconds ?? 0;
    if (dmg <= 0 || range <= 0 || cd <= 0) continue;
    if (cooldown > 0) continue;
    if (!unit.targetId) continue;
    const target = lookupCombatant(state, unit.targetId);
    if (!target || target.hp <= 0) continue;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    if (dx * dx + dy * dy > range * range) continue;
    // Bullets take a moment to get there: aim at where the target will be.
    const at = meta.projectileSpeed ? leadPoint(unit, target, meta.projectileSpeed, state) : target;
    // Never through its own ship: it waits until it has flown clear.
    if (ownShipInTheWay(unit, at, state, ctx)) continue;

    if (meta.projectileSpeed && meta.projectileSpeed > 0) {
      const ownerColor = state.players.get(unit.ownerId)?.color ?? "#ffffff";
      spawnProjectile(
        state,
        ctx,
        { x: unit.x, y: unit.y, ownerId: unit.ownerId, color: ownerColor },
        at.x,
        at.y,
        meta.projectileSpeed,
        dmg,
        range,
      );
    } else {
      // Hitscan kinds with a turret-style aim delay can only fire when their
      // current rotation lines up with the target — otherwise the visual beam
      // would emerge from the side of the body. Cooldown stays at 0 so the
      // shot fires the instant the barrel finishes swinging into position.
      if (meta.rotationRateRadPerSec !== undefined) {
        const aimAngle = Math.atan2(dy, dx);
        if (Math.abs(shortestAngleDelta(unit.rotation, aimAngle)) > FIRE_ALIGNMENT_TOLERANCE) {
          continue;
        }
      }
      damage(lineOfFire(unit, target, state, ctx), dmg, unit.ownerId, ctx, state);
    }
    ctx.unitCooldownById.set(unit.id, cd);
    // Wrap to keep uint16 range; client only watches for "value increased"
    // so the rollover boundary doesn't matter.
    unit.fireCount = (unit.fireCount + 1) & 0xffff;
  }
}

/** What an instant shot at `target` really hits: the first live cell of the
 *  target's ship that is in the way, or the target itself. */
function lineOfFire(from: { x: number; y: number }, target: Combatant, state: ArenaState, ctx: SimContext): Combatant {
  const ship = state.players.get(teamOf(target));
  if (!ship || ship.hp <= 0) return target;
  const live = hullOf(ctx, ship.id).modules.filter((m) => m.hp > 0);
  const hit = firstCellHit(ship, live, from, target);
  return hit ? (hit.cell ?? ship) : target;
}

/** Where to aim a shot of this speed at something on a moving ship. */
function leadPoint(
  from: { x: number; y: number },
  target: Combatant,
  speed: number,
  state: ArenaState,
): { x: number; y: number } {
  const ship = isUnit(target) ? undefined : state.players.get(teamOf(target));
  if (!ship) return target;
  const flight = Math.hypot(target.x - from.x, target.y - from.y) / speed;
  return { x: target.x + ship.movedVx * flight, y: target.y + ship.movedVy * flight };
}

/** Whether a drone's shot at `target` would have to go through its own ship. */
function ownShipInTheWay(unit: Unit, target: { x: number; y: number }, state: ArenaState, ctx: SimContext): boolean {
  const ship = state.players.get(unit.ownerId);
  if (!ship || ship.hp <= 0) return false;
  return firstCellHit(ship, hullOf(ctx, ship.id).modules.filter((m) => m.hp > 0), unit, target) !== null;
}

/** Hitscan kinds with `rotationRateRadPerSec` only fire when their facing is
 *  within this many radians (~8.6°) of the target direction. */
const FIRE_ALIGNMENT_TOLERANCE = 0.15;

/**
 * Construction. An unfinished module (completesAt > 0) gains HP at the
 * rate that takes it from MODULE_BUILD_START_HP_FRAC to full over its
 * build time; damage taken along the way stays taken. At completesAt it is
 * finished: it starts working and adds its supply to the owner's cap.
 */
function advanceConstruction(state: ArenaState) {
  const now = state.serverTime;
  for (const s of state.modules.values()) {
    if (s.hp <= 0) continue;
    if (s.upgradesAt > 0 && now >= s.upgradesAt) setModuleLevel(s, moduleLevel(s) + 1);
    if (s.completesAt <= 0) continue;
    const meta = MODULE_KIND_META[s.kind];
    if (meta && meta.buildSeconds > 0) {
      const perTick = (s.maxHp * (1 - MODULE_BUILD_START_HP_FRAC) * TICK_DT) / meta.buildSeconds;
      s.hp = Math.min(s.maxHp, s.hp + perTick);
      // Rounding leaves an undamaged module a sliver short of full.
      if (now >= s.completesAt && s.maxHp - s.hp < perTick * 2) s.hp = s.maxHp;
    }
    if (!meta || meta.buildSeconds <= 0 || now >= s.completesAt) completeModule(state, s);
  }
}

/** Raise a module to `level`: the HP it gains comes on top of what it has. */
export function setModuleLevel(m: Module, level: number) {
  const maxHp = moduleMaxHp(m.kind, level);
  m.hp += maxHp - m.maxHp;
  m.maxHp = maxHp;
  m.level = level;
  m.upgradesAt = 0;
}

/** Pay for the next level of one of `id`'s modules. */
export function upgradeModule(state: ArenaState, id: string, moduleId: string): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !m || m.ownerId !== id || m.hp <= 0) return false;
  const price = upgradeCost(m);
  if (price === null || m.completesAt > 0 || m.upgradesAt > 0 || ship.credits < price) return false;
  ship.credits -= price;
  ship.invested += price;
  m.upgradesAt = state.serverTime + upgradeSeconds(m) * 1000;
  return true;
}

function completeModule(state: ArenaState, s: Module) {
  s.completesAt = 0;
  const meta = MODULE_KIND_META[s.kind];
  if (s.core) s.level = 1;
  if (!meta || meta.supplyContribution <= 0) return;
  const owner = state.players.get(s.ownerId);
  if (owner) owner.supplyCap += meta.supplyContribution;
}

/**
 * Per-tick combat-module pass. Each module with `abilityRange +
 * abilityDamage + abilityCooldownSeconds` set acquires the nearest enemy
 * combatant in range that its own hull doesn't hide from it (sticky to a small over-range so it doesn't twitch
 * between targets), faces it, and fires when the cooldown clears. Same
 * cooldown-rising-edge wire signal as units — the client renders a beam
 * from the module's position to the target.
 */
function runModuleAbilities(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    let cooldown = ctx.moduleCooldownById.get(s.id) ?? 0;
    if (cooldown > 0) {
      cooldown = Math.max(0, cooldown - TICK_DT);
      ctx.moduleCooldownById.set(s.id, cooldown);
    }
    if (s.hp <= 0 || s.completesAt > 0 || isDerelict(s.ownerId)) continue;
    const meta = MODULE_KIND_META[s.kind];
    if (!meta) continue;
    const dmg = (meta.abilityDamage ?? 0) * modulePower(s);
    const range = meta.abilityRange ?? 0;
    const cd = (meta.abilityCooldownSeconds ?? 0) / (1 + coreBonus(hullOf(ctx, s.ownerId).modules, "fury", s));
    if (dmg <= 0 || range <= 0 || cd <= 0) continue;
    if (meta.shellSpeed) {
      if (cooldown > 0) continue;
      const aim = targetAhead(state, ctx, s, range, meta.fireArc ?? 0, meta.shellSpeed);
      if (!aim) continue;
      const muzzle = {
        x: s.x + Math.cos(aim.angle) * MODULE_RADIUS,
        y: s.y + Math.sin(aim.angle) * MODULE_RADIUS,
        ownerId: s.ownerId,
        color: s.color,
      };
      spawnProjectile(state, ctx, muzzle, aim.x, aim.y, meta.shellSpeed, dmg, range);
      ctx.moduleCooldownById.set(s.id, cd);
      s.fireCount = (s.fireCount + 1) & 0xffff;
      continue;
    }

    const ship = state.players.get(s.ownerId);
    if (!ship) continue;
    let shadows: Shadow[] | null = null;
    const inView = (c: Combatant) => {
      shadows ??= gunShadows(s, hullOf(ctx, s.ownerId));
      return !isShadowed(shadows, Math.atan2(c.y - s.y, c.x - s.x) - ship.rotation);
    };
    // The ship it was ordered onto comes first: the very part, or failing that
    // whatever of the ship is nearest.
    const ordered = ship.focusTargetId ? lookupCombatant(state, ship.focusTargetId) : undefined;
    let target: Combatant | null = null;
    // Taking the derelict apart can wait while there is an enemy about.
    const salvaging = ordered !== null && ordered !== undefined && isDerelict(teamOf(ordered));
    if (salvaging) {
      target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, (c) => !isDerelict(teamOf(c)) && inView(c));
    }
    if (!target && ordered && !areAllies(teamOf(ordered), s.ownerId)) {
      const near = ordered.hp > 0 && !isInert(ordered) && Math.hypot(ordered.x - s.x, ordered.y - s.y) <= range;
      if (near && inView(ordered)) target = ordered;
      else {
        const team = teamOf(ordered);
        target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, (c) => teamOf(c) === team && inView(c));
      }
    }
    if (!target && s.targetId) {
      const held = lookupCombatant(state, s.targetId);
      if (
        held &&
        held.hp > 0 &&
        !isInert(held) &&
        mayAttack(state, s.ownerId, teamOf(held)) &&
        Math.hypot(held.x - s.x, held.y - s.y) <= range * 1.1 &&
        inView(held)
      ) {
        target = held;
      }
    }
    if (!target) {
      target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, inView);
    }
    s.targetId = target ? target.id : "";

    if (target) {
      s.rotation = Math.atan2(target.y - s.y, target.x - s.x);
    }

    if (cooldown > 0) continue;
    if (!target) continue;
    const dx = target.x - s.x;
    const dy = target.y - s.y;
    if (dx * dx + dy * dy > range * range) continue;
    const hit = lineOfFire(s, target, state, ctx);
    damage(hit, dmg, s.ownerId, ctx, state);
    if (isUnit(hit) && meta.burstRadius) burst(hit, meta.burstRadius, dmg * BURST_SHARE, s.ownerId, state, ctx);
    ctx.moduleCooldownById.set(s.id, cd);
    s.fireCount = (s.fireCount + 1) & 0xffff;
  }
}

/** A turret's shot goes off among drones: those close to the one it hit are
 *  hurt too. It is what a few guns have against a big swarm. */
function burst(at: Unit, radius: number, amount: number, attackerId: string, state: ArenaState, ctx: SimContext) {
  ctx.grids.combatants.forEachOtherTeamInRadius(attackerId, at.x, at.y, radius, (c) => {
    if (c === at || !isUnit(c) || c.hp <= 0 || isInert(c) || !mayAttack(state, attackerId, c.ownerId)) return;
    if (Math.hypot(c.x - at.x, c.y - at.y) <= radius) damage(c, amount, attackerId, ctx, state);
  });
}

/** What a gun fixed to the hull should shoot at: the nearest enemy inside its
 *  arc off the bow with none of the hull in the way, ships before drones. */
function targetAhead(
  state: ArenaState,
  ctx: SimContext,
  gun: Module,
  range: number,
  arc: number,
  shellSpeed: number,
): { x: number; y: number; angle: number } | null {
  const ship = state.players.get(gun.ownerId);
  if (!ship) return null;
  const shadows = gunShadows(gun, hullOf(ctx, ship.id));
  let best: { x: number; y: number; angle: number } | null = null;
  let bestScore = Infinity;
  const ordered = ship.focusTargetId ? lookupCombatant(state, ship.focusTargetId) : undefined;
  const orderedTeam = ordered ? teamOf(ordered) : "";
  ctx.grids.combatants.forEachOtherTeamInRadius(gun.ownerId, gun.x, gun.y, range, (c) => {
    if (c.hp <= 0 || isInert(c) || !mayAttack(state, gun.ownerId, teamOf(c))) return;
    const d = Math.hypot(c.x - gun.x, c.y - gun.y);
    if (d > range) return;
    // Lead a moving ship: shells take most of a second to cross the range.
    const team = isPlayer(c) || isModule(c) ? state.players.get(teamOf(c)) : undefined;
    const { x, y } = leadPoint(gun, c, shellSpeed, state);
    const angle = Math.atan2(y - gun.y, x - gun.x);
    const offBow = shortestAngleDelta(ship.rotation, angle);
    if (Math.abs(offBow) > arc || isShadowed(shadows, offBow)) return;
    // The derelict comes last even when ordered: it doesn't shoot back.
    const score = isDerelict(teamOf(c)) ? d + range * 3 : d + (team ? 0 : range) - (teamOf(c) === orderedTeam ? range * 2 : 0);
    if (score >= bestScore) return;
    bestScore = score;
    best = { x, y, angle };
  });
  return best;
}

/** Build a projectile aimed from the unit's current position toward (tx, ty). */
function spawnProjectile(
  state: ArenaState,
  ctx: SimContext,
  unit: { x: number; y: number; ownerId: string; color: string },
  tx: number,
  ty: number,
  speed: number,
  damage: number,
  range: number,
) {
  // Hard cap on simultaneous projectiles. Drops the shot under sustained
  // gunner spam so the snapshot stream doesn't blow out — the firing unit's
  // cooldown still resets in the caller, so the next attempt fires once a
  // slot frees up.
  if (state.projectiles.size >= MAX_PROJECTILES_PER_ROOM) return;
  const dx = tx - unit.x;
  const dy = ty - unit.y;
  const dist = Math.hypot(dx, dy) || 1;
  const inv = 1 / dist;
  const p = new Projectile();
  p.id = ctx.allocProjectileId();
  p.ownerId = unit.ownerId;
  p.team = unit.ownerId;
  p.color = unit.color;
  p.x = Math.round(unit.x);
  p.y = Math.round(unit.y);
  p.vx = Math.round(dx * inv * speed);
  p.vy = Math.round(dy * inv * speed);
  p.damage = damage;
  // Lifetime = travel time at max range, plus a small grace so a shot fired
  // exactly at max range still has time to land before expiring mid-flight.
  p.expiresAt = state.serverTime + (range / speed) * 1000 + PROJECTILE_LIFETIME_GRACE_MS;
  state.projectiles.set(p.id, p);
}

/**
 * Detonate any unit that hit 0 HP this tick, dealing AOE damage to enemies
 * within `meta.explodeRadius`. Chains: a kill from this pass that produces
 * a fresh dead unit triggers another sweep, so a stack of rammers can
 * cascade. Bounded by the unit count (each unit explodes at most once per
 * tick — tracked by an `exploded` set) so the loop always terminates.
 *
 * Friendly units are skipped — your own swarm doesn't kill itself when
 * one of your rammers pops.
 */
function runExplosions(state: ArenaState, ctx: SimContext) {
  const exploded = new Set<string>();
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const unit of state.units.values()) {
      if (unit.hp > 0) continue;
      if (exploded.has(unit.id)) continue;
      exploded.add(unit.id);
      const meta = UNIT_KIND_META[unit.kind];
      const radius = meta?.explodeRadius ?? 0;
      const dmg = meta?.explodeDamage ?? 0;
      if (radius <= 0 || dmg <= 0) continue;
      const radSq = radius * radius;
      const team = teamOf(unit);
      const cellsByShip = new Map<string, { c: Combatant; d2: number }[]>();
      ctx.grids.combatants.forEachOtherTeamInRadius(team, unit.x, unit.y, radius, (c) => {
        if (c.id === unit.id) return;
        if (c.hp <= 0) return;
        if (!mayAttack(state, team, teamOf(c))) return;
        if (isInert(c)) return;
        const dx = c.x - unit.x;
        const dy = c.y - unit.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > radSq) return;
        if (isUnit(c)) {
          damage(c, dmg, unit.ownerId, ctx, state);
          return;
        }
        const cells = cellsByShip.get(teamOf(c));
        if (cells) cells.push({ c, d2 });
        else cellsByShip.set(teamOf(c), [{ c, d2 }]);
      });
      for (const cells of cellsByShip.values()) {
        // Cells shelter what is behind them from a blast as they do from a shot.
        const exposed = cells.filter(({ c }) => lineOfFire(unit, c, state, ctx) === c);
        exposed.sort((a, b) => a.d2 - b.d2);
        for (const { c } of exposed.slice(0, MAX_CELLS_PER_BLAST)) damage(c, dmg, unit.ownerId, ctx, state);
      }
      progressed = true;
    }
  }
}

/**
 * Per-tick projectile pass. Advance by velocity, check overlap with any
 * non-friendly Combatant, and remove on hit / expiry / out-of-bounds.
 * Damage attribution flows through `lastAttackerByVictim` so a projectile
 * kill awards bounty to the firing unit's owner.
 */
/** Largest contact radius of any combatant, so a projectile's grid query
 *  (centered on the projectile) reaches every body it could overlap. */
const MAX_CONTACT_RADIUS = Math.max(
  PLAYER_CONTACT_RADIUS,
  ...Object.values(UNIT_KIND_META).map((m) => m.contactRadius),
  MODULE_RADIUS,
);
const PROJECTILE_HIT_QUERY_RADIUS = MAX_CONTACT_RADIUS + PROJECTILE_RADIUS;

function stepProjectiles(state: ArenaState, ctx: SimContext) {
  if (state.projectiles.size === 0) return;
  const now = state.serverTime;
  const removed: string[] = [];
  for (const [id, p] of state.projectiles) {
    if (now >= p.expiresAt) {
      removed.push(id);
      continue;
    }
    // Schema-bound x,y are int16 — round on update so projectiles only
    // dirty the schema field when their position visibly moves (every tick
    // for fast bullets, but no spurious sub-unit oscillation).
    p.x = Math.round(p.x + p.vx * TICK_DT);
    p.y = Math.round(p.y + p.vy * TICK_DT);
    if (p.x < 0 || p.x > WORLD_WIDTH || p.y < 0 || p.y > WORLD_HEIGHT) {
      removed.push(id);
      continue;
    }
    // Several cells of one hull can be in reach: hit the one nearest to where
    // the shot came from, not whichever the grid lists first.
    const fromX = p.x - p.vx * TICK_DT;
    const fromY = p.y - p.vy * TICK_DT;
    let victim = null as Combatant | null;
    let victimD2 = Infinity;
    ctx.grids.combatants.forEachOtherTeamInRadius(p.team, p.x, p.y, PROJECTILE_HIT_QUERY_RADIUS, (c) => {
      if (c.hp <= 0) return;
      if (!mayAttack(state, p.team, teamOf(c))) return;
      if (isInert(c)) return;
      const r = contactRadiusOf(c) + PROJECTILE_RADIUS;
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      if (dx * dx + dy * dy > r * r) return;
      const d2 = (c.x - fromX) ** 2 + (c.y - fromY) ** 2;
      if (d2 >= victimD2) return;
      victimD2 = d2;
      victim = c;
    });
    if (victim) {
      damage(victim, p.damage, p.ownerId, ctx, state);
      removed.push(id);
    }
  }
  for (const id of removed) state.projectiles.delete(id);
}

/**
 * Shield aura pass. Each shielder (any unit kind with
 * `shieldGrant + shieldRegenPerSec + shieldRange` set) raises every friendly
 * combatant in range up to its `shieldGrant` cap, then refills shield by
 * `shieldRegenPerSec` for the ticks since its last pass (it runs one tick in
 * AURA_PERIOD_TICKS). The maxShield bump is sticky — once a
 * shielder visits, the ally retains the higher cap; only the active refill
 * stops when they're out of range. Multiple shielders raise the cap to the
 * highest grant present (not additive) but stack their regen rates.
 */
/** Each shielder projects its aura one tick in this many (staggered by
 *  slot), granting that many ticks of regen at once. Same average regen; a
 *  swarm with dozens of shielders scans its neighbors a third as often. */
const AURA_PERIOD_TICKS = 3;

function runShieldAuras(state: ArenaState, ctx: SimContext) {
  for (const shielder of state.units.values()) {
    if (shielder.hp <= 0) continue;
    if (isInert(shielder)) continue;
    if ((ctx.tickIndex + shielder.slotIndex) % AURA_PERIOD_TICKS !== 0) continue;
    const meta = UNIT_KIND_META[shielder.kind];
    const range = meta?.shieldRange ?? 0;
    const grant = meta?.shieldGrant ?? 0;
    const regen = meta?.shieldRegenPerSec ?? 0;
    if (range <= 0 || grant <= 0 || regen <= 0) continue;
    const radSq = range * range;
    const team = teamOf(shielder);
    ctx.grids.combatants.forEachSameTeamInRadius(team, shielder.x, shielder.y, range, (c) => {
      if (c.hp <= 0) return;
      if (teamOf(c) !== team) return;
      const dx = c.x - shielder.x;
      const dy = c.y - shielder.y;
      if (dx * dx + dy * dy > radSq) return;
      if (c.maxShield < grant) c.maxShield = grant;
      if (c.shield < c.maxShield) {
        c.shield = Math.min(c.maxShield, c.shield + regen * TICK_DT * AURA_PERIOD_TICKS);
      }
    });
  }
}

/** Fill the shields around every generator on a ship that isn't being hit. */
function runShieldGenerators(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    const capacity = (MODULE_KIND_META[s.kind]?.shieldCapacity ?? 0) * modulePower(s);
    if (capacity <= 0 || s.hp <= 0 || s.completesAt > 0) continue;
    if (ctx.tickIndex < (ctx.underFireUntil.get(s.ownerId) ?? 0)) continue;
    const ship = state.players.get(s.ownerId);
    if (!ship || ship.hp <= 0) continue;
    const fill = (c: Combatant) => {
      if (c.maxShield < capacity) c.maxShield = capacity;
      if (c.shield < capacity) c.shield = Math.min(capacity, c.shield + (capacity / SHIELD_FILL_SECONDS) * TICK_DT);
    };
    if (Math.hypot(s.gx, s.gy) <= SHIELD_REACH) fill(ship);
    for (const m of hullOf(ctx, s.ownerId).modules) {
      if (m.hp > 0 && m.completesAt <= 0 && Math.hypot(m.gx - s.gx, m.gy - s.gy) <= SHIELD_REACH) fill(m);
    }
  }
}

/** How well something heals right now: badly, for a ship under fire. */
function healingShare(c: Combatant, ctx: SimContext): number {
  if (isUnit(c)) return 1;
  return ctx.tickIndex < (ctx.underFireUntil.get(teamOf(c)) ?? 0) ? UNDER_FIRE_HEALING : 1;
}

/** Heal something by up to `amount`. Work on a pilot's modules is paid for as
 *  it goes, and stops when the minerals run out. The core and drones are free,
 *  so nobody is stuck for lack of them, and so are pirates. */
function mend(state: ArenaState, ctx: SimContext, c: Combatant, amount: number) {
  const hp = Math.min(c.maxHp - c.hp, amount * healingShare(c, ctx));
  if (hp <= 0) return;
  if (isModule(c) && c.completesAt <= 0 && !isPirate(c.ownerId)) {
    const owner = state.players.get(c.ownerId);
    if (!owner || owner.credits < 1) return;
    let owed = (ctx.repairDebt.get(owner.id) ?? 0) + repairCost(c, hp);
    if (owed >= 1) {
      const due = Math.min(owner.credits, Math.floor(owed));
      owner.credits -= due;
      owed -= due;
    }
    ctx.repairDebt.set(owner.id, owed);
  }
  c.hp += hp;
}

/**
 * Per-tick medbay heal aura. For every module with `healHps + healRange`
 * set, restore that HPS to every friendly Combatant (player ship, unit,
 * module) within range. Uses the spatial grid for the candidate scan
 * so the inner cost is local-density × #medbays. Heals stack with repair
 * drones on the same target — both share the standard `c.hp += amount`
 * path with maxHp clamp.
 */
function runMedbays(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    if (s.hp <= 0 || s.completesAt > 0) continue;
    const meta = MODULE_KIND_META[s.kind];
    const hps = meta?.healHps ?? 0;
    const range = meta?.healRange ?? 0;
    if (hps <= 0 || range <= 0) continue;
    const heal = hps * modulePower(s) * TICK_DT;
    const team = s.ownerId;
    const radSq = range * range;
    ctx.grids.combatants.forEachSameTeamInRadius(team, s.x, s.y, range, (c) => {
      if (c.hp <= 0) return;
      if (c.hp >= c.maxHp) return;
      if (teamOf(c) !== team) return;
      const dx = c.x - s.x;
      const dy = c.y - s.y;
      if (dx * dx + dy * dy > radSq) return;
      mend(state, ctx, c, heal);
    });
  }
}

/**
 * Per-tick repair pass. For every unit with `repairHps + repairRange` set
 * and a friendly target in range, restore `repairHps * TICK_DT` HP capped
 * at maxHp. Multiple repair drones on one target stack linearly. Includes
 * modules — `lookupCombatant` walks players + units + modules so
 * walls / supplies / bases damaged in a fight can be patched up by the
 * same drone that heals units.
 */
function runRepairs(state: ArenaState, ctx: SimContext) {
  for (const unit of state.units.values()) {
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    if (!unit.targetId) continue;
    const meta = UNIT_KIND_META[unit.kind];
    const hps = meta?.repairHps ?? 0;
    const range = meta?.repairRange ?? 0;
    if (hps <= 0 || range <= 0) continue;
    const target = lookupCombatant(state, unit.targetId);
    if (!target) continue;
    if (target.hp <= 0 || target.hp >= target.maxHp) continue;
    if (teamOf(target) !== teamOf(unit)) continue;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    if (dx * dx + dy * dy > range * range) continue;
    mend(state, ctx, target, hps * TICK_DT);
  }
}

/**
 * Per-tick mining + income drip. Each miner attached to its target asteroid
 * (within reach) drains `dps * TICK_DT` HP and accrues
 * `damage * CREDITS_PER_ASTEROID_HP` fractional credits to the owner. The
 * room flushes integer parts of `creditAccrual` into player.credits each
 * tick — income is smooth and continuous, not gated on rock destruction.
 * Player ships also mine (weaker DPS) so a starting player without miners
 * can bootstrap an economy by parking on a rock.
 */
/** Largest asteroid tier, for grid queries around a hull. */
const MAX_ASTEROID_RADIUS = Math.max(...ASTEROID_TIERS.map((t) => t.radius));

/** Asteroids that lost HP this tick; their colliders are resized after. */
const minedThisTick = new Set<Asteroid>();
/** Collider resizes smaller than this are skipped (world units). */
const ASTEROID_RESIZE_STEP = 0.25;

function mineAsteroids(
  state: ArenaState,
  ctx: SimContext,
  phys: PhysicsWorld,
  bodyRefs: Map<string, BodyRef>,
) {
  minedThisTick.clear();
  mineWithUnits(state);
  mineWithShips(state, ctx);
  // A mined rock shrinks: keep its collider at the size clients draw it.
  for (const asteroid of minedThisTick) {
    const ref = bodyRefs.get(asteroid.id);
    if (!ref) continue;
    const collider = phys.world.getCollider(ref.colliderHandle);
    const radius = asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp);
    if (Math.abs(collider.radius() - radius) >= ASTEROID_RESIZE_STEP) collider.setRadius(radius);
  }
}

function mineWithUnits(state: ArenaState) {
  for (const unit of state.units.values()) {
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    if (!unit.targetId) continue;
    const meta = UNIT_KIND_META[unit.kind];
    const dps = meta?.miningDps ?? 0;
    if (dps <= 0) continue;
    const asteroid = state.asteroids.get(unit.targetId);
    if (!asteroid || asteroid.hp <= 0) continue;
    const reach =
      meta!.contactRadius +
      asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp) +
      (meta!.miningReach ?? 0);
    const dx = asteroid.x - unit.x;
    const dy = asteroid.y - unit.y;
    if (dx * dx + dy * dy > reach * reach) continue;
    // Only as much as still fits aboard. A full one goes home (carrier.ts).
    const room = ((meta!.cargo ?? 0) - unit.hold) / CREDITS_PER_ASTEROID_HP;
    const damage = Math.min(asteroid.hp, dps * (asteroid.salvage ? SALVAGE_LOADING : 1) * TICK_DT, room);
    if (damage <= 0) continue;
    asteroid.hp = Math.max(0, asteroid.hp - damage);
    asteroid.lastHitBy = unit.ownerId;
    minedThisTick.add(asteroid);
    load(unit, unit.hold + damage * CREDITS_PER_ASTEROID_HP);
  }
}

/** A ship mines with any part of its hull that touches a rock. */
function mineWithShips(state: ArenaState, ctx: SimContext) {
  const { creditAccrual, grids } = ctx;
  if (PLAYER_MINING_DPS <= 0) return;
  for (const [sessionId, player] of state.players) {
    if (player.hp <= 0) continue;
    const hull = hullOf(ctx, sessionId);
    const query = hull.radius + MAX_ASTEROID_RADIUS + PLAYER_MINING_REACH;
    grids.asteroids.forEachInRadius(player.x, player.y, query, (asteroid) => {
      if (asteroid.hp <= 0 || asteroid.salvage) return;
      const reach = asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp) + PLAYER_MINING_REACH;
      if (!hullReaches(player, hull.modules, asteroid.x, asteroid.y, reach)) return;
      const damage = Math.min(asteroid.hp, PLAYER_MINING_DPS * TICK_DT);
      asteroid.hp = Math.max(0, asteroid.hp - damage);
      asteroid.lastHitBy = sessionId;
      minedThisTick.add(asteroid);
      const prev = creditAccrual.get(sessionId) ?? 0;
      creditAccrual.set(sessionId, prev + damage * CREDITS_PER_ASTEROID_HP * (1 + coreBonus(hull.modules, "harvest")));
    });
  }
}

/**
 * Remove dead units + asteroids (and their bodies). Asteroid kills award
 * `resourceValue` credits to the lastHitBy player. Respawn dead players:
 * teleport their body to a fresh spawn, reset HP/shield, increment
 * deathCount (so clients fire FX), and drop all of their owned units.
 *
 * Returns the IDs of asteroids culled this tick so the room can schedule
 * replacements.
 */
/**
 * Per-tick wreckage claim + expiry. Any live player whose ship overlaps a
 * wreckage instantly inherits everything: credits added, every orphan unit
 * (i.e. unit.wreckageId === wid) ownership transfers and AI resumes
 * normally. Past `expiresAt`, an unclaimed wreckage despawns and its
 * orphan units are removed (with their bodies).
 */
function claimWreckages(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  if (state.wreckages.size === 0) return;
  const now = state.serverTime;
  const removed: string[] = [];

  for (const [wid, w] of state.wreckages) {
    if (now >= w.expiresAt) {
      for (const [uid, u] of state.units) {
        if (u.wreckageId !== wid) continue;
        const ref = bodyRefs.get(uid);
        if (ref) removeBody(phys, ref);
        bodyRefs.delete(uid);
        state.units.delete(uid);
        forgetUnit(ctx, uid);
      }
      removed.push(wid);
      continue;
    }

    if (now < w.claimableAt) continue;

    let claimerId = "";
    let claimer: Player | null = null;
    for (const [pid, p] of state.players) {
      if (p.hp <= 0 || isDerelict(pid)) continue;
      if (hullReaches(p, hullOf(ctx, pid).modules, w.x, w.y, w.halfSize)) {
        claimer = p;
        claimerId = pid;
        break;
      }
    }
    if (!claimer) continue;

    // Someone with a core aboard already can't take another: it stays, and
    // everything else goes with them.
    const leaveCore = w.core && claimer.hasCore;
    if (w.core && !leaveCore) claimer.hasCore = true;
    claimer.credits += w.credits;
    w.credits = 0;
    const claimerBit = ctx.ownerBitOf?.(claimerId);
    const takenSlots = ownerSlotIndexes(state, claimerId);
    for (const u of state.units.values()) {
      if (u.wreckageId !== wid) continue;
      u.ownerId = claimerId;
      u.wreckageId = "";
      // Renumber into the claimer's sequence; the old owner's indexes
      // would collide with the claimer's own units.
      u.slotIndex = takeLowestFreeSlot(takenSlots);
      const meta = UNIT_KIND_META[u.kind];
      if (meta) claimer.supplyUsed += meta.supplyCost;
      claimer.ownedUnitCount++;
      // Refresh the unit's collision group so it passes through its new ship.
      if (claimerBit !== undefined) {
        const ref = bodyRefs.get(u.id);
        if (ref) setColliderOwnerBit(phys, ref.colliderHandle, claimerBit);
      }
    }
    if (!leaveCore) removed.push(wid);
  }

  for (const wid of removed) state.wreckages.delete(wid);
}

/** Drop every per-unit side-table entry for a unit leaving the world. */
export function forgetUnit(ctx: SimContext, id: string) {
  ctx.unitCooldownById.delete(id);
}

/** The `slotIndex` values held by `ownerId`'s units (orphans included,
 *  since they keep their dead owner's id until claimed). */
export function ownerSlotIndexes(state: ArenaState, ownerId: string): Set<number> {
  const taken = new Set<number>();
  for (const u of state.units.values()) {
    if (u.ownerId === ownerId) taken.add(u.slotIndex);
  }
  return taken;
}

/** Take (and mark taken) the lowest index not in `taken`. */
export function takeLowestFreeSlot(taken: Set<number>): number {
  let i = 0;
  while (taken.has(i)) i++;
  taken.add(i);
  return i;
}

/**
 * Take a module off its ship: collider, side tables, and the supply a
 * finished one was adding. Drones over a lowered cap are
 * grounded, not lost (see carrier.ts).
 */
export function removeModule(
  state: ArenaState,
  m: Module,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  const owner = state.players.get(m.ownerId);
  const supply = MODULE_KIND_META[m.kind]?.supplyContribution ?? 0;
  if (owner && m.completesAt <= 0) owner.supplyCap = Math.max(0, owner.supplyCap - supply);
  const ref = bodyRefs.get(m.id);
  if (ref) removeBody(phys, ref);
  bodyRefs.delete(m.id);
  state.modules.delete(m.id);
  ctx.moduleCooldownById.delete(m.id);
  ctx.lastAttackerByVictim.delete(m.id);
}

/** How far from a dead ship's core its docked drones reappear. */
const SPILL_RADIUS = 30;

const SPAWN_CANDIDATES = 24;

/** A spot near the world center clear of rocks, as far as possible from
 *  other live ships. */
export function openSpawnPoint(state: ArenaState): { x: number; y: number } {
  let best = { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2 };
  let bestGap = -Infinity;
  for (let i = 0; i < SPAWN_CANDIDATES; i++) {
    const x = WORLD_WIDTH / 2 + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    const y = WORLD_HEIGHT / 2 + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    let gap = SPAWN_AREA_HALF_EXTENT * 4;
    for (const p of state.players.values()) {
      if (p.hp > 0) gap = Math.min(gap, Math.hypot(p.x - x, p.y - y) - MAX_HULL_RADIUS);
    }
    for (const a of state.asteroids.values()) {
      // Any spot clear of rocks beats any spot inside one.
      if (Math.hypot(a.x - x, a.y - y) < a.radius + ASTEROID_MIN_SPACING) gap -= WORLD_WIDTH;
    }
    if (gap > bestGap) {
      bestGap = gap;
      best = { x, y };
    }
  }
  return best;
}

function dropWreckage(
  state: ArenaState,
  ctx: SimContext,
  from: Player,
  x: number,
  y: number,
  credits: number,
  lockMs: number,
  core = false,
): Wreckage {
  const w = new Wreckage();
  w.id = ctx.allocWreckageId();
  w.x = x;
  w.y = y;
  w.color = from.color;
  w.ownerId = from.id;
  w.ownerName = from.name;
  w.credits = credits;
  w.core = core;
  w.halfSize = Math.max(core ? CORE_WRECK_HALF_SIZE : 0, wreckageHalfSize(credits));
  w.claimableAt = state.serverTime + lockMs;
  w.expiresAt = state.serverTime + WRECKAGE_LIFETIME_MS;
  state.wreckages.set(w.id, w);
  return w;
}

/**
 * Shed every module that lost its connection to the core, or the last core in
 * reach of it. The pieces are
 * gone for good; part of their cost stays behind as one salvage wreck. A
 * ship that died this tick is left alone: its whole hull goes in its wreck.
 */
function breakOff(
  state: ArenaState,
  ownerId: string,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  const ship = state.players.get(ownerId);
  if (!ship || ship.hp <= 0) return;
  const dead = isDerelict(ownerId);
  const attached = hullOf(ctx, ownerId).modules.filter((m) => state.modules.has(m.id));
  const loose = dead ? severedModules(attached) : looseModules(attached);
  if (loose.length === 0) return;
  let x = 0;
  let y = 0;
  for (const m of loose) {
    x += m.x / loose.length;
    y += m.y / loose.length;
    removeModule(state, m, bodyRefs, phys, ctx);
    if (!dead) continue;
    ctx.lostParts.push({ kind: m.kind, x: m.x, y: m.y });
    keepOrders(state, m.id, ownerId, ctx);
  }
  if (dead) return;
  dropWreckage(state, ctx, ship, x, y, salvageValue(loose), SALVAGE_LOCK_MS, loose.some(isUpgraded));
}

/** Whoever was ordered onto part `lostId` of the derelict goes on to the part
 *  nearest to them, so taking it apart isn't a click for every piece. */
function keepOrders(state: ArenaState, lostId: string, derelictId: string, ctx: SimContext) {
  for (const p of state.players.values()) {
    if (p.focusTargetId === lostId) p.focusTargetId = nearestPart(state, ctx, derelictId, p);
  }
}

/** The part of a ship nearest to a point: its core's id with nothing left. */
export function nearestPart(state: ArenaState, ctx: SimContext, shipId: string, to: { x: number; y: number }): string {
  let best = shipId;
  let bestDistance = Infinity;
  for (const m of hullOf(ctx, shipId).modules) {
    if (m.hp <= 0 || !state.modules.has(m.id)) continue;
    const d = Math.hypot(m.x - to.x, m.y - to.y);
    if (d >= bestDistance) continue;
    bestDistance = d;
    best = m.id;
  }
  return best;
}

/** Losing one of these leaves a broken core for whoever gets there first, which
 *  makes a much-upgraded ship worth sniping at. */
function isUpgraded(m: Module): boolean {
  return m.kind === "subcore" && m.level >= 2;
}

/** Drop the broken core `id` has aboard onto one of their sub cores. */
export function upgradeCore(state: ArenaState, id: string, moduleId: string): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !ship.hasCore || !m || m.ownerId !== id || m.hp <= 0) return false;
  if (m.kind !== "subcore" || m.level < 1 || m.level >= MAX_CORE_LEVEL) return false;
  ship.hasCore = false;
  m.level++;
  m.maxHp += CORE_LEVEL_HP;
  m.hp += CORE_LEVEL_HP;
  return true;
}

/** Use up the core `id` has aboard to heal the ship by CORE_HEAL, everything
 *  hurt getting its share. False, and the core is kept, when there is none or
 *  nothing to heal. */
export function useCore(state: ArenaState, ctx: SimContext, id: string): boolean {
  const ship = state.players.get(id);
  if (!ship || ship.hp <= 0 || !ship.hasCore) return false;
  const hurt = hullOf(ctx, id).modules.filter((m) => m.hp > 0 && m.completesAt <= 0 && m.hp < m.maxHp);
  if (hurt.length === 0 && ship.hp >= ship.maxHp) return false;
  ship.hasCore = false;
  let missing = ship.maxHp - ship.hp;
  for (const m of hurt) missing += m.maxHp - m.hp;
  const share = Math.min(1, CORE_HEAL / missing);
  ship.hp += (ship.maxHp - ship.hp) * share;
  for (const m of hurt) m.hp += (m.maxHp - m.hp) * share;
  return true;
}

/** A finished sub core goes up as it dies, and hurts what is built against it. */
function blowSubCore(core: Module, attackerId: string | undefined, state: ArenaState, ctx: SimContext) {
  for (const m of hullOf(ctx, core.ownerId).modules) {
    if (m === core || m.hp <= 0) continue;
    if (Math.hypot(m.gx - core.gx, m.gy - core.gy) > SUB_CORE_BLAST_REACH) continue;
    damage(m, SUB_CORE_BLAST_DAMAGE, attackerId, ctx, state, false);
  }
}

function cullAndRespawn(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
): TickResult {
  const { lastAttackerByVictim, pendingRespawnSet } = ctx;
  const deadUnitIds: string[] = [];
  for (const [id, unit] of state.units) {
    if (unit.hp <= 0) deadUnitIds.push(id);
  }
  for (const id of deadUnitIds) {
    const unit = state.units.get(id)!;
    const owner = state.players.get(unit.ownerId);
    const cost = UNIT_KIND_META[unit.kind]?.supplyCost ?? 0;
    // Orphans (wreckageId set) left these counts when their owner died.
    if (owner && unit.wreckageId === "") {
      owner.supplyUsed = Math.max(0, owner.supplyUsed - cost);
      owner.ownedUnitCount = Math.max(0, owner.ownedUnitCount - 1);
    }
    // A miner drops what it had aboard, for whoever gets there first.
    if (owner && unit.cargo > 0) dropWreckage(state, ctx, owner, unit.x, unit.y, unit.cargo, 0);
    const ref = bodyRefs.get(id);
    if (ref) removeBody(phys, ref);
    bodyRefs.delete(id);
    state.units.delete(id);
    forgetUnit(ctx, id);
  }

  const brokenShips = new Set<string>();
  const deadModules: string[] = [];
  for (const [id, s] of state.modules) {
    if (s.hp <= 0) deadModules.push(id);
  }
  for (const id of deadModules) {
    const s = state.modules.get(id)!;
    if (isDerelict(s.ownerId)) {
      // Worth nothing to whoever shot it off: miners have to fetch it.
      ctx.lostParts.push({ kind: s.kind, x: s.x, y: s.y });
      removeModule(state, s, bodyRefs, phys, ctx);
      brokenShips.add(s.ownerId);
      keepOrders(state, id, s.ownerId, ctx);
      continue;
    }
    const meta = MODULE_KIND_META[s.kind];
    const attackerId = lastAttackerByVictim.get(id);
    const attacker = attackerId ? state.players.get(attackerId) : undefined;
    if (attacker && meta && attacker.id !== s.ownerId) {
      const progress = moduleBuildProgress(meta, s.completesAt, state.serverTime);
      const reward = Math.floor(moduleKillBounty(meta, progress) * modulePower(s));
      if (reward > 0) {
        attacker.credits += reward;
        const owner = state.players.get(s.ownerId);
        ctx.pendingEvents.push({
          targetSessionId: attacker.id,
          event: {
            kind: "module-kill",
            moduleKind: s.kind,
            victimName: owner?.name ?? "",
            victimColor: owner?.color ?? s.color,
            reward,
            x: s.x,
            y: s.y,
          },
        });
      }
    }
    if (s.kind === "subcore" && s.completesAt <= 0) blowSubCore(s, attackerId, state, ctx);
    const ship = state.players.get(s.ownerId);
    if (ship && isUpgraded(s)) dropWreckage(state, ctx, ship, s.x, s.y, 0, SALVAGE_LOCK_MS, true);
    removeModule(state, s, bodyRefs, phys, ctx);
    brokenShips.add(s.ownerId);
  }
  for (const id of brokenShips) breakOff(state, id, bodyRefs, phys, ctx);

  // Mined-out asteroids → removed. Credit reward already streamed during
  // mining (see mineAsteroids); destruction itself awards nothing extra.
  const respawnedIds: string[] = [];
  const culledAsteroidIds: string[] = [];
  for (const [id, asteroid] of state.asteroids) {
    if (asteroid.hp > 0) continue;
    if (!asteroid.salvage) culledAsteroidIds.push(id);
    const ref = bodyRefs.get(id);
    if (ref) removeBody(phys, ref);
    bodyRefs.delete(id);
    state.asteroids.delete(id);
  }

  // Dead players: on the first dead tick, break up the ship and spawn a
  // wreckage holding its credits and part of its modules' cost, and orphan
  // every owned unit (they orbit the wreckage in formation, see runUnitAI).
  // Anyone touching the wreckage claims everything (see claimWreckages).
  // Until respawn requested via `"respawn"`, the player stays dead and the
  // client shows the RESPAWN button.
  for (const [id, player] of state.players) {
    if (player.hp > 0 || isDerelict(id)) continue;
    const ref = bodyRefs.get(id);
    if (!ref) continue;

    if (!ctx.deathsHandled.has(id)) {
      ctx.deathsHandled.add(id);
      // Kill event for the toast feed and the victim's death screen.
      // Empty killerId/Name/Color = environmental death (perimeter wall,
      // asteroid impact): the client renders it without a
      // killer name.
      const attackerId = lastAttackerByVictim.get(id) ?? "";
      const attacker = attackerId && attackerId !== id ? state.players.get(attackerId) : null;
      if (attacker) {
        ctx.killsByPlayer.set(attackerId, (ctx.killsByPlayer.get(attackerId) ?? 0) + 1);
      }
      ctx.pendingEvents.push({
        event: {
          kind: "kill",
          killerId: attacker ? attackerId : "",
          killerName: attacker?.name ?? "",
          killerColor: attacker?.color ?? "",
          victimId: id,
          victimName: player.name,
          victimColor: player.color,
        },
      });
      lastAttackerByVictim.delete(id);

      let hasFleet = false;
      for (const u of state.units.values()) {
        if (u.ownerId === id && !u.wreckageId) {
          hasFleet = true;
          break;
        }
      }
      const lost = [...state.modules.values()].filter((m) => m.ownerId === id);
      const loot = player.credits + salvageValue(lost);
      for (const m of lost) removeModule(state, m, bodyRefs, phys, ctx);
      // A pilot's own core is the prize for killing them, if there was a ship
      // around it; crashing into a rock gives nothing away. One they had captured is always lost with the ship.
      const core = player.hasCore || (!!attacker && !isPirate(id) && player.invested >= CORE_DROP_WORTH);
      player.hasCore = false;
      if (loot > 0 || hasFleet || core) {
        const wid = dropWreckage(state, ctx, player, player.x, player.y, loot, 0, core).id;
        player.credits = 0;
        for (const u of state.units.values()) {
          if (u.ownerId === id && !u.wreckageId) {
            u.wreckageId = wid;
            // Drones that were inside spill out around the wreck.
            if (u.docked) {
              const angle = Math.random() * Math.PI * 2;
              undock(u, player.x + Math.cos(angle) * SPILL_RADIUS, player.y + Math.sin(angle) * SPILL_RADIUS, bodyRefs);
            }
            u.returning = false;
            u.targetId = "";
          }
        }
      }
      player.supplyUsed = 0;
      player.ownedUnitCount = 0;
      // Clear designated focus so respawn starts on auto-acquire — the
      // target the player chose pre-death is almost certainly no longer
      // relevant (and even if alive, units freshly orphaned have no
      // owner to read focus from until the player respawns).
      player.focusTargetId = "";
    }

    if (!pendingRespawnSet.has(id)) continue;
    pendingRespawnSet.delete(id);
    ctx.deathsHandled.delete(id);

    const { x: sx, y: sy } = openSpawnPoint(state);
    ref.body.setTranslation({ x: sx, y: sy }, true);
    ref.body.setLinvel({ x: 0, y: 0 }, true);
    player.x = sx;
    player.y = sy;
    player.rotation = 0;
    setBodyRotation(ref.body, 0);
    player.hp = PLAYER_MAX_HP;
    player.shield = player.maxShield;
    player.deathCount++;
    // Reset spawn invuln on each respawn so the player has time to fly
    // build before taking hits.
    player.invulnerableUntil = state.serverTime + SPAWN_INVULN_MS;
    player.credits = STARTING_CREDITS;
    player.invested = 0;
    respawnedIds.push(id);
  }

  // Stale-focus sweep: a designated target may have died, been
  // recycled, or mined out this tick. Once its id no longer resolves to
  // anything, drop the focus so client UI and behavior fall back to
  // auto-acquire on the next AI pass. Cheap — N players × O(1) lookup.
  for (const player of state.players.values()) {
    if (!player.focusTargetId) continue;
    const combatant = lookupCombatant(state, player.focusTargetId);
    if (combatant && combatant.hp > 0 && !isInert(combatant)) continue;
    const asteroid = state.asteroids.get(player.focusTargetId);
    if (asteroid && asteroid.hp > 0) continue;
    player.focusTargetId = "";
  }

  return { respawnedIds, culledAsteroidIds, events: ctx.pendingEvents };
}

