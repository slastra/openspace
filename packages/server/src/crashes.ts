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
  CRASH_SAW_DEALS,
  CRASH_CELLS,
  CRASH_MIN_SPEED,
  JUMP_CRASH_CORE_MOST,
  JUMP_CRASH_CORE_TOUGHNESS,
  JUMP_CRASH_SPEED,
  JUMP_CRASH_WIDTH,
  isInvulnerable,
  isPlayer,
  isPirate,
  ROCK_DAMAGE_PER_SPEED,
  lerp,
  crashEffect,
  contactSteps,
  shortestAngleDelta,
  turnBeside,
  turnGive,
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
import { BodyRef, bodyPosition, setBodyPosition, setBodyRotation } from "./physics.js";
import { type SimContext, type Hull, hullOf, damage, armorBonus } from "./simulation.js";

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
      wanted: player.rotation,
      pushed: 0,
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
  for (const s of new Set(pairs.flat())) besideOthers(s, pairs);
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
  const touched: boolean[] = [];
  for (let n = 1; n <= steps; n++) {
    for (const s of close) {
      s.pose.x += (s.to.x - s.player.x) / steps;
      s.pose.y += (s.to.y - s.player.y) / steps;
      s.pose.rotation = s.player.lastRotation + (s.turn * n) / steps;
    }
    pairs.forEach(([a, b], i) => {
      if (partShips(a, b, steps, state, ctx)) touched[i] = true;
    });
  }
  for (const s of close) setBodyPosition(s.body, s.pose.x, s.pose.y);
  if (ctx.probe) {
    const tell = (s: MovingShip) => {
      const to = ctx.inputCursors.get(s.player.id)?.last;
      return { id: s.player.id, ...s.pose, wanted: s.wanted, pushed: s.pushed, targetX: to?.targetX ?? s.pose.x, targetY: to?.targetY ?? s.pose.y };
    };
    pairs.forEach(([a, b], i) => ctx.probe!.sample(ctx.tickIndex, tell(a), tell(b), touched[i] === true || resting(a, b)));
  }
}

/** Hold a ship's turn back where it would swing its hull into a neighbor
 *  (`turnBeside`). The derelict gives nothing; it doesn't turn either. */
function besideOthers(s: MovingShip, pairs: [MovingShip, MovingShip][]) {
  if (s.turn === 0 || isDerelict(s.player.id)) return;
  const at = { x: s.player.x, y: s.player.y };
  const cells: CircleObstacle[] = [];
  let give = Infinity;
  for (const pair of pairs) {
    if (pair[0] !== s && pair[1] !== s) continue;
    const other = pair[0] === s ? pair[1] : pair[0];
    const pose = { x: other.player.x, y: other.player.y, rotation: other.player.lastRotation };
    const before = cells.length;
    const consider = (c: { x: number; y: number }, radius: number) => {
      if (Math.hypot(c.x - at.x, c.y - at.y) < s.hull.radius + radius + TURN_LOOKOUT) cells.push({ x: c.x, y: c.y, radius });
    };
    consider(pose, PLAYER_CONTACT_RADIUS);
    for (const m of other.hull.modules) consider(cellToWorld(pose, m.gx, m.gy), MODULE_RADIUS);
    if (cells.length === before) continue;
    give = Math.min(give, isDerelict(other.player.id) ? 0 : turnGive(s.hull.modules.length, other.hull.modules.length));
  }
  if (cells.length === 0) return;
  const rotation = turnBeside(at, s.player.lastRotation, s.player.rotation, s.hull.modules, cells, give, s.to);
  if (rotation === s.player.rotation) return;
  s.player.rotation = rotation;
  setBodyRotation(s.body, rotation);
  s.to.rotation = rotation;
  s.turn = shortestAngleDelta(s.player.lastRotation, rotation);
}

/** Cells this far past a hull's reach still count for its turn. */
const TURN_LOOKOUT = 8;

/** Ships lying against each other without overlapping are this near, at most. */
const RESTING_GAP = 3;

