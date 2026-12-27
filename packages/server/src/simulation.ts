import { runBubbles, shelter, stopShot } from "./bubbles.js";
import {
  ASTEROID_MIN_SPACING,
  asteroidRadius,
  ArenaState,
  COLLISION_DAMAGE_MAX,
  COLLISION_DAMAGE_MIN,
  COLLISION_DAMAGE_PER_SPEED,
  BURST_SHARE,
  CORE_DROP_WORTH,
  CORE_HEAL,
  CORE_LEVEL_HP,
  MAX_CORE_LEVEL,
  coreBonus,
  MAX_PROJECTILES_PER_ROOM,
  PLAYER_CONTACT_RADIUS,
  MODULE_CELL,
  PLAYER_MAX_HP,
  SPAWN_INVULN_MS,
  PROJECTILE_LIFETIME_GRACE_MS,
  PROJECTILE_RADIUS,
  PlayerInput,
  Projectile,
  MODULE_RADIUS,
  SPAWN_AREA_HALF_EXTENT,
  STARTING_CREDITS,
  cellToWorld,
  hullRadius,
  hullWeight,
  LIMP_WEIGHT,
  MAX_HULL_RADIUS,
  SUB_CORE_BLAST_DAMAGE,
  SUB_CORE_BLAST_REACH,
  AOI_RADIUS_U,
  alliesOf,
  areAllies,
  isSpared,
  isDerelict,
  UNDER_FIRE_HEALING,
  UNDER_FIRE_TICKS,
  type Shadow,
  decayKick,
  DRONE_SCRAP_SHARE,
  FACINGS,
  firstCellHit,
  gunHeading,
  SAW_OFFSET,
  isFixedGun,
  isShadowed,
  kickedVelocity,
  shadowsOn,
  MAX_CELLS_PER_BLAST,
  SALVAGE_LOCK_MS,
  CircleObstacle,
  turnClear,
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
  TICK_DT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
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
  type Player,
  type Module,
  type Unit,
  type UnitKindMeta,
} from "@openspace/shared";
import {
  WALL_ENTITY_ID,
  BodyRef,
  bodyPosition,
  bodyVelocity,
  drainContacts,
  PhysicsWorld,
  removeBody,
  setBodyPosition,
  setBodyRotation,
  setBodyVelocity,
  setSolid,
  stepWorld,
} from "./physics.js";
import { buildHpPerSecond, canMend, helpBuild, isPaidRepair, isSite, reserveForEngine } from "./repairs.js";
import { CarrierState, homeTarget, isLateHome, runCarriers, undock } from "./carrier.js";
import { KindBehavior, lookupKind } from "./behaviors.js";
import { FormationState, holdFormation, planFormations, detourVelocity, type SolidShip } from "./formation.js";
import { TickGrids, gridNearestEnemy, rebuildTickGrids, reindexMovers } from "./spatial.js";
import { type CoreBlast, burstPlacedCore, lightFuse, runCoreBlasts, shipWorth } from "./core-blast.js";
import { coolGrudges, mayAttack, provoke } from "./grudges.js";
import { separateShips, hitRock, crashesInto, jumpCrash } from "./crashes.js";
import { mineAsteroids, MAX_ASTEROID_RADIUS } from "./mining.js";
import { claimWreckages, dropWreckage, breakOff, keepOrders, isUpgraded, scatterCores } from "./wreckage.js";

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
/** What fills which cell of a hull, worked out once per rebuild. */
const layouts = new WeakMap<Hull, string>();

