import {
  isDerelict,
  asteroidRadius,
  ArenaState,
  MODULE_RADIUS,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  clamp,
  FORMATION_INNER_RADIUS,
  formationRadius,
  formationSlotOffset,
  shortestAngleDelta,
  lengthOf,
} from "@openspace/shared";
import type { Combatant, Unit } from "@openspace/shared";
import { type Front, placeFronts } from "./fronts.js";
import type { TickGrids } from "./spatial.js";

/**
 * Where every drone should be. The drones of a ship take their places from
 * fronts.ts. Those left behind at a wreck circle it in a sunflower disc
 * (layout in shared/src/formation.ts), which this module lays out. Either way
 * the simulation gets a target (position + velocity) per unit, and steering
 * toward it is `holdFormation`.
 */

/** Rim speed (u/s) of the parked spin. ω = RIM_SPEED / rimRadius, so the
 *  disc turns at the same gentle edge speed whatever its size. */
const RIM_SPEED = 40;
/** Anchor speed below which the disc spins at full rate. */
const SPIN_FREEZE_LO_SPEED = 30;
/** Anchor speed at and above which the disc stops spinning: units follow a
 *  moving ship rigidly rather than chasing slots that also rotate. */
const SPIN_FREEZE_HI_SPEED = 100;
/** Gap kept between a slot and the world edge (beyond the unit's radius). */
const WORLD_EDGE_MARGIN = 30;
/** Gap between a ship's outermost cell and its innermost escorts. */
const HULL_CLEARANCE = 60;
/** Proportional gain (1/s) of the formation controller: position error
 *  decays with time constant 1/K = 0.25 s. */
const FORMATION_GAIN = 4;

/** Per-anchor state, kept across ticks in `SimContext.formations`. */
export interface FormationState {
  /** Rigid rotation of the whole disc (radians). */
  angle: number;
  /** Member unit ids joined in state order; a change triggers reassignment. */
  memberKey: string;
  /** unit id → slot index. */
  slotOf: Map<string, number>;
  /** The arcs of its working drones (fronts.ts). */
  fronts: Map<string, Front>;
}

/** Where a unit should be this tick, and how fast that point is moving. */
export interface FormationTarget {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Top speed on the way there, if not the kind's formation speed. */
  speed?: number;
  /** Top speed over all, the place's own included. */
  limit?: number;
  /** The rock or ship it means to touch, so not one to steer around. */
  touchId?: string;
}

interface Anchor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Inner radius of the disc: clear of the anchor's own hull. */
  inner: number;
}

/** Anchor key for a unit: its wreckage while orphaned, else its owner. */
function anchorKeyOf(unit: Unit): string {
  return unit.wreckageId || unit.ownerId;
}

/**
 * Advance every formation one tick and return each live unit's target.
 * `ownerVelocity` reads a player's commanded velocity for this tick (the
 * anchor's feed-forward). Units whose anchor is gone get no target.
 */
