/** Clamp `v` to the inclusive range [lo, hi]. */
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Clamp `v` to [0, 1]. */
export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Length of the vector (x, y). Used in place of Math.hypot, which guards
 *  against overflows that can't happen here and is many times slower for it. */
export function lengthOf(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/** How far `p` is from the straight line between two points. */
export function distanceToLine(p: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const long = dx * dx + dy * dy;
  const t = long > 0 ? clamp01(((p.x - from.x) * dx + (p.y - from.y) * dy) / long) : 0;
  return lengthOf(from.x + dx * t - p.x, from.y + dy * t - p.y);
}

/** Linear interpolate `a → b` by `t` ∈ [0,1] (no clamping). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Linear interpolate between two angles taking the shortest arc, so an
 * interpolation across the ±π wrap doesn't spin the long way around.
 */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Shortest signed angular delta from `from` → `to`, in (-π, π]. */
export function shortestAngleDelta(from: number, to: number): number {
  const TAU = Math.PI * 2;
  let d = to - from;
  // Hot path: % on fractions is slow, and most angles are within one turn.
  if (d >= TAU || d <= -TAU) d %= TAU;
  if (d > Math.PI) d -= TAU;
  else if (d <= -Math.PI) d += TAU;
  return d;
}
