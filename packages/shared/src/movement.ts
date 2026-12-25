import {
  DASH_SPEED_MULTIPLIER,
  HULL_DRAG_FLOOR,
  HULL_HALF_SPEED_WEIGHT,
  HULL_HALF_TURN_WEIGHT,
  HULL_TURN_RATE,
  HULL_TURN_RATE_FLOOR,
  PLAYER_FULL_SPEED_DIST,
  PLAYER_INPUT_DEADZONE,
  PLAYER_SPEED,
  TICK_DT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "./constants.js";
import { clamp, shortestAngleDelta } from "./math.js";
import type { PlayerInput } from "./types.js";

/** Speed factor the ship takes from its hull's weight:
 *  1 / (1 + weight / HULL_HALF_SPEED_WEIGHT), never below HULL_DRAG_FLOOR. */
export function hullDragFactor(weight: number): number {
  return Math.max(HULL_DRAG_FLOOR, 1 / (1 + Math.max(0, weight) / HULL_HALF_SPEED_WEIGHT));
}

/** Speed multiplier for one input: dash boost times hull drag. Server
 *  (`applyPlayerInputs`) and client predictor (`stepPlayer`) both derive it
 *  from the input's own `dash` and `weight`, so they can't disagree. */
export function playerSpeedMultiplier(dash: boolean, weight: number): number {
  return (dash ? DASH_SPEED_MULTIPLIER : 1) * hullDragFactor(weight);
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
  /** Multiplier on PLAYER_SPEED: `playerSpeedMultiplier(input.dash,
   *  input.weight)` on both server and client predictor. */
  speedMultiplier: number = 1,
): { vx: number; vy: number; speed: number } {
  const dx = targetX - px;
  const dy = targetY - py;
  const dist = Math.hypot(dx, dy);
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
 * The two diverge on collisions (server pushes the player around; client
 * doesn't see it) — `RECONCILE_SNAP_THRESHOLD` plus the standard reconcile
 * keeps the displayed position aligned with authority.
 */
export function stepPlayer(
  current: PlayerKinematics,
  input: PlayerInput,
  dt: number = TICK_DT,
): PlayerKinematics {
  const desired = playerDesiredVelocity(
    current.x,
    current.y,
    input.targetX,
    input.targetY,
    playerSpeedMultiplier(input.dash, input.weight),
  );
  if (desired.speed === 0) {
    return { x: current.x, y: current.y, rotation: current.rotation };
  }
  const nx = current.x + desired.vx * dt;
  const ny = current.y + desired.vy * dt;
  return {
    x: clamp(nx, 0, WORLD_WIDTH),
    y: clamp(ny, 0, WORLD_HEIGHT),
    rotation: turnHull(current.rotation, Math.atan2(desired.vy, desired.vx), input.weight, dt),
  };
}

