import {
  type ArenaState,
  type Asteroid,
  type Combatant,
  type Unit,
  UNIT_KIND_META,
  asteroidRadius,
  clamp,
  isUnit,
  lookupCombatant,
  shortestAngleDelta,
  teamOf,
  lengthOf,
  droneStats,
  AFTERBURN_RANGE,
} from "@openspace/shared";
import type { FormationTarget } from "./formation.js";

/**
 * How every working drone moves. There is one rule for all kinds: a drone
 * holds a place on an arc, and the arc goes where the work is.
 *
 * An arc moves as one. Its center and its facing follow what they are tied to
 * as damped springs, on top of that thing's own velocity, and it swings a
 * little so it never looks parked. A drone only ever steers for its place
 * (`holdFormation`), so none of them chooses between "closer" and "back off",
 * which is what makes a drone shake when its target moves.
 *
 * What differs between kinds is in POSTS: where the arc is, and how it swings.
 * With no work a drone waits on the ring around its ship.
 */

/** Where a kind's arc is.
 *
 *   line     around the target, on the ship's side of it, at `standoff`
 *   guard    around the ship, on the side of the enemy
 *   screen   close against the hull on that side, spreading around it
 *   cover    around the rest of the ship
 *   beside   at the hull's edge next to a patient, or by a drone being mended
 *   surface  on the face of a rock
 *   strike   straight into the target, each from its own bearing
 */
type Station = "line" | "guard" | "screen" | "cover" | "beside" | "surface" | "strike";

interface Post {
  station: Station;
  /** Distance from the center, as a share of the kind's reach. */
  standoff?: number;
  /** Farthest it may be from its target, as a share of its reach. */
  reach?: number;
  /** How far the arc swings to each side (degrees), and how fast (u/s). */
  sway: { degrees: number; speed: number };
}

export const POSTS: Record<string, Post> = {
  // The gun line swings wide: that is what makes it hard to hit.
  gunner: { station: "line", standoff: 0.75, reach: 0.9, sway: { degrees: 24, speed: 120 } },
  laser: { station: "guard", standoff: 0.85, reach: 0.9, sway: { degrees: 7, speed: 16 } },
  // Close in, so its bubble is over the side of the hull that is being shot at.
  shielder: { station: "screen", sway: { degrees: 5, speed: 10 } },
  repair: { station: "beside", standoff: 0.5, reach: 0.7, sway: { degrees: 5, speed: 10 } },
  miner: { station: "surface", sway: { degrees: 4, speed: 4 } },
  rammer: { station: "strike", sway: { degrees: 0, speed: 0 } },
};
const WAITING: Post = { station: "cover", sway: { degrees: 12, speed: 24 } };

/** Space between neighbors on an arc, and between one arc and the next. */
const SPACING = 44;
const RANK_DEPTH = 40;
/** An arc opens this wide before a second rank starts, and once there are
 *  MAX_RANKS it opens further. */
const FRONT_SPAN = (140 * Math.PI) / 180;
const MAX_RANKS = 3;
/** How fast (1/s) a front's center and facing settle. Critically damped. */
const CENTER_RATE = 6;
const FACING_RATE = 5;
/** Gaps from the edge of the hull: repair drones close in, escorts outside. */
const REPAIR_GAP = 28;
const ESCORT_GAP = 68;
/** How far off the hull the shielders hold, and how far apart: their bubbles
 *  overlap a little, and go around the ship before they pile up. */
const SCREEN_GAP = 16;
/** And no closer to the core than this, so a small ship's don't crowd it. */
const SCREEN_MIN = 72;
const SCREEN_SPACING = 120;
/** Room a line leaves around its own ship and escorts. */
const LANE = 30;
/** Miners sit this far off their rock, well within their reach, this close. */
const ROCK_GAP = 3;
const ROCK_SPACING = 25;
/** Rammers come in over this wide a front, */
const STRIKE_SPAN = (40 * Math.PI) / 180;
/** and steer for a point this far ahead of them, so they don't slow down. */
const STRIKE_LEAD = 160;

/** One arc's motion, kept across ticks. */
export interface Front {
  /** Center, and its velocity on top of what it is tied to. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  turn: number;
  sway: number;
  /** Members from one end of the arc to the other. */
  order: string[];
}

export interface FrontShip {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRadius: number;
  /** How far the hull reaches toward a bearing, where it is known. */
  edgeAt?: (bearing: number) => number;
  /** What its escorts should face, or null to stay as they are. */
  threat: { x: number; y: number } | null;
}

interface Aim {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number | null;
}