export function planFormations(
  state: ArenaState,
  formations: Map<string, FormationState>,
  ownerVelocity: (ownerId: string) => { x: number; y: number },
  hullRadiusOf: (ownerId: string) => number,
  threatTo: (ownerId: string) => { x: number; y: number } | null,
  velocityOf: (c: Combatant) => { x: number; y: number },
  dt: number,
  /** How far a ship's hull reaches from its core toward `bearing`. Without
   *  it a hull counts as round. */
  edgeOf?: (ownerId: string, bearing: number) => number,
): Map<string, FormationTarget> {
  const groups = new Map<string, Unit[]>();
  for (const u of state.units.values()) {
    if (u.hp <= 0 || u.docked || u.returning) continue;
    const key = anchorKeyOf(u);
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(u);
  }

  for (const key of formations.keys()) {
    if (!groups.has(key)) formations.delete(key);
  }

  const targets = new Map<string, FormationTarget>();
  for (const [key, members] of groups) {
    const anchor = resolveAnchor(state, members[0]!, ownerVelocity, hullRadiusOf);
    if (!anchor) continue;

    let f = formations.get(key);
    if (!f) {
      f = { angle: 0, memberKey: "", slotOf: new Map(), fronts: new Map() };
      formations.set(key, f);
    }
    if (!members[0]!.wreckageId) {
      const ship = {
        id: key,
        x: anchor.x,
        y: anchor.y,
        vx: anchor.vx,
        vy: anchor.vy,
        hullRadius: hullRadiusOf(key),
        edgeAt: edgeOf && ((bearing: number) => edgeOf(key, bearing)),
        threat: threatTo(key),
      };
      placeFronts(state, ship, members, f.fronts, velocityOf, dt, targets);
      for (const u of members) {
        const t = targets.get(u.id);
        if (t) keepOffEdge(t, u);
      }
      continue;
    }
    const units = members;
    const memberKey = units.map((u) => u.id).join(",");
    if (memberKey !== f.memberKey) {
      f.slotOf = assignSlots(units, anchor, f);
      f.memberKey = memberKey;
    }

    const speed = lengthOf(anchor.vx, anchor.vy);
    const spin = clamp(
      1 - (speed - SPIN_FREEZE_LO_SPEED) / (SPIN_FREEZE_HI_SPEED - SPIN_FREEZE_LO_SPEED),
      0,
      1,
    );
    const omega = (RIM_SPEED / formationRadius(units.length, anchor.inner)) * spin;
    f.angle += omega * dt;

    for (const u of units) {
      const off = formationSlotOffset(f.slotOf.get(u.id) ?? 0, f.angle, anchor.inner);
      const target: FormationTarget = {
        x: anchor.x + off.x,
        y: anchor.y + off.y,
        // Rigid-body velocity of the slot: anchor velocity + ω × offset.
        vx: anchor.vx - omega * off.y,
        vy: anchor.vy + omega * off.x,
      };
      keepOffEdge(target, u);
      targets.set(u.id, target);
    }
  }
  return targets;
}

/**
 * The world edge kills, so a place never lies past it. A place pinned to the
 * edge doesn't move along that axis: carrying the anchor's velocity there would
 * push the unit past it (by v/FORMATION_GAIN) and into the edge.
 */
function keepOffEdge(target: FormationTarget, unit: Unit) {
  const margin = (UNIT_KIND_META[unit.kind]?.contactRadius ?? 0) + WORLD_EDGE_MARGIN;
  const x = clamp(target.x, margin, WORLD_WIDTH - margin);
  const y = clamp(target.y, margin, WORLD_HEIGHT - margin);
  if (x !== target.x) target.vx = 0;
  if (y !== target.y) target.vy = 0;
  target.x = x;
  target.y = y;
}

function resolveAnchor(
  state: ArenaState,
  unit: Unit,
  ownerVelocity: (ownerId: string) => { x: number; y: number },
  hullRadiusOf: (ownerId: string) => number,
): Anchor | null {
  if (unit.wreckageId) {
    const w = state.wreckages.get(unit.wreckageId);
    return w ? { x: w.x, y: w.y, vx: 0, vy: 0, inner: FORMATION_INNER_RADIUS } : null;
  }
  const owner = state.players.get(unit.ownerId);
  if (!owner) return null;
  const v = ownerVelocity(owner.id);
  const inner = Math.max(FORMATION_INNER_RADIUS, hullRadiusOf(owner.id) + HULL_CLEARANCE);
  return { x: owner.x, y: owner.y, vx: v.x, vy: v.y, inner };
}

/**
 * Hand out slots 0..n-1. Units are banded by `formationTier` (lower tiers
 * take the inner indices). Within a band, a unit keeps its previous slot
 * when that slot is still in the band; displaced units and newcomers then
 * take the nearest free slot. A spawn or death therefore moves at most one
 * unit per band: shifting a band by one index changes its slot set by
 * exactly one position.
 */
