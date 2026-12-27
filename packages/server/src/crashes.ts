import {
  ArenaState,
  PLAYER_CONTACT_RADIUS,
  MODULE_CELL,
  MODULE_RADIUS,
  cellToWorld,
  type HullPose,
  isSpared,
  isDerelict,
  CRASH_AGAIN_TICKS,
  CRASH_ARMOR_DEALS,
  CRASH_ARMOR_TAKES,
  CRASH_CELLS,
  CRASH_MIN_SPEED,
  ROCK_DAMAGE_PER_SPEED,
  lerp,
  crashEffect,
  contactSteps,
  shortestAngleDelta,
  CircleObstacle,
  resolveHull,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  Combatant,
  clamp,
  contactRadiusOf,
  isModule,
  type Player,
} from "@openspace/shared";
import { BodyRef, bodyPosition, setBodyPosition } from "./physics.js";
import { type SimContext, type Hull, hullOf, damage } from "./simulation.js";

/** Farthest two ships are pushed apart in one tick, so a hull wedged into a
 *  pileup slides out instead of jumping. */
const MAX_SHIP_PUSH = MODULE_CELL;

/** Ships this much farther apart than touching are looked at for contact. */
const SHIP_PAIR_SLACK = 40;

/**
 * Push ships that overlap apart, the lighter one farther. Rapier stops
 * them driving into each other, but turning is set directly, so a hull
 * rotating against another would sweep its cells right through it.
 */
export function separateShips(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  for (const [pair, until] of ctx.crashedUntil) if (ctx.tickIndex >= until) ctx.crashedUntil.delete(pair);
  const ships: MovingShip[] = [];
  for (const [id, player] of state.players) {
    const ref = bodyRefs.get(id);
    if (!ref || player.hp <= 0) continue;
    const to = bodyPosition(ref.body);
    ships.push({
      player,
      body: ref.body,
      to: { ...to, rotation: player.rotation },
      pose: { ...to, rotation: player.rotation },
      hull: hullOf(ctx, id),
      turn: shortestAngleDelta(player.lastRotation, player.rotation),
    });
  }
  const pairs: [MovingShip, MovingShip][] = [];
  // Last, so it is always the second of a pair (partShips).
  ships.sort((a, b) => Number(isDerelict(a.player.id)) - Number(isDerelict(b.player.id)));
  ships.forEach((a, i) => {
    for (const b of ships.slice(i + 1)) {
      const reach = a.hull.radius + b.hull.radius + SHIP_PAIR_SLACK;
      if (Math.hypot(a.to.x - b.to.x, a.to.y - b.to.y) < reach) pairs.push([a, b]);
    }
  });
  if (pairs.length === 0) return;
  // Fly this tick again in small steps, parting them after each. Letting them
  // sink in a whole tick's worth first made two interlocked hulls hop from
  // one side of a notch to the other, tick after tick.
  const close = new Set(pairs.flat());
  let travel = 0;
  for (const s of close) {
    const { player, to, hull, turn } = s;
    travel = Math.max(travel, Math.hypot(to.x - player.x, to.y - player.y) + Math.abs(turn) * hull.radius);
    s.pose = { x: player.x, y: player.y, rotation: player.lastRotation };
  }
  const steps = contactSteps(travel);
  for (let n = 1; n <= steps; n++) {
    for (const s of close) {
      s.pose.x += (s.to.x - s.player.x) / steps;
      s.pose.y += (s.to.y - s.player.y) / steps;
      s.pose.rotation = s.player.lastRotation + (s.turn * n) / steps;
    }
    for (const [a, b] of pairs) partShips(a, b, steps, state, ctx);
  }
  for (const s of close) setBodyPosition(s.body, s.pose.x, s.pose.y);
}

