import { lengthOf } from "./math.js";
import {
  CRASH_DAMAGE_PER_SPEED,
  CRASH_GRIP_SPEED,
  CRASH_KICK_DECAY,
  CRASH_KICK_MAX,
  CRASH_KICK_RESTITUTION,
  CRASH_MIN_SPEED,
} from "./constants.js";

/**
 * Two ships running into each other. The server decides that a crash
 * happened; both sides fly the bounce, so the pilot's own screen agrees.
 */

/** Speed a crash gave a ship, on top of its own flight, dying out fast. */
export interface Kick {
  kickVx: number;
  kickVy: number;
}

/** What a crash does to one of the two ships. */
export interface CrashEffect {
  damage: number;
  /** Speed it is thrown back at. */
  kick: number;
}

/** The effect on a ship of running into another at `closing` units/s, or null
 *  when it was only a nudge. `share` (0..1) is the other ship's part of their
 *  mass: the lighter ship comes off worse. */
export function crashEffect(closing: number, share: number): CrashEffect | null {
  if (closing < CRASH_MIN_SPEED) return null;
  return {
    damage: (closing - CRASH_MIN_SPEED / 2) * CRASH_DAMAGE_PER_SPEED * 2 * share,
    kick: Math.min(CRASH_KICK_MAX, closing * CRASH_KICK_RESTITUTION * 2 * share),
  };
}

/** A pilot's commanded velocity with the kick added. The engines have little
 *  grip until it has died down, or they would swallow the bounce. */
export function kickedVelocity(vx: number, vy: number, kick: Kick): { vx: number; vy: number } {
  const speed = lengthOf(kick.kickVx, kick.kickVy);
  if (speed === 0) return { vx, vy };
  const grip = Math.max(0, 1 - speed / CRASH_GRIP_SPEED);
  return { vx: vx * grip + kick.kickVx, vy: vy * grip + kick.kickVy };
}

/** One tick of a kick dying out. */
export function decayKick(kick: Kick) {
  const keep = lengthOf(kick.kickVx, kick.kickVy) < 12 ? 0 : CRASH_KICK_DECAY;
  kick.kickVx *= keep;
  kick.kickVy *= keep;
}