function assignSlots(units: Unit[], anchor: Anchor, f: FormationState): Map<string, number> {
  const tierOf = (u: Unit) => UNIT_KIND_META[u.kind]?.formationTier ?? 999;
  const ordered = [...units].sort((a, b) => tierOf(a) - tierOf(b) || a.slotIndex - b.slotIndex);

  const out = new Map<string, number>();
  let start = 0;
  while (start < ordered.length) {
    const tier = tierOf(ordered[start]!);
    let end = start;
    while (end < ordered.length && tierOf(ordered[end]!) === tier) end++;
    assignBand(ordered.slice(start, end), start, anchor, f, out);
    start = end;
  }
  return out;
}

function assignBand(
  band: Unit[],
  firstSlot: number,
  anchor: Anchor,
  f: FormationState,
  out: Map<string, number>,
) {
  const lastSlot = firstSlot + band.length; // exclusive
  const taken = new Set<number>();
  const unplaced: Unit[] = [];
  for (const u of band) {
    const prev = f.slotOf.get(u.id);
    if (prev !== undefined && prev >= firstSlot && prev < lastSlot) {
      taken.add(prev);
      out.set(u.id, prev);
    } else {
      unplaced.push(u);
    }
  }
  // `band` is in spawn order, so older units pick first.
  for (const u of unplaced) {
    let best = -1;
    let bestD2 = Infinity;
    for (let index = firstSlot; index < lastSlot; index++) {
      if (taken.has(index)) continue;
      const off = formationSlotOffset(index, f.angle, anchor.inner);
      const d2 = (anchor.x + off.x - u.x) ** 2 + (anchor.y + off.y - u.y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = index;
      }
    }
    taken.add(best);
    out.set(u.id, best);
  }
}

/**
 * Formation steering: follow the slot's own velocity (feed-forward) plus a
 * proportional correction toward it, capped at `maxCorrection`. First order,
 * so a unit eases onto its slot without overshoot and sits still on it with
 * no dead band to twitch across.
 */
export function holdFormation(
  unit: { x: number; y: number },
  target: FormationTarget,
  maxCorrection: number,
): { vx: number; vy: number } {
  let cx = (target.x - unit.x) * FORMATION_GAIN;
  let cy = (target.y - unit.y) * FORMATION_GAIN;
  const mag = lengthOf(cx, cy);
  if (mag > maxCorrection) {
    cx *= maxCorrection / mag;
    cy *= maxCorrection / mag;
  }
  const vx = target.vx + cx;
  const vy = target.vy + cy;
  const over = target.limit ? lengthOf(vx, vy) / target.limit : 0;
  return over > 1 ? { vx: vx / over, vy: vy / over } : { vx, vy };
}

/** Gap kept between a detouring unit and an obstacle's surface. */
const OBSTACLE_CLEARANCE = 8;
/** And from the circle around a whole rock. */
export const DETOUR_CLEARANCE = 12;

/** Largest obstacle radius, so one grid query finds every candidate. */
const MAX_OBSTACLE_RADIUS = MODULE_RADIUS;

