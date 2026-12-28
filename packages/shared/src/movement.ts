import {
  HULL_DRAG_FLOOR,
  HULL_HALF_SPEED_WEIGHT,
  HULL_HALF_TURN_WEIGHT,
  HULL_TURN_RATE,
  HULL_TURN_RATE_FLOOR,
  LIGHTEST_WEIGHT,
  PLAYER_FULL_SPEED_DIST,
  PLAYER_INPUT_DEADZONE,
  PLAYER_SPEED,
  TICK_DT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "./constants.js";
import { type Kick, kickedVelocity } from "./crash.js";
import { clamp, lengthOf, shortestAngleDelta } from "./math.js";
import type { PlayerInput } from "./types.js";

/** Speed factor the ship takes from its hull's weight:
 *  1 / (1 + weight / HULL_HALF_SPEED_WEIGHT), never below HULL_DRAG_FLOOR.
 *  Over 1 for a light ship, whose weight is negative. */
export function hullDragFactor(weight: number): number {
  return Math.max(HULL_DRAG_FLOOR, 1 / (1 + Math.max(LIGHTEST_WEIGHT, weight) / HULL_HALF_SPEED_WEIGHT));
}

/** How fast (radians/s) a ship of this weight turns. */
export function hullTurnRate(weight: number): number {
  return Math.max(HULL_TURN_RATE_FLOOR, HULL_TURN_RATE / (1 + Math.max(0, weight) / HULL_HALF_TURN_WEIGHT));
}

/** Turn a hull toward `desired` for `dt` seconds. Stays within [-π, π]. */
export function turnHull(rotation: number, desired: number, weight: number, dt: number): number {
  const step = hullTurnRate(weight) * dt;
  const next = rotation + clamp(shortestAngleDelta(rotation, desired), -step, step);
  return next > Math.PI ? next - 2 * Math.PI : next < -Math.PI ? next + 2 * Math.PI : next;
}

const NO_KICK: Kick = { kickVx: 0, kickVy: 0 };

export interface PlayerKinematics {
  x: number;
  y: number;
  rotation: number;
}

/**
 * Player desired velocity from cursor target. Used by both client prediction
 * (via stepPlayer) and the server's physics input pass — they MUST agree
 * here or prediction reconcile drifts every frame.
 *
 *   - dist <= PLAYER_INPUT_DEADZONE: zero (cursor on/near ship → ship stops)
 *   - dist >= PLAYER_FULL_SPEED_DIST: full PLAYER_SPEED
 *   - in between: linear ramp (0 at deadzone, full at full-speed-dist)
 *
 * Returns the desired velocity vector and the scalar speed (for callers that
 * want to special-case "stopped").
 */
export function playerDesiredVelocity(
  px: number,
  py: number,
  targetX: number,
  targetY: number,
  /** Multiplier on PLAYER_SPEED: hull drag times `jumpChargeDrag`, on both
   *  server and client predictor. */
  speedMultiplier: number = 1,
): { vx: number; vy: number; speed: number } {
  const dx = targetX - px;
  const dy = targetY - py;
  const dist = lengthOf(dx, dy);
  if (dist <= PLAYER_INPUT_DEADZONE) return { vx: 0, vy: 0, speed: 0 };
  const range = PLAYER_FULL_SPEED_DIST - PLAYER_INPUT_DEADZONE;
  const scale = range > 0 ? Math.min(1, (dist - PLAYER_INPUT_DEADZONE) / range) : 1;
  const speed = PLAYER_SPEED * scale * speedMultiplier;
  const inv = 1 / dist;
  return { vx: dx * inv * speed, vy: dy * inv * speed, speed };
}

/**
 * Advance a kinematic player one tick toward the cursor target. Used by the
 * CLIENT for local-player prediction; the server uses Rapier dynamics.
 *
 * The predictor clears rocks and other ships from the result (`resolveHull`),
 * and reconcile takes care of what it couldn't know.
 */
export function stepPlayer(
  current: PlayerKinematics,
  input: PlayerInput,
  dt: number = TICK_DT,
  /** Extra speed factor: `jumpChargeDrag` of the ship's jump. */
  drag: number = 1,
  kick: Kick = NO_KICK,
): PlayerKinematics {
  const desired = playerDesiredVelocity(
    current.x,
    current.y,
    input.targetX,
    input.targetY,
    hullDragFactor(input.weight) * drag,
  );
  const v = kickedVelocity(desired.vx, desired.vy, kick);
  const nx = current.x + v.vx * dt;
  const ny = current.y + v.vy * dt;
  return {
    x: clamp(nx, 0, WORLD_WIDTH),
    y: clamp(ny, 0, WORLD_HEIGHT),
    rotation:
      desired.speed > 0
        ? turnHull(current.rotation, Math.atan2(desired.vy, desired.vx), input.weight, dt)
        : current.rotation,
  };
}

