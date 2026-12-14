import { ASTEROID_MIN_RADIUS_FRAC } from "./constants.js";

/**
 * Current radius of an asteroid that started at `fullRadius`. A rock shrinks
 * as it is mined: its area falls with its remaining HP (so radius goes with
 * the square root), down to `ASTEROID_MIN_RADIUS_FRAC` of full size just
 * before it is gone.
 *
 * The schema's `radius` stays the full radius and never changes on the wire;
 * server and client both derive the current one from hp, which is already
 * synced. Collision, mining reach, pathing and drawing all use this.
 */
export function asteroidRadius(fullRadius: number, hp: number, maxHp: number): number {
  const frac = maxHp > 0 ? Math.min(1, Math.max(0, hp / maxHp)) : 1;
  return fullRadius * (ASTEROID_MIN_RADIUS_FRAC + (1 - ASTEROID_MIN_RADIUS_FRAC) * Math.sqrt(frac));
}