/** Follow `aim`, starting on it. */
function advance(fronts: Map<string, Front>, key: string, aim: Aim, dt: number): Front {
  let f = fronts.get(key);
  if (!f) {
    f = { x: aim.x, y: aim.y, vx: 0, vy: 0, facing: aim.facing ?? 0, turn: 0, sway: 0, order: [] };
    fronts.set(key, f);
    return f;
  }
  f.x += aim.vx * dt;
  f.y += aim.vy * dt;
  f.vx += (CENTER_RATE * CENTER_RATE * (aim.x - f.x) - 2 * CENTER_RATE * f.vx) * dt;
  f.vy += (CENTER_RATE * CENTER_RATE * (aim.y - f.y) - 2 * CENTER_RATE * f.vy) * dt;
  f.x += f.vx * dt;
  f.y += f.vy * dt;
  const off = aim.facing === null ? 0 : shortestAngleDelta(f.facing, aim.facing);
  f.turn += (FACING_RATE * FACING_RATE * off - 2 * FACING_RATE * f.turn) * dt;
  f.facing += f.turn * dt;
  return f;
}

/** A place on a front: bearing from its facing, and distance from its center. */
interface Place {
  bearing: number;
  radius: number;
}

/** `n` places on arcs of about `radius`, from one end to the other. */
export function arcPlaces(n: number, radius: number, ranks: readonly number[] = [0, 1, 2]): Place[] {
  const radii = ranks.slice(0, MAX_RANKS).map((r) => Math.max(SPACING, radius + r * RANK_DEPTH));
  const room = (span: number, r: number) => Math.floor((span * r) / SPACING + 1e-6) + 1;
  // One rank until it is full, then the next. All full: open the arc.
  let span = FRONT_SPAN;
  const total = () => radii.reduce((sum, r) => sum + room(span, r), 0);
  while (total() < n && span < 2 * Math.PI - 0.6) span += 0.1;
  const crowded = Math.max(1, n / total());
  const places: Place[] = [];
  let left = n;
  for (const r of radii) {
    const count = Math.min(left, Math.ceil(room(span, r) * crowded));
    const step = SPACING / r / crowded;
    for (let i = 0; i < count; i++) places.push({ bearing: (i - (count - 1) / 2) * step, radius: r });
    left -= count;
  }
  return places.sort((a, b) => a.bearing - b.bearing);
}

/** Members in arc order. Who is already on it keeps their turn, so nobody
 *  crosses anyone; a newcomer joins at its own bearing. */
function arrange(f: Front, units: Unit[], facing: number): Unit[] {
  const bearing = (u: Unit) => shortestAngleDelta(facing, Math.atan2(u.y - f.y, u.x - f.x));
  const here = new Map(units.map((u) => [u.id, u]));
  const line = f.order.map((id) => here.get(id)).filter((u) => u !== undefined);
  const placed = new Set(line.map((u) => u.id));
  for (const u of units) {
    if (placed.has(u.id)) continue;
    const at = line.findIndex((o) => bearing(o) > bearing(u));
    line.splice(at < 0 ? line.length : at, 0, u);
  }
  f.order = line.map((u) => u.id);
  return line;
}

/** Place `units` on `f`, moving with what it is tied to. */
function hold(
  f: Front,
  units: Unit[],
  places: Place[],
  tied: { vx: number; vy: number },
  sway: Post["sway"],
  dt: number,
  out: Map<string, FormationTarget>,
  how: Partial<FormationTarget> = {},
  /** In place of each place's own radius: how far out to stand toward a bearing. */
  radiusAt?: (bearing: number) => number,
) {
  let angle = 0;
  let turn = f.turn;
  if (sway.degrees > 0 && places.length > 0) {
    const wide = (sway.degrees * Math.PI) / 180;
    const rate = sway.speed / (places[0]!.radius * wide);
    f.sway = (f.sway + rate * dt) % (2 * Math.PI);
    angle = wide * Math.sin(f.sway);
    turn += wide * rate * Math.cos(f.sway);
  }
  const facing = f.facing + angle;
  arrange(f, units, facing).forEach((u, i) => {
    const p = places[i]!;
    const radius = radiusAt ? radiusAt(facing + p.bearing) : p.radius;
    const ox = Math.cos(facing + p.bearing) * radius;
    const oy = Math.sin(facing + p.bearing) * radius;
    out.set(u.id, { x: f.x + ox, y: f.y + oy, vx: tied.vx + f.vx - turn * oy, vy: tied.vy + f.vy + turn * ox, ...how });
  });
}

/** `n` places spread over `span`, no closer than `spacing` if there is room. */
function evenPlaces(n: number, radius: number, span: number): Place[] {
  return Array.from({ length: n }, (_, i) => ({ bearing: ((i + 0.5) / n - 0.5) * span, radius }));
}

