import { AOI_HYSTERESIS_U, AOI_RADIUS_U, ArenaState, type Player, isModule, jumpRange } from "@openspace/shared";
import type { StateView } from "@colyseus/schema";
import type { TickGrids } from "./spatial.js";

/** The part of a Colyseus client that decides what it is sent. */
export interface Viewer {
  sessionId: string;
  view?: StateView;
}

/**
 * Per-client AOI: walk every connected client, compute which entities lie
 * within `AOI_RADIUS_U` of their ship (with a small hysteresis band so
 * boundary-skating entities don't flicker), and update the client's
 * StateView accordingly. Entities outside the view aren't encoded into
 * that client's snapshot patches.
 *
 * A module is visible exactly when its ship is, since clients place it by
 * the ship's pose.
 *
 * A jump can land well outside that circle, so while a ship charges one its
 * client is also sent the rocks around where it would come down.
 *
 * Always-visible: the client's own ship, owned units, and owned modules
 * (so the camera entourage doesn't pop in/out as the ship moves).
 */
export function recomputeViews(
  state: ArenaState,
  grids: TickGrids,
  clients: Iterable<Viewer>,
  visibleByClient: Map<string, Set<string>>,
  /** Where a player is steering. */
  aimOf: (sessionId: string) => { x: number; y: number } | null = () => null,
) {
  const radius = AOI_RADIUS_U;
  const radiusSq = radius * radius;
  const outerSq = (radius + AOI_HYSTERESIS_U) * (radius + AOI_HYSTERESIS_U);

  // Index owned entities once, so each client walks only its own rather
  // than every unit and module in the room.
  const unitsByOwner = groupByOwner(state.units.values());
  const modulesByOwner = groupByOwner(state.modules.values());

  for (const client of clients) {
    const view = client.view;
    if (!view) continue;
    const sessionId = client.sessionId;
    const player = state.players.get(sessionId);
    if (!player) continue;

    const prev = visibleByClient.get(sessionId) ?? new Set<string>();
    const next = new Set<string>();

    // Own player + own units + own modules are always visible.
    view.add(player);
    next.add(sessionId);
    for (const u of unitsByOwner.get(sessionId) ?? []) {
      if (!prev.has(u.id)) view.add(u);
      next.add(u.id);
    }
    // Other entities — gated on AOI radius. Hysteresis: an entity that
    // was visible last tick stays visible until it crosses the outer
    // band. We query at outer radius and re-check below.
    grids.combatants.forEachInRadius(player.x, player.y, radius + AOI_HYSTERESIS_U, (c) => {
      // Entities killed after the grid rebuild are already culled from
      // state; don't add them to a view.
      if (c.hp <= 0 || next.has(c.id) || isModule(c)) return;
      const dx = c.x - player.x;
      const dy = c.y - player.y;
      const d2 = dx * dx + dy * dy;
      const wasVisible = prev.has(c.id);
      const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
      if (!visible) return;
      if (!wasVisible) view.add(c);
      next.add(c.id);
    });

    // A ship that dies in view stays there as a wreck in progress: clients
    // need it to show the hull coming apart. One that respawned this tick
    // isn't in the grid yet either.
    for (const [id, p] of state.players) {
      if (next.has(id) || !prev.has(id)) continue;
      if ((p.x - player.x) ** 2 + (p.y - player.y) ** 2 <= outerSq) next.add(id);
    }

    // Modules, with whichever ships made it into view.
    for (const [ownerId, modules] of modulesByOwner) {
      if (!next.has(ownerId)) continue;
      for (const m of modules) {
        if (!prev.has(m.id)) view.add(m);
        next.add(m.id);
      }
    }
    // Docked drones too: if they left the view as they docked, clients
    // couldn't tell that from being shot down.
    for (const [ownerId, units] of unitsByOwner) {
      if (!next.has(ownerId)) continue;
      for (const u of units) {
        if (!u.docked || next.has(u.id)) continue;
        if (!prev.has(u.id)) view.add(u);
        next.add(u.id);
      }
    }

    // Asteroids: same AOI gate, simpler (no team filter).
    grids.asteroids.forEachInRadius(player.x, player.y, radius + AOI_HYSTERESIS_U, (a) => {
      if (next.has(a.id)) return;
      const dx = a.x - player.x;
      const dy = a.y - player.y;
      const d2 = dx * dx + dy * dy;
      const wasVisible = prev.has(a.id);
      const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
      if (!visible) return;
      if (!wasVisible) view.add(a);
      next.add(a.id);
    });

    for (const at of landingLookout(player, aimOf(sessionId))) {
      const reach = LANDING_VIEW + AOI_HYSTERESIS_U;
      grids.asteroids.forEachInRadius(at.x, at.y, reach, (a) => {
        if (next.has(a.id)) return;
        const d = Math.hypot(a.x - at.x, a.y - at.y);
        const wasVisible = prev.has(a.id);
        if (d > (wasVisible ? reach : LANDING_VIEW)) return;
        if (!wasVisible) view.add(a);
        next.add(a.id);
      });
    }

    // Projectiles + wreckages aren't in the spatial grid (transient /
    // sparse). Linear walk — projectile cap is small (~600) so this stays
    // cheap; a dedicated grid is overkill at this scale.
    for (const [id, p] of state.projectiles) {
      if (next.has(id)) continue;
      const dx = p.x - player.x;
      const dy = p.y - player.y;
      const d2 = dx * dx + dy * dy;
      const wasVisible = prev.has(id);
      const visible = wasVisible ? d2 <= outerSq : d2 <= radiusSq;
      if (!visible) continue;
      if (!wasVisible) view.add(p);
      next.add(id);
    }
    for (const [id, w] of state.wreckages) {
      if (next.has(id)) continue;
      const dx = w.x - player.x;
      const dy = w.y - player.y;
      const d2 = dx * dx + dy * dy;
      const wasVisible = prev.has(id);
      // Your own stays in view at any distance, so you can find it again.
      const visible = w.ownerId === sessionId || d2 <= (wasVisible ? outerSq : radiusSq);
      if (!visible) continue;
      if (!wasVisible) view.add(w);
      next.add(id);
    }

    // Anything that was visible last tick but isn't this tick — remove
    // from the view. The `next` set is authoritative for this tick.
    for (const id of prev) {
      if (next.has(id)) continue;
      const ent =
        state.players.get(id) ??
        state.units.get(id) ??
        state.modules.get(id) ??
        state.asteroids.get(id) ??
        state.projectiles.get(id) ??
        state.wreckages.get(id);
      if (ent) view.remove(ent);
    }
    visibleByClient.set(sessionId, next);
  }
}

/** How far around a coming landing rocks are sent. */
const LANDING_VIEW = 1000;
/** Ticks of charge looked ahead, so they arrive before they matter. */
const LANDING_LEAD_TICKS = 15;

/** Points along a charging ship's jump whose surroundings its pilot needs:
 *  the landing spot, and the way back to what they can see already. */
function landingLookout(ship: Player, aim: { x: number; y: number } | null): { x: number; y: number }[] {
  if (ship.chargeSeq === 0 || ship.hp <= 0 || !aim) return [];
  const angle = Math.atan2(aim.y - ship.y, aim.x - ship.x);
  const range = jumpRange(ship.lastProcessedInputSeq - ship.chargeSeq + LANDING_LEAD_TICKS);
  const out: { x: number; y: number }[] = [];
  for (let d = range; d > AOI_RADIUS_U - LANDING_VIEW; d -= LANDING_VIEW) {
    out.push({ x: ship.x + Math.cos(angle) * d, y: ship.y + Math.sin(angle) * d });
  }
  return out;
}

function groupByOwner<T extends { ownerId: string }>(items: Iterable<T>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    let list = out.get(item.ownerId);
    if (!list) {
      list = [];
      out.set(item.ownerId, list);
    }
    list.push(item);
  }
  return out;
}
