import { WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";

/** How close a hull may come to the edge of the arena before its pilot is
 *  told. Whatever touches the edge is destroyed. */
export const EDGE_WARNING = 600;
/** Out past this it is told again the next time. */
const EDGE_CLEAR = EDGE_WARNING * 1.6;
/** A ship that nobody destroyed, this near the edge, was destroyed by it. */
export const EDGE_DEATH = 150;

/** How far a point is inside the arena. Negative outside it. */
export function edgeDistance(at: { x: number; y: number }): number {
  return Math.min(at.x, at.y, WORLD_WIDTH - at.x, WORLD_HEIGHT - at.y);
}

/** Says when a ship has just come too close to the edge: once per approach,
 *  not over and over while it flies along it. */
export function createEdgeWatch() {
  let warned = false;
  return {
    /** True on the frame the warning is due. `reach` is how far the hull
     *  sticks out from where the ship is. */
    check(at: { x: number; y: number }, reach: number): boolean {
      const room = edgeDistance(at) - reach;
      if (room > EDGE_CLEAR) warned = false;
      if (warned || room > EDGE_WARNING) return false;
      warned = true;
      return true;
    },
    /** A new ship starts over. */
    reset() {
      warned = false;
    },
  };
}
