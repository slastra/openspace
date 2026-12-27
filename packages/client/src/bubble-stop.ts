/** A shielder's bubble, as far as a shot is concerned. */
export interface Dome {
  x: number;
  y: number;
  reach: number;
  color: string;
}

/** Where a shot from `from` at `end` meets the first of `domes` that is
 *  over `end`, the way out of the dome there, and whose it is. Null when
 *  nothing covers it, or the shot starts under the same dome. */
export function bubbleStop(
  domes: Iterable<Dome>,
  from: { x: number; y: number },
  end: { x: number; y: number },
): { x: number; y: number; out: number; color: string } | null {
  const dx = end.x - from.x;
  const dy = end.y - from.y;
  const length2 = dx * dx + dy * dy;
  if (length2 < 1) return null;
  let first = Infinity;
  let hit: { x: number; y: number; out: number; color: string } | null = null;
  for (const u of domes) {
    const { x, y } = u;
    if ((end.x - x) ** 2 + (end.y - y) ** 2 > u.reach ** 2) continue;
    // Where the line from -> end enters the circle: the smaller root.
    const fx = from.x - x;
    const fy = from.y - y;
    const c = fx * fx + fy * fy - u.reach ** 2;
    if (c <= 0) continue;
    const b = fx * dx + fy * dy;
    const root = b * b - length2 * c;
    if (root < 0) continue;
    const t = (-b - Math.sqrt(root)) / length2;
    if (t <= 0 || t >= first) continue;
    first = t;
    const px = from.x + dx * t;
    const py = from.y + dy * t;
    hit = { x: px, y: py, out: Math.atan2(py - y, px - x), color: u.color };
  }
  return hit;
}