/** Push two ships out of each other, if they overlap. */
function partShips(a: MovingShip, b: MovingShip, steps: number, state: ArenaState, ctx: SimContext) {
  if (Math.hypot(a.pose.x - b.pose.x, a.pose.y - b.pose.y) >= a.hull.radius + b.hull.radius) return;
  // Only what of b is near enough to touch a: the derelict is mostly not.
  const cells: ShipCell[] = [];
  const consider = (part: Combatant, at: { x: number; y: number }, radius: number) => {
    if (Math.hypot(at.x - a.pose.x, at.y - a.pose.y) < a.hull.radius + radius) cells.push({ ...at, radius, part });
  };
  consider(b.player, { x: b.pose.x, y: b.pose.y }, PLAYER_CONTACT_RADIUS);
  for (const m of b.hull.modules) consider(m, cellToWorld(b.pose, m.gx, m.gy), MODULE_RADIUS);
  if (cells.length === 0) return;
  const clear = resolveHull(a.pose, a.hull.modules, cells);
  const dx = clear.x - a.pose.x;
  const dy = clear.y - a.pose.y;
  const depth = Math.hypot(dx, dy);
  if (depth === 0) return;
  // The derelict doesn't budge.
  const share = isDerelict(b.player.id) ? 1 : (b.hull.modules.length + 1) / (a.hull.modules.length + b.hull.modules.length + 2);
  crashShips(a, b, { x: dx / depth, y: dy / depth }, share, cells, state, ctx);
  const push = Math.min(depth, (MAX_SHIP_PUSH * 2) / steps) / depth;
  a.pose.x += dx * push * share;
  a.pose.y += dy * push * share;
  b.pose.x -= dx * push * (1 - share);
  b.pose.y -= dy * push * (1 - share);
}

/** One part of a ship, where it is in the world. */
interface ShipCell extends CircleObstacle {
  part: Combatant;
}

interface MovingShip {
  player: Player;
  body: BodyRef["body"];
  hull: Hull;
  /** Where physics put it this tick. */
  to: HullPose;
  /** Where it is, as contact is worked out. */
  pose: HullPose;
  /** How far it turns this tick. */
  turn: number;
}

/**
 * Two ships just met: if they closed fast enough, both take damage where they
 * touch and are thrown apart, the lighter one harder. `normal` points from b
 * to a; `share` is b's part of their mass. What counts is how fast they really
 * moved, so ships already leaning on each other don't crash.
 */
function crashShips(
  a: MovingShip,
  b: MovingShip,
  normal: { x: number; y: number },
  share: number,
  cellsOfB: ShipCell[],
  state: ArenaState,
  ctx: SimContext,
) {
  const pair = a.player.id < b.player.id ? `${a.player.id} ${b.player.id}` : `${b.player.id} ${a.player.id}`;
  if (ctx.crashedUntil.has(pair)) return;
  const closing =
    (b.player.movedVx - a.player.movedVx) * normal.x + (b.player.movedVy - a.player.movedVy) * normal.y;
  const onA = crashEffect(closing, share);
  const onB = crashEffect(closing, 1 - share);
  if (!onA || !onB) return;
  ctx.crashedUntil.set(pair, ctx.tickIndex + CRASH_AGAIN_TICKS);

  // Every pair of touching cells, deepest first.
  const partsOfA: Combatant[] = [a.player, ...a.hull.modules];
  const touching: { partA: Combatant; partB: Combatant; depth: number; x: number; y: number }[] = [];
  for (const partA of partsOfA) {
    if (partA.hp <= 0) continue;
    const at = isModule(partA) ? cellToWorld(a.pose, partA.gx, partA.gy) : a.pose;
    const radius = contactRadiusOf(partA);
    for (const c of cellsOfB) {
      const partB = c.part;
      const depth = radius + c.radius - Math.hypot(at.x - c.x, at.y - c.y);
      if (depth > 0 && partB.hp > 0) touching.push({ partA, partB, depth, x: (at.x + c.x) / 2, y: (at.y + c.y) / 2 });
    }
  }
  touching.sort((p, q) => q.depth - p.depth);
  if (!isSpared(state, a.player.id, b.player.id)) {
    const front = (parts: Combatant[]) => [...new Set(parts)].slice(0, CRASH_CELLS);
    const partsHitA = front(touching.map((t) => t.partA));
    const partsHitB = front(touching.map((t) => t.partB));
    // Whoever flew into the other started it: a pirate drifting into a pilot
    // is no reason for the pirate to be angry.
    const intoB = -(a.player.movedVx * normal.x + a.player.movedVy * normal.y);
    const aStarted = intoB > closing / 2;
    const forA = onA.damage * ramming(partsHitB);
    const forB = onB.damage * ramming(partsHitA);
    // Flying into the derelict is an accident, as with a rock.
    crush(partsHitA, forA, isDerelict(b.player.id) ? undefined : b.player.id, !aStarted, state, ctx);
    crush(partsHitB, forB, a.player.id, aStarted, state, ctx);
  }

  const at = touching[0] ?? a.pose;
  for (const [ship, kick, sign] of [[a.player, onA.kick, 1], [b.player, onB.kick, -1]] as const) {
    ship.kickVx = normal.x * kick * sign;
    ship.kickVy = normal.y * kick * sign;
    reportCrash(ship, at, closing);
  }
}