/** Whether two ships lie against each other. Only the probe asks: it is every cell against every cell. */
function resting(a: MovingShip, b: MovingShip): boolean {
  if (Math.hypot(a.pose.x - b.pose.x, a.pose.y - b.pose.y) >= a.hull.radius + b.hull.radius + RESTING_GAP) return false;
  const cellsOf = (s: MovingShip) => [
    { x: s.pose.x, y: s.pose.y, radius: PLAYER_CONTACT_RADIUS },
    ...s.hull.modules.map((m) => ({ ...cellToWorld(s.pose, m.gx, m.gy), radius: MODULE_RADIUS })),
  ];
  const theirs = cellsOf(b);
  for (const p of cellsOf(a)) {
    for (const q of theirs) {
      const reach = p.radius + q.radius + RESTING_GAP;
      if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 < reach * reach) return true;
    }
  }
  return false;
}

/** Push two ships out of each other, if they overlap. True if they did. */
function partShips(a: MovingShip, b: MovingShip, steps: number, state: ArenaState, ctx: SimContext): boolean {
  if (Math.hypot(a.pose.x - b.pose.x, a.pose.y - b.pose.y) >= a.hull.radius + b.hull.radius) return false;
  // Only what of b is near enough to touch a: the derelict is mostly not.
  const cells: ShipCell[] = [];
  const consider = (part: Combatant, at: { x: number; y: number }, radius: number) => {
    if (Math.hypot(at.x - a.pose.x, at.y - a.pose.y) < a.hull.radius + radius) cells.push({ ...at, radius, part });
  };
  consider(b.player, { x: b.pose.x, y: b.pose.y }, PLAYER_CONTACT_RADIUS);
  for (const m of b.hull.modules) consider(m, cellToWorld(b.pose, m.gx, m.gy), MODULE_RADIUS);
  if (cells.length === 0) return false;
  const clear = resolveHull(a.pose, a.hull.modules, cells);
  const dx = clear.x - a.pose.x;
  const dy = clear.y - a.pose.y;
  const depth = Math.hypot(dx, dy);
  if (depth === 0) return false;
  // The derelict doesn't budge.
  const share = isDerelict(b.player.id) ? 1 : (b.hull.modules.length + 1) / (a.hull.modules.length + b.hull.modules.length + 2);
  crashShips(a, b, { x: dx / depth, y: dy / depth }, share, cells, state, ctx);
  const push = Math.min(depth, (MAX_SHIP_PUSH * 2) / steps) / depth;
  a.pose.x += dx * push * share;
  a.pose.y += dy * push * share;
  b.pose.x -= dx * push * (1 - share);
  b.pose.y -= dy * push * (1 - share);
  a.pushed += depth * push * share;
  b.pushed += depth * push * (1 - share);
  return true;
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
  /** The rotation its steering asked for, before a hull beside it held it back. */
  wanted: number;
  /** How far other ships have shoved it this tick. */
  pushed: number;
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

/** Whether a ship coming out of a jump would crash into this one rather than
 *  have to land clear of it. Allies and ships under spawn protection are in
 *  the way like a rock, and so is every ship to a pirate that isn't ramming. */
export function crashesInto(state: ArenaState, ctx: SimContext, jumper: Player, other: Player): boolean {
  if (other === jumper || other.hp <= 0 || isSpared(state, jumper.id, other.id)) return false;
  // A pirate goes into the ship it means to ram, and no other.
  if (isPirate(jumper.id) && ctx.rams.get(jumper.id) !== other.id) return false;
  return !isInvulnerable(jumper, state.serverTime) && !isInvulnerable(other, state.serverTime);
}

/**
 * A ship jumped from `from` to where it is now. Where it landed inside other
 * ships, it came in from the side it jumped from: each of its parts trades HP
 * with every part it meets on its way in, in the order it meets them, and the
 * weaker of the two is destroyed. A ship it passed clean through is not
 * touched: a jump goes around what lies between. True when anything was hit.
 */
export function jumpCrash(state: ArenaState, ctx: SimContext, jumper: Player, from: { x: number; y: number }): boolean {
  const length = Math.hypot(jumper.x - from.x, jumper.y - from.y);
  if (length === 0) return false;
  const ux = (jumper.x - from.x) / length;
  const uy = (jumper.y - from.y) / length;
  const own: Combatant[] = [jumper, ...hullOf(ctx, jumper.id).modules];
  const reach = hullOf(ctx, jumper.id).radius;
  const meetings: { at: number; mine: Combatant; theirs: Combatant; ship: Player }[] = [];
  for (const ship of state.players.values()) {
    if (!crashesInto(state, ctx, jumper, ship)) continue;
    const hull = hullOf(ctx, ship.id);
    if (Math.hypot(ship.x - jumper.x, ship.y - jumper.y) >= reach + hull.radius) continue;
    const found: typeof meetings = [];
    let inside = false;
    for (const theirs of [ship, ...hull.modules] as Combatant[]) {
      if (theirs.hp <= 0) continue;
      for (const mine of own) {
        if (mine.hp <= 0) continue;
        const touch = (contactRadiusOf(mine) + contactRadiusOf(theirs)) * JUMP_CRASH_WIDTH;
        const dx = theirs.x - mine.x;
        const dy = theirs.y - mine.y;
        const aside = Math.abs(dx * uy - dy * ux);
        if (aside >= touch) continue;
        // How far short of its landing this part first met that one.
        const at = dx * ux + dy * uy - Math.sqrt(touch * touch - aside * aside);
        if (at >= 0 || at < -length) continue;
        found.push({ at, mine, theirs, ship });
        if (dx * dx + dy * dy < touch * touch) inside = true;
      }
    }
    if (inside) meetings.push(...found);
  }
  if (meetings.length === 0) return false;
  meetings.sort((a, b) => a.at - b.at);
  const hit = new Set<Player>();
  /** What each reactor may still lose to this crash. */
  const spare = new Map<Player, number>();
  let at: { x: number; y: number } = jumper;
  for (const { mine, theirs, ship } of meetings) {
    if (jumper.hp <= 0) break;
    if (mine.hp <= 0 || theirs.hp <= 0 || ship.hp <= 0) continue;
    const a = crashToughness(mine, 1, ctx);
    const b = crashToughness(theirs, isPlayer(theirs) ? JUMP_CRASH_CORE_TOUGHNESS : 1, ctx);
    const traded = Math.min(a.hp, b.hp);
    // Flying into the derelict is an accident, as with a rock.
    damage(mine, traded / a.per, isDerelict(ship.id) ? undefined : ship.id, ctx, state, false, true);
    // A reactor gives only so much to one crash. What meets it pays in full.
    const left = isPlayer(theirs) ? (spare.get(theirs) ?? theirs.maxHp * JUMP_CRASH_CORE_MOST) : Infinity;
    const kept = 1 - armorBonus(theirs, ctx);
    const due = (traded / b.per) * kept;
    const held = due > left;
    damage(theirs, Math.min(due, left) / kept, jumper.id, ctx, state, true, true);
    if (isPlayer(theirs)) spare.set(theirs, left - Math.min(due, left));
    // Rounding must not leave the loser a sliver of HP.
    if (a.hp <= b.hp) mine.hp = 0;
    if (b.hp <= a.hp && !held) theirs.hp = 0;
    hit.add(ship);
    at = { x: (mine.x + theirs.x) / 2, y: (mine.y + theirs.y) / 2 };
  }
  for (const ship of [jumper, ...hit]) reportCrash(ship, at, JUMP_CRASH_SPEED);
  // They are in each other now: no second crash as they are pushed apart.
  for (const ship of hit) {
    const pair = jumper.id < ship.id ? `${jumper.id} ${ship.id}` : `${ship.id} ${jumper.id}`;
    ctx.crashedUntil.set(pair, ctx.tickIndex + CRASH_AGAIN_TICKS);
  }
  return true;
}

/** What a part can take in a jump crash when it holds out as if it had `per`
 *  times its HP. A Bastion core nearby counts as it does against any hit. */
function crashToughness(part: Combatant, per: number, ctx: SimContext): { hp: number; per: number } {
  return { hp: ((part.hp + part.shield) * per) / (1 - armorBonus(part, ctx)), per };
}

/** How much harder these cells hit what they run into. */
function ramming(parts: Combatant[]): number {
  if (parts.length === 0) return 1;
  const share = (kind: string) => parts.filter((p) => isModule(p) && p.kind === kind).length / parts.length;
  return lerp(1, CRASH_ARMOR_DEALS, share("armor")) * lerp(1, CRASH_SAW_DEALS, share("saw"));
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
  // A saw is spared, and takes no share off the cells beside it either.
  const felt = parts.filter((part) => !(isModule(part) && part.kind === "saw"));
  let left = total;
  felt.forEach((part, i) => {
    const takes = isModule(part) && part.kind === "armor" ? CRASH_ARMOR_TAKES : 1;
    const dealt = left / (felt.length - i);
    const health = (part.hp + part.shield) / takes;
    damage(part, dealt * takes, attacker, ctx, state, provokes, true);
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
