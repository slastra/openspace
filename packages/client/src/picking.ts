import { MODULE_RADIUS, PLAYER_CONTACT_RADIUS, UNIT_KIND_META } from "@openspace/shared";
import type { Asteroid } from "./entities/asteroids.js";
import type { Module } from "./entities/modules.js";
import type { RemotePlayer } from "./entities/players.js";
import type { Rocks } from "./entities/rocks.js";
import type { Unit } from "./entities/units.js";

/** Where something is drawn. That is where the pilot clicked. */
interface Drawn {
  view: { container: { x: number; y: number } };
}

/** Slack on click radii — small units (~9u) are hard to nail at zoom-out,
 *  so each candidate's hit radius is multiplied by this. */
const PICK_PADDING = 1.4;

/**
 * Pick a click target for designation. Iterates enemy units → enemy
 * modules → remote players → salvage → blocks of rock and returns the first hit.
 * Friendly entities (own units / modules / self) are skipped — server
 * would reject them anyway, so we don't bother sending. Returns null
 * when the click hit nothing pickable.
 */
export function pickTarget(
  x: number,
  y: number,
  units: ReadonlyMap<string, Pick<Unit, "id" | "ownerId" | "docked" | "kind"> & Drawn>,
  modules: ReadonlyMap<string, Pick<Module, "id" | "ownerId" | "worldX" | "worldY">>,
  remotes: ReadonlyMap<string, Pick<RemotePlayer, "id" | "hp" | "renderedX" | "renderedY">>,
  asteroids: ReadonlyMap<string, Pick<Asteroid, "id" | "radius"> & Drawn>,
  rocks: Pick<Rocks, "spotAt"> | null,
  ownerId: string,
): { id: string } | null {
  // Enemy units first — small + numerous, want them most pickable.
  for (const u of units.values()) {
    if (u.ownerId === ownerId || u.docked) continue;
    const meta = UNIT_KIND_META[u.kind];
    if (!meta) continue;
    const r = meta.contactRadius * PICK_PADDING;
    const dx = u.view.container.x - x;
    const dy = u.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: u.id };
  }
  for (const s of modules.values()) {
    if (s.ownerId === ownerId) continue;
    // No padding: neighbors touch, so slack would pick the wrong one.
    const r = MODULE_RADIUS;
    const dx = s.worldX - x;
    const dy = s.worldY - y;
    if (dx * dx + dy * dy <= r * r) return { id: s.id };
  }
  // Remote player ships (any non-self).
  for (const r of remotes.values()) {
    const rad = PLAYER_CONTACT_RADIUS * PICK_PADDING;
    const dx = r.renderedX - x;
    const dy = r.renderedY - y;
    if (r.hp > 0 && dx * dx + dy * dy <= rad * rad) return { id: r.id };
  }
  // Salvage and rocks last: large ones otherwise eat clicks meant for the
  // turret in front of them.
  for (const a of asteroids.values()) {
    const r = a.radius * PICK_PADDING;
    const dx = a.view.container.x - x;
    const dy = a.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: a.id };
  }
  const spot = rocks?.spotAt(x, y);
  return spot ? { id: spot } : null;
}