function gunShadows(gun: Module, hull: Hull): Shadow[] {
  let layout = layouts.get(hull);
  if (layout === undefined) {
    layout = "";
    for (const m of hull.modules) if (m.hp > 0) layout += `${m.kind}${m.gx},${m.gy} `;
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

/** How far `ownerId`'s hull reaches from its core toward `bearing`: the far
 *  side of the last part that lies that way. Smooth in the bearing, so that a
 *  drone holding off the hull doesn't jump as it passes a corner: parts beside
 *  the line count for less the farther off they are, and the farthest of them
 *  is taken softly. */
function hullEdge(state: ArenaState, ctx: SimContext, ownerId: string, bearing: number): number {
  const ship = state.players.get(ownerId);
  if (!ship) return PLAYER_CONTACT_RADIUS;
  const hull = hullOf(ctx, ownerId);
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  const most = hull.radius + MODULE_CELL;
  let sum = Math.exp((PLAYER_CONTACT_RADIUS - most) / EDGE_SOFTNESS);
  for (const m of hull.modules) {
    if (m.hp <= 0) continue;
    const dx = m.x - ship.x;
    const dy = m.y - ship.y;
    const along = dx * cos + dy * sin;
    if (along <= 0) continue;
    const beside = Math.max(0, Math.abs(dy * cos - dx * sin) - HALF_CELL);
    const less = beside < HALF_CELL ? (beside * beside) / MODULE_CELL : beside - HALF_CELL / 2;
    sum += Math.exp((along + HALF_CELL - less - most) / EDGE_SOFTNESS);
  }
  return most + EDGE_SOFTNESS * Math.log(sum);
}
const HALF_CELL = MODULE_CELL / 2;
const EDGE_SOFTNESS = 6;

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
  /** Per-tick spatial indexes — replaces O(N) walks in target acquisition
   *  and unit separation with cell-local scans. Rebuilt at the top of
   *  every `simulateTick`. */
  /** Pairs of ships that crashed lately, and the tick they can again. */
  crashedUntil: Map<string, number>;
  /** Pirates out to ram, and whom: the one ship each will land a jump in. */
  rams: Map<string, string>;
  /** What each pirate holds against whom, and until when (grudges.ts). */
  grudges: Map<string, Map<string, number>>;
  /** Cores about to go up (core-blast.ts). */
  coreBlasts: CoreBlast[];
  /** Per ship: the tick until which its hull heals slowly. */
  underFireUntil: Map<string, number>;
  /** Per side: the shielders whose bubbles are up this tick (bubbles.ts). */
  bubbles: Map<string, Unit[]>;
  /** Per shielder: the tick its bubble last took a hit. */
  bubbleHitAt: Map<string, number>;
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
  for (const p of state.players.values()) reserveForEngine(p, ctx.hulls.get(p.id));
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
  runBubbles(state, ctx);
  runShieldGenerators(state, ctx);
  stepProjectiles(state, ctx);
  runCoreBlasts(state, ctx, bodyRefs);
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
      hullDragFactor(weight) * jumpChargeDrag(player, weight),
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
  const from = { x: player.x, y: player.y };
  player.x = at.x;
  player.y = at.y;
  setBodyPosition(ref.body, at.x, at.y);
  for (const m of hull.modules) positionModule(m, player);
  jumpCrash(state, ctx, player, from);
  shockwave(state, player, hull.radius + JUMP_SHOCK_REACH, bodyRefs);
  return true;
}

/** What a landing hull has to fit between: rocks, and the ships it can't
 *  crash into (`jumpCrash`). A client predicts with the rocks alone, and is
 *  corrected if such a ship was in the way. */
function landingObstacles(state: ArenaState, jumper: Player, ctx: SimContext): CircleObstacle[] {
  const out: CircleObstacle[] = [];
  for (const a of state.asteroids.values()) {
    if (a.hp > 0 && !a.salvage) out.push({ x: a.x, y: a.y, radius: asteroidRadius(a.radius, a.hp, a.maxHp) });
  }
  for (const p of state.players.values()) {
    if (p === jumper || p.hp <= 0 || crashesInto(state, ctx, jumper, p)) continue;
    out.push({ x: p.x, y: p.y, radius: PLAYER_CONTACT_RADIUS });
    for (const m of hullOf(ctx, p.id).modules) out.push({ x: m.x, y: m.y, radius: MODULE_RADIUS });
  }
  return out;
}

/** Throw enemy drones near a landing ship outward, the nearest hardest. */
function shockwave(state: ArenaState, ship: Player, reach: number, bodyRefs: Map<string, BodyRef>) {
  for (const u of state.units.values()) {
    if (isSpared(state, u.ownerId, ship.id) || u.hp <= 0 || isInert(u)) continue;
    const d = Math.hypot(u.x - ship.x, u.y - ship.y);
    if (d < reach) throwBack(state, u, ship, d / reach, bodyRefs);
  }
}

/** Send a drone flying away from `from`, slower the farther out it was (0 to
 *  1). It can't steer for a moment. */
export function throwBack(state: ArenaState, u: Unit, from: { x: number; y: number }, far: number, bodyRefs: Map<string, BodyRef>) {
  const ref = bodyRefs.get(u.id);
  if (!ref) return;
  const angle = far > 0 ? Math.atan2(u.y - from.y, u.x - from.x) : 0;
  const speed = JUMP_SHOCK_SPEED * (1 - 0.6 * far);
  setBodyVelocity(ref.body, Math.cos(angle) * speed, Math.sin(angle) * speed);
  u.knockedUntil = state.serverTime + JUMP_SHOCK_MS;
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
    (ownerId) => ctx.carriers.get(ownerId)?.threat ?? null,
    (c) => {
      const ship = isUnit(c) ? undefined : state.players.get(teamOf(c));
      if (ship) return { x: ship.movedVx, y: ship.movedVy };
      const ref = bodyRefs.get(c.id);
      return ref ? bodyVelocity(ref.body) : { x: 0, y: 0 };
    },
    TICK_DT,
    (ownerId, bearing) => hullEdge(state, ctx, ownerId, bearing),
  );

  const ships: SolidShip[] = [];
  for (const p of state.players.values()) {
    if (p.hp <= 0 || isDerelict(p.id)) continue; // drones fly over the derelict
    ships.push({ id: p.id, x: p.x, y: p.y, vx: p.movedVx, vy: p.movedVy, radius: hullOf(ctx, p.id).radius });
  }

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

    let desired: { vx: number; vy: number } | null = null;
    const slot = formation.get(unitId);
    if (unit.returning && owner) {
      // Home to the nearest bay, around any rocks on the way.
      const home = homeTarget(unit, owner, hullOf(ctx, owner.id));
      desired =
        (isLateHome(unit) ? null : detourVelocity(unit, home, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR, ships)) ??
        holdFormation(unit, home, meta.formationSpeed);
    } else if (unit.wreckageId) {
      unit.targetId = "";
    } else {
      const target = currentTarget(unit, behavior, meta, state, ctx);
      unit.targetId = target ? target.id : "";
    }
    if (!desired) {
      if (slot) {
        // Rounding an obstacle goes slower, so the unit can follow the
        // rim's curve instead of skidding into it.
        desired =
          detourVelocity(unit, slot, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR, ships) ??
          holdFormation(unit, slot, slot.speed ?? meta.formationSpeed);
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

/** A drone with nothing to aim at faces its course, from this speed. */
const FACE_COURSE_SPEED = 40;
/** How fast (rad/s) a kind without a rate of its own turns. */
const TURN_RATE = 11;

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
        if (!a.salvage) rocks.push({ x: a.x, y: a.y, radius: asteroidRadius(a.radius, a.hp, a.maxHp) });
      });
      const clear = turnClear(pos, player.lastRotation, player.rotation, hull.modules, rocks);
      if (clear.rotation !== player.rotation) {
        player.rotation = clear.rotation;
        setBodyRotation(ref.body, clear.rotation);
      }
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
    player.lastRotation = player.rotation;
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
      // Not for a slow drift, which goes one way and then the other.
      if (Math.hypot(vel.x, vel.y) > FACE_COURSE_SPEED) {
        aimX = vel.x;
        aimY = vel.y;
      }
    }
    if (aimX !== null && aimY !== null && (aimX !== 0 || aimY !== 0)) {
      const desired = Math.atan2(aimY, aimX);
      const meta = UNIT_KIND_META[unit.kind];
      const maxStep = (meta?.rotationRateRadPerSec ?? TURN_RATE) * TICK_DT;
      unit.rotation += clamp(shortestAngleDelta(unit.rotation, desired), -maxStep, maxStep);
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

    // A drone late home flies through things, and isn't hurt by them.
    const ua = state.units.get(idA);
    const ub = state.units.get(idB);
    if ((ua && isLateHome(ua)) || (ub && isLateHome(ub))) return;

    // Asteroid contact: rock takes no damage, but the moving combatant
    // does, scaled by its own impact speed.
    const aIsAsteroid = state.asteroids.has(idA);
    const bIsAsteroid = state.asteroids.has(idB);
    if (aIsAsteroid && bIsAsteroid) return;
    if (aIsAsteroid || bIsAsteroid) {
      // Ships fly over chunks of salvage, and drones bump them all the time.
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
export function damage(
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
  if (attackerId && provokes) provoke(state, ctx, teamOf(victim), attackerId);
  // A shielder's bubble over it takes the hit first, and what it stops never
  // reached the ship.
  const left = shelter(state, ctx, victim, amount);
  if (left <= 0) return;
  applyDamage(victim, left * (1 - armorBonus(victim, ctx)));
  if (attackerId && !isUnit(victim)) ctx.underFireUntil.set(teamOf(victim), ctx.tickIndex + UNDER_FIRE_TICKS);
  // Players track for the kill toast, modules for the kill bounty.
  if (attackerId && (isPlayer(victim) || isModule(victim))) {
    ctx.lastAttackerByVictim.set(victim.id, attackerId);
  }
}

/** The share of a hit that a Bastion core near this part of the ship takes. */
export function armorBonus(victim: Combatant, ctx: SimContext): number {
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
      const perTick = buildHpPerSecond(s) * TICK_DT;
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

/** Point one of `id`'s cannons to another side of the ship. It has to load
 *  again after, so turning it in a fight costs a shot. */
export function turnGun(state: ArenaState, ctx: SimContext, id: string, moduleId: string, facing: number): boolean {
  const ship = state.players.get(id);
  const m = state.modules.get(moduleId);
  if (!ship || ship.hp <= 0 || !m || m.ownerId !== id || m.hp <= 0) return false;
  if (!isFixedGun(m.kind) || !isFacing(facing) || m.facing === facing) return false;
  m.facing = facing;
  ctx.moduleCooldownById.set(m.id, MODULE_KIND_META[m.kind]!.abilityCooldownSeconds ?? 0);
  return true;
}

export function isFacing(value: number | undefined): value is number {
  return Number.isInteger(value) && value! >= 0 && value! < FACINGS;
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
    if (meta.bladeReach) {
      if (cooldown <= 0 && dmg > 0 && runSaw(state, ctx, s, meta.bladeReach, dmg)) {
        ctx.moduleCooldownById.set(s.id, cd);
        s.fireCount = (s.fireCount + 1) & 0xffff;
      }
      continue;
    }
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
    if (!target && ordered && !isSpared(state, teamOf(ordered), s.ownerId)) {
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

/** One bite of a saw: the enemy part nearest the middle of its blade, and every
 *  enemy drone in it. Nothing while its own ship is in the blade's way. True
 *  when it cut something. */
function runSaw(state: ArenaState, ctx: SimContext, saw: Module, reach: number, amount: number): boolean {
  const ship = state.players.get(saw.ownerId);
  if (!ship) return false;
  const heading = gunHeading(saw);
  if (isShadowed(gunShadows(saw, hullOf(ctx, ship.id)), heading)) return false;
  const x = saw.x + Math.cos(ship.rotation + heading) * SAW_OFFSET;
  const y = saw.y + Math.sin(ship.rotation + heading) * SAW_OFFSET;
  const bite: { part: Combatant | null; distance: number } = { part: null, distance: Infinity };
  let cut = false;
  ctx.grids.combatants.forEachOtherTeamInRadius(saw.ownerId, x, y, reach + MODULE_RADIUS, (c) => {
    if (c.hp <= 0 || isInert(c) || !mayAttack(state, saw.ownerId, teamOf(c))) return;
    const d = Math.hypot(c.x - x, c.y - y);
    if (d >= reach + contactRadiusOf(c)) return;
    if (isUnit(c)) {
      damage(c, amount, saw.ownerId, ctx, state);
      cut = true;
    } else if (d < bite.distance) {
      bite.distance = d;
      bite.part = c;
    }
  });
  if (bite.part) damage(bite.part, amount, saw.ownerId, ctx, state);
  return cut || bite.part !== null;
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
 *  arc to the side it faces with none of the hull in the way, ships before drones. */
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
    if (Math.abs(shortestAngleDelta(gunHeading(gun), offBow)) > arc || isShadowed(shadows, offBow)) return;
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
    // A bubble in its way stops it at the dome, as far as it can.
    if (ctx.bubbles.size > 0) {
      const left = stopShot(state, ctx, p);
      if (left <= 0) {
        removed.push(id);
        continue;
      }
      if (left < p.damage) p.damage = left;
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

/** Everything living of `team` and its allies within `radius`. */
function forEachFriendInRadius(
  state: ArenaState,
  ctx: SimContext,
  team: string,
  x: number,
  y: number,
  radius: number,
  cb: (c: Combatant) => void,
) {
  // One scan each: the grid passes over whole cells of any other team.
  for (const side of [team, ...alliesOf(state, team)]) {
    ctx.grids.combatants.forEachSameTeamInRadius(side, x, y, radius, (c) => {
      if (c.hp > 0 && teamOf(c) === side && (c.x - x) ** 2 + (c.y - y) ** 2 <= radius * radius) cb(c);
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
  if (isPaidRepair(c)) {
    const owner = state.players.get(teamOf(c));
    if (!owner || !canMend(state, c)) return;
    let owed = (ctx.repairDebt.get(owner.id) ?? 0) + repairCost(c, hp);
    if (owed >= 1) {
      const due = Math.min(owner.credits - owner.repairReserve, Math.floor(owed));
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
    forEachFriendInRadius(state, ctx, s.ownerId, s.x, s.y, range, (c) => {
      if (c.hp < c.maxHp) mend(state, ctx, c, heal);
    });
  }
}

/** Help with building is added up this often: each time, clients are told the
 *  new end. */
const BUILD_HELP_TICKS = 5;

/**
 * Per-tick repair pass. For every unit with `repairHps + repairRange` set
 * and a friendly target in range, restore `repairHps * TICK_DT` HP capped
 * at maxHp. Multiple repair drones on one target stack linearly. Includes
 * modules — `lookupCombatant` walks players + units + modules so
 * walls damaged in a fight can be patched up by the same drone that heals
 * units. At a building site they also bring the end nearer.
 */
function runRepairs(state: ArenaState, ctx: SimContext) {
  const helping = ctx.tickIndex % BUILD_HELP_TICKS === 0;
  const helpers = new Map<Module, number>();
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
    if (target.hp <= 0 || !areAllies(state, teamOf(target), teamOf(unit))) continue;
    const site = helping && isSite(target) ? target : null;
    if (target.hp >= target.maxHp && !site) continue;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    if (dx * dx + dy * dy > range * range) continue;
    mend(state, ctx, target, hps * TICK_DT);
    if (site) helpers.set(site, (helpers.get(site) ?? 0) + 1);
  }
  for (const [site, drones] of helpers) {
    helpBuild(site, drones * healingShare(site, ctx), BUILD_HELP_TICKS * TICK_DT);
  }
}

/** Take a drone out of the arena, and out of its owner's supply. */
function removeUnit(state: ArenaState, unit: Unit, bodyRefs: Map<string, BodyRef>, phys: PhysicsWorld, ctx: SimContext) {
  const owner = state.players.get(unit.ownerId);
  // Orphans (wreckageId set) left these counts when their owner died.
  if (owner && unit.wreckageId === "") {
    owner.supplyUsed = Math.max(0, owner.supplyUsed - (UNIT_KIND_META[unit.kind]?.supplyCost ?? 0));
    owner.ownedUnitCount = Math.max(0, owner.ownedUnitCount - 1);
  }
  // A miner drops what it had aboard, for whoever gets there first.
  if (owner && unit.cargo > 0) dropWreckage(state, ctx, owner, unit.x, unit.y, unit.cargo, 0);
  const ref = bodyRefs.get(unit.id);
  if (ref) removeBody(phys, ref);
  bodyRefs.delete(unit.id);
  state.units.delete(unit.id);
  forgetUnit(ctx, unit.id);
}

/** Scrap the drone of this kind `id` will miss least: one that has no room to
 *  launch, else one carrying nothing, else the most hurt. Returns what it paid,
 *  or null with none to scrap. Those taken from a wreck pay nothing. */
export function scrapDrone(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
  id: string,
  kind: string,
): number | null {
  const ship = state.players.get(id);
  if (!ship || ship.hp <= 0) return null;
  let pick: Unit | null = null;
  let best = Infinity;
  for (const u of state.units.values()) {
    if (u.ownerId !== id || u.kind !== kind || u.wreckageId || u.hp <= 0) continue;
    const score = (u.grounded ? 0 : 4) + (u.hold > 0 || u.cargo > 0 ? 2 : 0) + u.hp / u.maxHp;
    if (score >= best) continue;
    best = score;
    pick = u;
  }
  if (!pick) return null;
  const refund = pick.captured ? 0 : Math.floor((UNIT_KIND_META[kind]?.cost ?? 0) * DRONE_SCRAP_SHARE * (pick.hp / pick.maxHp));
  ship.credits += refund;
  ship.invested = Math.max(0, ship.invested - refund);
  removeUnit(state, pick, bodyRefs, phys, ctx);
  return refund;
}

/** Drop every per-unit side-table entry for a unit leaving the world. */
export function forgetUnit(ctx: SimContext, id: string) {
  ctx.unitCooldownById.delete(id);
  ctx.bubbleHitAt.delete(id);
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

/** What each pilot gets of a bounty: `attacker` splits it with the allies who
 *  are near enough to see it happen, and keeps what doesn't divide. */
export function shareBounty(state: ArenaState, attacker: Player, at: { x: number; y: number }, reward: number): [Player, number][] {
  const near = alliesOf(state, attacker.id)
    .map((id) => state.players.get(id)!)
    .filter((p) => p.hp > 0 && Math.hypot(p.x - at.x, p.y - at.y) <= AOI_RADIUS_U);
  const each = Math.floor(reward / (near.length + 1));
  const shares: [Player, number][] = [[attacker, reward - each * near.length], ...near.map((p): [Player, number] => [p, each])];
  return shares.filter(([, share]) => share > 0);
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
    removeUnit(state, state.units.get(id)!, bodyRefs, phys, ctx);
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
      const owner = state.players.get(s.ownerId);
      for (const [pilot, share] of shareBounty(state, attacker, s, reward)) {
        pilot.credits += share;
        ctx.pendingEvents.push({
          targetSessionId: pilot.id,
          event: {
            kind: "module-kill",
            moduleKind: s.kind,
            victimName: owner?.name ?? "",
            victimColor: owner?.color ?? s.color,
            reward: share,
            x: s.x,
            y: s.y,
          },
        });
      }
    }
    if (s.kind === "subcore" && s.completesAt <= 0) {
      blowSubCore(s, attackerId, state, ctx);
      burstPlacedCore(state, ctx, s);
    }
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
      lightFuse(state, ctx, player, shipWorth(state, id));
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
            } else if (isLateHome(u)) {
              const ref = bodyRefs.get(u.id);
              if (ref) setSolid(ref.body, true);
              u.returnSeconds = 0;
            }
            u.returning = false;
            u.targetId = "";
          }
        }
      }
      scatterCores(state, ctx, player);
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
    player.rotation = player.lastRotation = 0;
    setBodyRotation(ref.body, 0);
    player.hp = PLAYER_MAX_HP;
    player.shield = 0;
    player.maxShield = 0;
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
