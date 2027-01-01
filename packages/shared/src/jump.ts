import {
  JUMP_CHARGE_SPEED,
  JUMP_CHARGE_SPEED_LIGHT,
  JUMP_COOLDOWN_BASE_S,
  JUMP_COOLDOWN_FULL_WEIGHT,
  JUMP_COOLDOWN_MAX_S,
  JUMP_EDGE_MARGIN,
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MAX,
  JUMP_RANGE_MIN,
  LIMP_WEIGHT,
  PLAYER_INPUT_DEADZONE,
  TICK_RATE_HZ,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "./constants.js";
import { type CircleObstacle, type HullCell, type HullPose, hullRadius, hullFitter } from "./hull.js";
import { clamp, clamp01, lengthOf, lerp } from "./math.js";
import { type RockGrid, rockFitter } from "./rock.js";
import type { PlayerInput } from "./types.js";

/**
 * The space jump: hold to charge, release to reappear farther along the line
 * to the cursor. The server and the client's predictor both run this, one
 * input at a time, so a predicted jump lands where the real one does.
 *
 * Progress is kept as input sequence numbers rather than counters. They only
 * change when something happens, so nothing extra goes over the wire while a
 * ship charges or cools down, and replaying an input always gives the same
 * answer. `Player` in schema.ts has these fields.
 */
export interface JumpState {
  /** The input that began the charge; 0 while not charging. */
  chargeSeq: number;
  /** The first input that can charge again after a jump. */
  jumpReadySeq: number;
}

/** How full a charge of this many ticks is, 0 to 1. */
export function jumpChargeFrac(ticks: number): number {
  return clamp01((ticks - JUMP_MIN_CHARGE_TICKS) / (JUMP_FULL_CHARGE_TICKS - JUMP_MIN_CHARGE_TICKS));
}

/** How far a charge of this many ticks carries a ship. */
export function jumpRange(ticks: number): number {
  return lerp(JUMP_RANGE_MIN, JUMP_RANGE_MAX, jumpChargeFrac(ticks));
}

/** Ticks before a ship of this weight can charge again. */
export function jumpCooldownTicks(weight: number): number {
  const s = lerp(JUMP_COOLDOWN_BASE_S, JUMP_COOLDOWN_MAX_S, clamp01(weight / JUMP_COOLDOWN_FULL_WEIGHT));
  return Math.round(s * TICK_RATE_HZ);
}

/** Speed factor on a ship of this weight while it charges. */
export function jumpChargeDrag(state: JumpState, weight: number): number {
  if (state.chargeSeq === 0) return 1;
  return lerp(JUMP_CHARGE_SPEED_LIGHT, JUMP_CHARGE_SPEED, clamp01(weight / JUMP_COOLDOWN_FULL_WEIGHT));
}

/** What a landing hull has to fit between. */
export interface LandingSite {
  rocks: Iterable<RockGrid>;
  ships?: Iterable<CircleObstacle>;
}

/** How far the landing spot moves back at a time while something is in the way. */
const LANDING_STEP = 12;
/** Landings closer than this aren't worth a cooldown. */
const LANDING_MIN = 60;

/**
 * Where a jump toward (targetX, targetY) ends: `range` away, or as near to
 * that as the hull fits without touching anything. Null when it fits nowhere
 * along the way, or when the target is on the ship itself. What lies between
 * doesn't matter; a jump passes through it.
 */
export function jumpLanding(
  pose: HullPose,
  targetX: number,
  targetY: number,
  range: number,
  hull: readonly HullCell[],
  { rocks, ships = [] }: LandingSite,
): { x: number; y: number } | null {
  const tx = targetX - pose.x;
  const ty = targetY - pose.y;
  const toTarget = lengthOf(tx, ty);
  if (toTarget <= PLAYER_INPUT_DEADZONE) return null;
  const margin = hullRadius(hull) + JUMP_EDGE_MARGIN;
  const dx = clamp(pose.x + (tx / toTarget) * range, margin, WORLD_WIDTH - margin) - pose.x;
  const dy = clamp(pose.y + (ty / toTarget) * range, margin, WORLD_HEIGHT - margin) - pose.y;
  const length = lengthOf(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  // Only what lies along the way can be under a landing spot.
  const near: CircleObstacle[] = [];
  for (const o of ships) {
    const along = clamp((o.x - pose.x) * ux + (o.y - pose.y) * uy, 0, length);
    if (lengthOf(o.x - pose.x - ux * along, o.y - pose.y - uy * along) < margin + o.radius) near.push(o);
  }
  const ahead: RockGrid[] = [];
  for (const r of rocks) if (r.isNear(pose.x + dx / 2, pose.y + dy / 2, length / 2 + margin)) ahead.push(r);
  const fits = hullFitter(hull, pose.rotation, near);
  const clears = rockFitter(hull, pose.rotation, ahead);
  for (let d = length; d >= LANDING_MIN; d -= LANDING_STEP) {
    const x = pose.x + ux * d;
    const y = pose.y + uy * d;
    if (fits(x, y) && clears(x, y)) return { x, y };
  }
  return null;
}

/**
 * Apply one input to the ship's jump: start, keep or drop the charge, and
 * jump when it is released. Updates `state` and returns the landing spot, or
 * null when the ship stays where it is. `maxTicks` caps the charge the
 * input's sequence number claims.
 */
export function stepJump(
  state: JumpState,
  pose: HullPose,
  input: PlayerInput,
  weight: number,
  hull: readonly HullCell[],
  site: () => LandingSite,
  maxTicks = Infinity,
): { x: number; y: number } | null {
  if (weight >= LIMP_WEIGHT) {
    state.chargeSeq = 0; // no engine to jump with
    return null;
  }
  if (input.charge) {
    if (state.chargeSeq === 0 && input.seq >= state.jumpReadySeq) state.chargeSeq = input.seq;
    return null;
  }
  const ticks = Math.min(maxTicks, input.seq - state.chargeSeq);
  const released = input.jump && state.chargeSeq > 0 && ticks >= JUMP_MIN_CHARGE_TICKS;
  state.chargeSeq = 0;
  if (!released) return null;
  const at = jumpLanding(pose, input.targetX, input.targetY, jumpRange(ticks), hull, site());
  if (at) state.jumpReadySeq = input.seq + jumpCooldownTicks(weight);
  return at;
}
