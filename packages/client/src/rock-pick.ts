import { ROCK_CELL, ROCK_OPEN, type RockGrid } from "@openspace/shared";

/** A click this near a block of gold means it, in blocks; */
const GOLD_SNAP = 1.2;
/** and this near one of the other ores, which are small, few, and what a
 *  pilot picks out of a rock on purpose. */
const FINE_SNAP = 2;

/**
 * The block of a rock that a click at (x, y) orders, or -1 for none: ore near
 * the click before the stone under it, and of two ores the one the click is
 * nearer to for its kind, so that ruby beside gold is not a matter of pixels.
 */
export function blockAt(grid: RockGrid, x: number, y: number): number {
  const i = grid.cellAt(x, y);
  if (i < 0) return -1;
  const cx = i % grid.w;
  const cy = (i - cx) / grid.w;
  let best = -1;
  let least = 1;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (cx + dx < 0 || cy + dy < 0 || cx + dx >= grid.w || cy + dy >= grid.h) continue;
      const j = i + dy * grid.w + dx;
      if (!(grid.ore[j]! > 0)) continue;
      const snap = (grid.kind[j]! > 0 ? FINE_SNAP : GOLD_SNAP) * ROCK_CELL;
      const near = Math.hypot(grid.cellX(j) - x, grid.cellY(j) - y) / snap;
      if (near >= least) continue;
      least = near;
      best = j;
    }
  }
  if (best >= 0) return best;
  return grid.isSolid(x, y) && grid.fill[i]! > ROCK_OPEN ? i : -1;
}