/** `slot`, or if `target` is out of `reach` from there, the nearest place to
 *  it that isn't. */
export function withinReach(
  slot: FormationTarget,
  target: { x: number; y: number; vx: number; vy: number },
  reach: number,
): FormationTarget {
  const dx = slot.x - target.x;
  const dy = slot.y - target.y;
  const far = lengthOf(dx, dy);
  if (far <= reach) return slot;
  const nx = dx / far;
  const ny = dy / far;
  // It turns around the target as the slot does, at its own distance.
  const across = ((slot.vy - target.vy) * nx - (slot.vx - target.vx) * ny) * (reach / far);
  return {
    ...slot,
    x: target.x + nx * reach,
    y: target.y + ny * reach,
    vx: target.vx - ny * across,
    vy: target.vy + nx * across,
  };
}

interface Job {
  kind: string;
  units: Unit[];
  targets: Combatant[];
}

/** What a drone's arc is shared by: who shoots at the same ship, or at its
 *  drones, who mends the same thing, who mines the same rock. */
function jobKey(kind: string, station: Station, target: Combatant): string {
  if (station === "line" || station === "guard") return `${kind} ${teamOf(target)} ${isUnit(target) ? "drones" : "ship"}`;
  return `${kind} ${target.id}`;
}

/** Put a ship's drones on their arcs, into `out`. */
export function placeFronts(
  state: ArenaState,
  ship: FrontShip,
  units: Unit[],
  fronts: Map<string, Front>,
  velocityOf: (c: Combatant) => { x: number; y: number },
  dt: number,
  out: Map<string, FormationTarget>,
) {
  const guards: Unit[] = [];
  const screens: Unit[] = [];
  const waiting: Unit[] = [];
  const jobs = new Map<string, Job>();
  const mines = new Map<string, { rock: Asteroid; units: Unit[] }>();
  const ring = ship.hullRadius + ESCORT_GAP;
  const orderedId = state.players.get(ship.id)?.focusTargetId ?? "";
  for (const u of units) {
    const post = POSTS[u.kind];
    const rock = post?.station === "surface" ? state.asteroids.get(u.targetId) : undefined;
    const target = u.targetId && !rock ? lookupCombatant(state, u.targetId) : undefined;
    if (rock) {
      const mine = mines.get(rock.id);
      if (mine) mine.units.push(u);
      else mines.set(rock.id, { rock, units: [u] });
    } else if (post?.station === "guard" && !(target && target.id === orderedId && isBeyond(ship, target, ring + reachOf(u) * (post.standoff ?? 1)))) {
      guards.push(u);
    } else if (post?.station === "screen") screens.push(u);
    else if (!post || !target || post.station === "cover") waiting.push(u);
    else {
      const key = jobKey(u.kind, post.station, target);
      const job = jobs.get(key);
      if (job) {
        job.units.push(u);
        job.targets.push(target);
      } else jobs.set(key, { kind: u.kind, units: [u], targets: [target] });
    }
  }
  const used = new Set([...jobs.keys(), ...mines.keys(), "guard", "screen", "cover"]);
  for (const key of fronts.keys()) if (!used.has(key)) fronts.delete(key);

  // Around the ship: guards toward the enemy, everyone else over the rest.
  const threat = ship.threat ? Math.atan2(ship.threat.y - ship.y, ship.threat.x - ship.x) : null;
  const guardPlaces = arcPlaces(guards.length, ring);
  const guard = advance(fronts, "guard", { ...ship, facing: threat }, dt);
  hold(guard, guards, guardPlaces, ship, POSTS.laser!.sway, dt, out);
  const near = Math.max(SCREEN_MIN, ship.hullRadius + SCREEN_GAP);
  const around = Math.min(2 * Math.PI, (screens.length * SCREEN_SPACING) / near);
  const screen = advance(fronts, "screen", { ...ship, facing: threat }, dt);
  // Off the hull where it really ends on that side: a long ship isn't round.
  const edgeAt = ship.edgeAt;
  const off = edgeAt && ((bearing: number) => Math.max(SCREEN_MIN, edgeAt(bearing) + SCREEN_GAP));
  hold(screen, screens, evenPlaces(screens.length, near, around), ship, POSTS.shielder!.sway, dt, out, {}, off);
  const cover = advance(fronts, "cover", { ...ship, facing: guard.facing + Math.PI }, dt);
  const open = guards.length ? 2 * Math.PI - FRONT_SPAN : 2 * Math.PI;
  const n = waiting.length;
  const covering = (open * ring) / Math.max(1, n) < SPACING ? arcPlaces(n, ring) : evenPlaces(n, ring, open);
  hold(cover, waiting, covering, ship, WAITING.sway, dt, out);
  // How far from the ship's center a line has to keep.
  const taken = guards.length ? Math.max(...guardPlaces.map((p) => p.radius)) : ship.hullRadius;

  for (const [id, { rock, units: miners }] of mines) {
    const size = asteroidRadius(rock.radius, rock.hp, rock.maxHp) + UNIT_KIND_META.miner!.contactRadius + ROCK_GAP;
    const facing = Math.atan2(ship.y - rock.y, ship.x - rock.x);
    const at = { x: rock.x, y: rock.y, vx: 0, vy: 0 };
    const f = advance(fronts, id, { ...at, facing }, dt);
    const span = Math.min(2 * Math.PI, (miners.length * ROCK_SPACING) / size);
    hold(f, miners, evenPlaces(miners.length, size, span), at, POSTS.miner!.sway, dt, out, { touchId: id });
  }

  for (const [key, job] of jobs) {
    const count = job.units.length;
    const post = POSTS[job.kind]!;
    const at = { x: 0, y: 0, vx: 0, vy: 0 };
    for (const t of job.targets) {
      const v = velocityOf(t);
      at.x += t.x / count;
      at.y += t.y / count;
      at.vx += v.x / count;
      at.vy += v.y / count;
    }
    const reach = reachOf(job.units[0]!);
    const homeward = Math.atan2(ship.y - at.y, ship.x - at.x);
    const stats = droneStats(job.kind, job.units[0]!.level);
    const how = { speed: stats.speed };
    if (post.station === "strike") {
      const f = advance(fronts, key, { ...at, facing: homeward }, dt);
      const lanes = evenPlaces(count, 1, Math.min(STRIKE_SPAN, count * 0.2));
      arrange(f, job.units, f.facing).forEach((u, i) => {
        const bearing = f.facing + lanes[i]!.bearing;
        // Past zero is out the far side: it goes in at full speed.
        const r = lengthOf(u.x - at.x, u.y - at.y) - STRIKE_LEAD;
        // An afterburner lights on the way in.
        const speed = r < AFTERBURN_RANGE ? stats.approachSpeed : stats.speed;
        out.set(u.id, {
          ...at,
          x: at.x + Math.cos(bearing) * r,
          y: at.y + Math.sin(bearing) * r,
          speed,
          limit: speed,
          touchId: teamOf(job.targets[0]!),
        });
      });
      continue;
    }
    if (post.station === "beside") {
      const patient = job.targets[0]!;
      const own = !isUnit(patient) && teamOf(patient) === ship.id;
      const aim = own ? { ...ship, facing: homeward + Math.PI } : { ...at, facing: homeward };
      const radius = own ? ship.hullRadius + REPAIR_GAP : reach * (post.standoff ?? 1);
      hold(advance(fronts, key, aim, dt), job.units, arcPlaces(count, radius), aim, post.sway, dt, out, how);
    } else {
      const f = advance(fronts, key, { ...at, facing: homeward }, dt);
      const places = arcPlaces(count, reach * (post.standoff ?? 1), [0, 1, -1]);
      partAround(places, lengthOf(ship.x - f.x, ship.y - f.y), taken);
      hold(f, job.units, places, at, post.sway, dt, out, how);
    }
    // Never out of reach of its own target.
    job.units.forEach((u, i) => {
      const t = job.targets[i]!;
      const v = velocityOf(t);
      out.set(u.id, withinReach(out.get(u.id)!, { x: t.x, y: t.y, vx: v.x, vy: v.y }, reach * (post.reach ?? 1)));
    });
  }
}

/** How far a drone's gun or beam reaches. */
function reachOf(u: Unit): number {
  const stats = droneStats(u.kind, u.level);
  return stats.range || stats.repairRange;
}

function isBeyond(from: { x: number; y: number }, to: { x: number; y: number }, distance: number): boolean {
  return lengthOf(to.x - from.x, to.y - from.y) > distance;
}

/** Open a line in the middle where its own ship, `away` from the center and
 *  taking up `taken`, would stand in it: half goes to each side. */
function partAround(places: Place[], away: number, taken: number) {
  const outer = Math.max(...places.map((p) => p.radius));
  const half = Math.asin(clamp((taken + LANE) / Math.max(1, away), 0, 1));
  const gap = half * clamp((outer + taken + 2 * LANE - away) / (2 * LANE), 0, 1);
  if (gap > 0) for (const p of places) p.bearing += p.bearing < 0 ? -gap : gap;
}
