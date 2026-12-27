import { type CellProblem, cellProblem, cellToWorld, type CircleObstacle, type HullCell, type HullPart, hullUnder, MODULE_KIND_META, MODULE_RADIUS, type ModuleKindName, PLAYER_CONTACT_RADIUS } from "@openspace/shared";
import { recycleValue } from "./build-notes.js";
import type { Asteroid } from "./entities/asteroids.js";
import { type Hulls, Module } from "./entities/modules.js";
import type { LocalPlayer, RemotePlayer } from "./entities/players.js";

/** Why the server would refuse a module here (see `build-module` in
 *  ArenaRoom); checking first lets the ghost show the reason. */
export type PlaceBlock = CellProblem | "credits" | "core" | "limit" | "blocked";

export const NO_CORE_TEXT = "No core aboard. Kill a pilot with a real ship, or the Dreadnought, or break the derelict.";

export const PLACE_BLOCK_TEXT: Record<PlaceBlock, string> = {
  credits: "Not enough minerals",
  core: "One core at a time",
  limit: "Limit reached",
  range: "Out of reach of a core",
  occupied: "Occupied",
  detached: "Must touch your ship",
  blocked: "Something in the way",
};

export function placeBlock(
  kind: ModuleKindName,
  cell: HullCell,
  /** The ship as it will be by then, and what is left to spend. */
  own: readonly HullPart[],
  credits: number,
  local: LocalPlayer,
  remotes: Iterable<RemotePlayer>,
  hulls: Hulls,
  asteroids: Iterable<Asteroid>,
): PlaceBlock | null {
  const meta = MODULE_KIND_META[kind];
  if (!meta) return "limit";
  const replaced = hullUnder(own, kind, cell.gx, cell.gy);
  const problem = cellProblem(replaced ? own.filter((m) => m !== replaced) : own, cell.gx, cell.gy);
  if (problem) return problem;
  if (credits + (replaced instanceof Module ? recycleValue(replaced) : 0) < meta.cost) return "credits";
  if (meta.maxPerPlayer !== undefined && own.filter((m) => m.kind === kind).length >= meta.maxPerPlayer) {
    return "limit";
  }
  const at = cellToWorld(local.pose, cell.gx, cell.gy);
  const hits = (x: number, y: number, r: number) => Math.hypot(x - at.x, y - at.y) < r + MODULE_RADIUS;
  for (const a of rockObstacles(asteroids)) if (hits(a.x, a.y, a.radius)) return "blocked";
  for (const r of remotes) {
    if (r.hp <= 0) continue;
    if (hits(r.renderedX, r.renderedY, PLAYER_CONTACT_RADIUS)) return "blocked";
    for (const m of hulls.of(r.id)) if (hits(m.worldX, m.worldY, MODULE_RADIUS)) return "blocked";
  }
  return null;
}

/** Rocks at their current, mined-down size. */
export function* rockObstacles(asteroids: Iterable<Asteroid>): Iterable<CircleObstacle> {
  for (const a of asteroids) {
    if (a.salvage) continue; // ships fly over it
    yield { x: a.view.container.x, y: a.view.container.y, radius: a.radius };
  }
}