/** A whole ship as something to go around. */
export interface SolidShip {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

/**
 * Detour for a formation unit whose way to its slot is blocked by a solid
 * obstacle (an asteroid or an enemy module; its own ship and the derelict
 * let it through). Returns null when the path is clear, so the caller uses
 * `holdFormation`.
 *
 * Blocked means the straight path to the slot crosses the obstacle's
 * inflated circle, or the slot itself lies inside it. The detour is a
 * velocity in the obstacle's polar frame: a tangential part that circles
 * toward the slot's side and slows as it reaches the slot's angle, and a
 * radial part that holds the unit on the inflated rim. A slot buried in a
 * rock therefore parks its unit on the rim nearest it, and a formation
 * sweeping over a rock flows around it. Pushing the slot target out of the
 * rock doesn't work: that target flips from the near rim to the far one as
 * the formation passes, and units drive straight through. Chasing a
 * waypoint on the rim doesn't either: the pursuit spirals inward.
 *
 * Other ships are gone around in one piece, in their own moving frame. Going
 * around them a part at a time caught units in the notches of a hull, and the
 * ship then carried them off. Only a slot in among a hull's parts, as when two
 * ships touch, is reached by going around single parts.
 */
export function detourVelocity(
  unit: Unit,
  target: FormationTarget,
  unitRadius: number,
  grids: TickGrids,
  maxSpeed: number,
  ships: SolidShip[],
): { vx: number; vy: number } | null {
  const sx = unit.x;
  const sy = unit.y;
  const dx = target.x - sx;
  const dy = target.y - sy;
  const len2 = dx * dx + dy * dy;
  const pad = unitRadius + OBSTACLE_CLEARANCE;

  // The blocking obstacle closest to the unit along its path.
  let block: { cx: number; cy: number; vx: number; vy: number; r: number; t: number } | null = null;
  const consider = (cx: number, cy: number, radius: number, vx = 0, vy = 0, room = pad) => {
    const r = radius + room;
    const t = len2 > 1e-9 ? clamp(((cx - sx) * dx + (cy - sy) * dy) / len2, 0, 1) : 0;
    const px = sx + dx * t - cx;
    const py = sy + dy * t - cy;
    if (px * px + py * py >= r * r) return;
    // One it is leaving isn't in the way, even while still up against it: a
    // full miner starts for home from the face of its rock.
    if (t === 0 && lengthOf(target.x - cx, target.y - cy) >= r) return;
    if (!block || t < block.t) block = { cx, cy, vx, vy, r, t };
  };
  const midX = sx + dx / 2;
  const midY = sy + dy / 2;
  const reach = Math.sqrt(len2) / 2 + MAX_OBSTACLE_RADIUS + pad;
  grids.asteroids.forEachInRadius(midX, midY, reach, (a) => {
    // Around its own rock too, but right along its face.
    if (a.hp > 0) consider(a.x, a.y, asteroidRadius(a.radius, a.hp, a.maxHp), 0, 0, a.id === target.touchId ? unitRadius + 1 : pad);
  });
  let among = false;
  for (const s of ships) {
    if (s.id === unit.ownerId || s.id === target.touchId) continue;
    if (lengthOf(target.x - s.x, target.y - s.y) < s.radius + pad) among = true;
    else consider(s.x, s.y, s.radius, s.vx, s.vy);
  }
  if (among) {
    grids.modules.forEachInRadius(midX, midY, reach, (s) => {
      if (s.hp > 0 && s.ownerId !== unit.ownerId && !isDerelict(s.ownerId)) consider(s.x, s.y, MODULE_RADIUS);
    });
  }
  if (!block) return null;

  return aroundCircle(unit, target, block, maxSpeed);
}

/** Fly around a circle toward `target`, holding to its rim. */
export function aroundCircle(
  { x: sx, y: sy }: { x: number; y: number },
  target: { x: number; y: number; vx: number; vy: number },
  { cx, cy, vx, vy, r }: { cx: number; cy: number; vx: number; vy: number; r: number },
  maxSpeed: number,
): { vx: number; vy: number } {
  const ru = lengthOf(sx - cx, sy - cy);
  // Outward normal at the unit, and the tangent turning toward the slot.
  const nx = ru > 1e-6 ? (sx - cx) / ru : 1;
  const ny = ru > 1e-6 ? (sy - cy) / ru : 0;
  const delta = shortestAngleDelta(
    Math.atan2(ny, nx),
    Math.atan2(target.y - cy, target.x - cx),
  );
  const turn = delta >= 0 ? 1 : -1;
  const tx = -ny * turn;
  const ty = nx * turn;

  // Around the rim, easing in over the remaining arc; plus the slot's own
  // motion along the tangent (its radial part would push into the rock).
  const along = Math.min(maxSpeed, FORMATION_GAIN * Math.abs(delta) * r) + (target.vx - vx) * tx + (target.vy - vy) * ty;
  // Back onto the rim from either side.
  const out = clamp(FORMATION_GAIN * (r - ru), -maxSpeed, maxSpeed);
  return { vx: vx + tx * along + nx * out, vy: vy + ty * along + ny * out };
}
