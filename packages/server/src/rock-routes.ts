import { type Unit, lengthOf } from "@openspace/shared";
import type { SimContext } from "./context.js";
import { DETOUR_CLEARANCE, aroundCircle } from "./formation.js";
import { leadsNowhere, nextBlock, standingAt } from "./rock-paths.js";

/** What a drone is going by: its ship, or the ship it is after. Drones with
 *  the same one share the ways worked out to it. */
export interface Hub {
  id: string;
  x: number;
  y: number;
}

/** Room around a rock's circle within which a drone goes by its blocks. */
const SHELL = 20;

/**
 * How a drone flies when rock is in the way of where it is going: around the
 * whole rock from outside, and through its caves and tunnels when it or its
 * hub is in there. Null when nothing is in the way, or there is no way.
 */
export function rockRoute(
  ctx: SimContext,
  unit: Unit,
  to: { x: number; y: number; vx: number; vy: number },
  hub: Hub | null,
  speed: number,
): { vx: number; vy: number } | null {
  const { rocks } = ctx.grids;
  const hit = rocks.between(unit.x, unit.y, to.x, to.y);
  if (!hit) return null;
  const { rock } = hit;
  const among = (p: { x: number; y: number }) => lengthOf(p.x - rock.x, p.y - rock.y) < rock.radius + SHELL;
  const inside = among(unit);
  const goal = hub && among(hub) ? hub : among(to) ? to : null;
  if (!inside) {
    const edge = rock.radius + SHELL + DETOUR_CLEARANCE;
    return aroundCircle(unit, to, { cx: rock.x, cy: rock.y, vx: 0, vy: 0, r: edge }, speed);
  }
  let far: Float32Array | null = null;
  if (goal) {
    const cell = standingAt(rock, goal.x, goal.y);
    if (cell >= 0) far = ctx.paths.to(rock, `to ${goal === hub ? hub.id : unit.id}`, [cell]);
  } else far = ctx.paths.outToward(rock, to.x, to.y);
  const here = standingAt(rock, unit.x, unit.y);
  if (!far || here < 0 || leadsNowhere(far[here]!)) return null;
  const next = nextBlock(rock, far, here);
  if (next < 0) return null;
  const dx = rock.grid.cellX(next) - unit.x;
  const dy = rock.grid.cellY(next) - unit.y;
  const d = lengthOf(dx, dy) || 1;
  return { vx: (dx / d) * speed, vy: (dy / d) * speed };
}