/** How much harder these cells hit what they run into. */
function ramming(parts: Combatant[]): number {
  const armored = parts.filter((p) => isModule(p) && p.kind === "armor").length;
  return parts.length === 0 ? 1 : lerp(1, CRASH_ARMOR_DEALS, armored / parts.length);
}

/** Share a crash out over the cells that took it. What is left over from one
 *  that breaks goes on into the next. */
function crush(
  parts: Combatant[],
  total: number,
  attacker: string | undefined,
  provokes: boolean,
  state: ArenaState,
  ctx: SimContext,
) {
  let left = total;
  parts.forEach((part, i) => {
    const takes = isModule(part) && part.kind === "armor" ? CRASH_ARMOR_TAKES : 1;
    const dealt = left / (parts.length - i);
    const health = (part.hp + part.shield) / takes;
    damage(part, dealt * takes, attacker, ctx, state, provokes);
    left -= Math.min(dealt, health);
  });
}

/**
 * A ship ran into rock: one knock where it touched, by how fast it was going
 * into it. Sliding along or resting against one costs nothing. `sunk` is where
 * it would have ended up and `clear` where the rock left it.
 */
export function hitRock(
  ship: Player,
  hull: Hull,
  sunk: { x: number; y: number },
  clear: { x: number; y: number },
  rocks: CircleObstacle[],
  state: ArenaState,
  ctx: SimContext,
) {
  const key = `${ship.id} rock`;
  if (ctx.crashedUntil.has(key)) return;
  const depth = Math.hypot(clear.x - sunk.x, clear.y - sunk.y);
  const speed = -(ship.movedVx * (clear.x - sunk.x) + ship.movedVy * (clear.y - sunk.y)) / depth;
  if (speed < CRASH_MIN_SPEED) return;
  ctx.crashedUntil.set(key, ctx.tickIndex + CRASH_AGAIN_TICKS);
  let hit: Combatant = ship;
  let deepest = -Infinity;
  let at = { x: ship.x, y: ship.y };
  for (const part of [ship, ...hull.modules]) {
    if (part.hp <= 0) continue;
    const p = isModule(part) ? cellToWorld({ ...sunk, rotation: ship.rotation }, part.gx, part.gy) : sunk;
    for (const r of rocks) {
      const d = Math.hypot(r.x - p.x, r.y - p.y);
      const overlap = contactRadiusOf(part) + r.radius - d;
      if (overlap <= deepest) continue;
      deepest = overlap;
      hit = part;
      at = { x: r.x + ((p.x - r.x) / d) * r.radius, y: r.y + ((p.y - r.y) / d) * r.radius };
    }
  }
  crush([hit], (speed - CRASH_MIN_SPEED / 2) * ROCK_DAMAGE_PER_SPEED, undefined, false, state, ctx);
  reportCrash(ship, at, speed);
}

/** Tell clients about it, for the sparks. */
function reportCrash(ship: Player, at: { x: number; y: number }, speed: number) {
  ship.crashCount = (ship.crashCount + 1) & 0xffff;
  ship.crashX = clamp(Math.round(at.x), 0, WORLD_WIDTH);
  ship.crashY = clamp(Math.round(at.y), 0, WORLD_HEIGHT);
  ship.crashSpeed = Math.min(0xffff, Math.round(speed));
}
