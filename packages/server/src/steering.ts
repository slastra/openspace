import {
  ArenaState,
  ASTEROID_MAX_RADIUS,
  asteroidRadius,
  CircleObstacle,
  clamp,
  decayKick,
  hullDragFactor,
  isDerelict,
  isInert,
  isSpared,
  JUMP_SHOCK_MS,
  JUMP_SHOCK_REACH,
  JUMP_SHOCK_SPEED,
  jumpChargeDrag,
  kickedVelocity,
  lengthOf,
  MODULE_RADIUS,
  type Player,
  PLAYER_CONTACT_RADIUS,
  playerDesiredVelocity,
  PlayerInput,
  stepJump,
  TICK_DT,
  turnClear,
  turnHull,
  type Unit,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@openspace/shared";
import { positionModule } from "./building.js";
import { hullOf, type InputCursor, type SimContext } from "./context.js";
import { crashesInto, hitRock, jumpCrash, separateShips } from "./crashes.js";
import { bodyPosition, BodyRef, setBodyPosition, setBodyRotation, setBodyVelocity } from "./physics.js";

/** How ships move: their pilots' inputs, jumps, and where a tick leaves them. */

/** Queued inputs beyond this many are dropped (acked unsimulated) so a burst
 *  after a network stall can't leave the ship replaying stale intent. */
const MAX_INPUT_BACKLOG = 3;

/** One second of hull-weight history: comfortably longer than a round trip. */
const WEIGHT_HISTORY_TICKS = 30;

/** Ticks an honest client's jump can run ahead of the server's clock after
 *  its packets were held up. */
const JUMP_CLOCK_SLACK = 10;

export function applyPlayerInputs(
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
  const hit = jumpCrash(state, ctx, player, from);
  ctx.probe?.jumped(player.id, lengthOf(at.x - from.x, at.y - from.y), hit);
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
    const d = lengthOf(u.x - ship.x, u.y - ship.y);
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

export function moveShips(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  separateShips(state, bodyRefs, ctx);
  for (const [sessionId, player] of state.players) {
    const ref = bodyRefs.get(sessionId);
    if (!ref || isDerelict(sessionId)) continue; // that one never moves
    const hull = hullOf(ctx, sessionId);
    const pos = bodyPosition(ref.body);
    if (player.hp > 0) {
      const rocks: CircleObstacle[] = [];
      const query = hull.radius * 2 + ASTEROID_MAX_RADIUS;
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
