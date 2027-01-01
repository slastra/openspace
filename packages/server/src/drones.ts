import {
  ArenaState,
  clamp,
  Combatant,
  distanceToLine,
  firstCellHit,
  isDerelict,
  isInert,
  isUnit,
  lengthOf,
  lookupCombatant,
  MAX_CELLS_PER_BLAST,
  MODULE_CELL,
  parseRockSpot,
  PLAYER_CONTACT_RADIUS,
  shortestAngleDelta,
  teamOf,
  TICK_DT,
  type Unit,
  UNIT_KIND_META,
  type UnitKindMeta,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  droneStats,
  FOCUS_SHOTS,
} from "@openspace/shared";
import { leadPoint, lineOfFire } from "./aim.js";
import { KindBehavior, lookupKind, type Target } from "./behaviors.js";
import { homeTarget, isLateHome } from "./carrier.js";
import { steerMiner, stopDigging } from "./digging.js";
import { type Hub, rockRoute } from "./rock-routes.js";
import { hullOf, type SimContext } from "./context.js";
import { damage } from "./damage.js";
import { detourVelocity, holdFormation, planFormations, type SolidShip } from "./formation.js";
import { mayAttack } from "./grudges.js";
import { bodyPosition, BodyRef, bodyVelocity, setBodyPosition, setBodyVelocity } from "./physics.js";
import { spawnProjectile } from "./projectiles.js";
import { ROCK_BLAST_SHARE } from "./rocks.js";

/** What a deployed drone does in a tick: whom it goes after, how it flies,
 *  where it looks, and when it fires or goes off. */

export function runUnitAI(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  // Each owner's commanded velocity this tick (set by applyPlayerInputs):
  // the feed-forward that keeps a formation locked to a moving ship.
  const formation = planFormations(
    state,
    ctx.formations,
    (ownerId) => {
      const ref = bodyRefs.get(ownerId);
      return ref ? bodyVelocity(ref.body) : { x: 0, y: 0 };
    },
    (ownerId) => hullOf(ctx, ownerId).radius,
    (ownerId) => ctx.carriers.get(ownerId)?.threat ?? null,
    (c) => {
      const ship = isUnit(c) ? undefined : state.players.get(teamOf(c));
      if (ship) return { x: ship.movedVx, y: ship.movedVy };
      const ref = bodyRefs.get(c.id);
      return ref ? bodyVelocity(ref.body) : { x: 0, y: 0 };
    },
    TICK_DT,
    (ownerId, bearing) => hullEdge(state, ctx, ownerId, bearing),
  );

  const ships: SolidShip[] = [];
  for (const p of state.players.values()) {
    if (p.hp <= 0 || isDerelict(p.id)) continue; // drones fly over the derelict
    ships.push({ id: p.id, x: p.x, y: p.y, vx: p.movedVx, vy: p.movedVy, radius: hullOf(ctx, p.id).radius });
  }

  for (const [unitId, unit] of state.units) {
    if (unit.docked) continue;
    const ref = bodyRefs.get(unitId);
    if (!ref) continue;
    if (unit.hp <= 0) {
      setBodyVelocity(ref.body, 0, 0);
      continue;
    }
    if (state.serverTime < unit.knockedUntil) {
      const v = bodyVelocity(ref.body);
      setBodyVelocity(ref.body, v.x * KNOCK_DRAG, v.y * KNOCK_DRAG);
      continue;
    }
    const resolved = lookupKind(unit.kind);
    if (!resolved) continue;
    const { behavior, meta } = resolved;
    const owner = state.players.get(unit.ownerId) ?? null;

    let desired: { vx: number; vy: number } | null = null;
    let hub: Hub | null = null;
    const slot = formation.get(unitId);
    if (unit.returning && owner) {
      // Home to the nearest bay, around any rocks on the way.
      const home = homeTarget(unit, owner, hullOf(ctx, owner.id));
      desired =
        (isLateHome(unit) ? null : rockRoute(ctx, unit, home, owner, meta.formationSpeed * ROCK_ROUTE_SPEED)) ??
        (isLateHome(unit) ? null : detourVelocity(unit, home, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR, ships)) ??
        holdFormation(unit, home, meta.formationSpeed);
    } else if (unit.wreckageId) {
      unit.targetId = "";
    } else {
      const lode = meta.role === "mine" ? ctx.lodes.get(unit.ownerId) : undefined;
      if (lode) desired = steerMiner(ctx, unit, lode);
      else {
        if (meta.role === "mine") stopDigging(ctx, unit.id);
        const target = currentTarget(unit, behavior, meta, state, ctx);
        unit.targetId = target ? target.id : "";
        const party = target && "ownerId" in target ? state.players.get(target.ownerId) : undefined;
        hub = party ?? target ?? owner;
      }
    }
    if (!desired) {
      if (slot) {
        // Rounding an obstacle goes slower, so the unit can follow the
        // rim's curve instead of skidding into it.
        desired =
          rockRoute(ctx, unit, slot, hub, (slot.speed ?? meta.formationSpeed) * ROCK_ROUTE_SPEED) ??
          detourVelocity(unit, slot, meta.contactRadius, ctx.grids, meta.formationSpeed * DETOUR_SPEED_FACTOR, ships) ??
          holdFormation(unit, slot, slot.speed ?? meta.formationSpeed);
      } else {
        desired = { vx: 0, vy: 0 };
      }
    }
    // Acceleration cap: clamp the per-tick velocity *change* so sharp AI
    // intent flips (formation→chase, target switch, asteroid death) don't
    // produce single-tick discontinuities that snapshot interp renders as a
    // visible kink. The AI is still authoritative on intent; the body just
    // ramps to it over a few ticks.
    const cur = bodyVelocity(ref.body);
    const limited = limitAcceleration(cur.x, cur.y, desired.vx, desired.vy);
    setBodyVelocity(ref.body, limited.vx, limited.vy);
  }
}

/** A drone with nothing to aim at faces its course, from this speed. */
const FACE_COURSE_SPEED = 40;

/** How fast (rad/s) a kind without a rate of its own turns. */
const TURN_RATE = 11;

/** Speed a thrown drone keeps from one tick to the next. */
const KNOCK_DRAG = 0.9;

/** Share of its speed a drone keeps among rocks. */
const ROCK_ROUTE_SPEED = 0.7;

/** Correction-speed factor while a formation unit detours around an obstacle. */
const DETOUR_SPEED_FACTOR = 0.5;

/**
 * The unit's target this tick. Acquisition is staggered to ~10Hz (slot
 * index + tick index mod 3 spreads the passes across ticks, so no tick
 * searches for the whole world). That includes idle units: a parked swarm
 * with nothing in range would otherwise search every tick for every unit,
 * and a new threat is still picked up within 100 ms. A unit whose target
 * died or docked re-acquires immediately.
 */
function currentTarget(
  unit: Unit,
  behavior: KindBehavior,
  meta: UnitKindMeta,
  state: ArenaState,
  ctx: SimContext,
): Target | null {
  const due = (ctx.tickIndex + unit.slotIndex) % 3 === 0;
  if (!unit.targetId && !due) return null;
  if (!due) {
    const rock = state.asteroids.get(unit.targetId);
    if (rock && rock.hp > 0) return rock;
    const held = lookupCombatant(state, unit.targetId);
    // Projectiles skip inert units, so a gunner held on one would fire at a
    // ghost forever.
    if (held && held.hp > 0 && !isInert(held)) return held;
  }
  return behavior.acquireTarget(unit, state, meta, ctx.grids);
}

/** Per-tick velocity-change cap, in world units. At 30Hz with MAX_ACCEL =
 *  4000 u/s², that's 133 u/tick — roughly 75ms to change from 0 to ship
 *  speed (300), 150ms from 0 to rammer attack speed (600). Snappy enough to
 *  feel responsive, smooth enough to hide single-tick AI flips. */
const MAX_VELOCITY_CHANGE_PER_TICK = 4000 * TICK_DT;

function limitAcceleration(
  curVx: number,
  curVy: number,
  wantVx: number,
  wantVy: number,
): { vx: number; vy: number } {
  const dx = wantVx - curVx;
  const dy = wantVy - curVy;
  const mag = lengthOf(dx, dy);
  if (mag <= MAX_VELOCITY_CHANGE_PER_TICK) return { vx: wantVx, vy: wantVy };
  const scale = MAX_VELOCITY_CHANGE_PER_TICK / mag;
  return { vx: curVx + dx * scale, vy: curVy + dy * scale };
}

/** Where the block of a rock is that `id` stands for. */
function rockSpotAt(ctx: SimContext, id: string): { x: number; y: number } | null {
  const spot = parseRockSpot(id);
  const grid = spot && ctx.grids.rocks.byId.get(spot.rockId)?.grid;
  return grid ? { x: grid.cellX(spot.cell), y: grid.cellY(spot.cell) } : null;
}

/** How far `ownerId`'s hull reaches from its core toward `bearing`: the far
 *  side of the last part that lies that way. Smooth in the bearing, so that a
 *  drone holding off the hull doesn't jump as it passes a corner: parts beside
 *  the line count for less the farther off they are, and the farthest of them
 *  is taken softly. */
function hullEdge(state: ArenaState, ctx: SimContext, ownerId: string, bearing: number): number {
  const ship = state.players.get(ownerId);
  if (!ship) return PLAYER_CONTACT_RADIUS;
  const hull = hullOf(ctx, ownerId);
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  const most = hull.radius + MODULE_CELL;
  let sum = Math.exp((PLAYER_CONTACT_RADIUS - most) / EDGE_SOFTNESS);
  for (const m of hull.modules) {
    if (m.hp <= 0) continue;
    const dx = m.x - ship.x;
    const dy = m.y - ship.y;
    const along = dx * cos + dy * sin;
    if (along <= 0) continue;
    const beside = Math.max(0, Math.abs(dy * cos - dx * sin) - HALF_CELL);
    const less = beside < HALF_CELL ? (beside * beside) / MODULE_CELL : beside - HALF_CELL / 2;
    sum += Math.exp((along + HALF_CELL - less - most) / EDGE_SOFTNESS);
  }
  return most + EDGE_SOFTNESS * Math.log(sum);
}
const HALF_CELL = MODULE_CELL / 2;
const EDGE_SOFTNESS = 6;

export function readBackUnits(state: ArenaState, bodyRefs: Map<string, BodyRef>, ctx: SimContext) {
  for (const [unitId, unit] of state.units) {
    if (unit.docked) continue;
    const ref = bodyRefs.get(unitId);
    if (!ref) continue;
    const pos = bodyPosition(ref.body);
    // Rocks aren't in the physics: a drone that flew into one is put back at
    // its surface, and goes on along it. One late home flies through.
    const out = isLateHome(unit) ? null : ctx.grids.rocks.pushOut(pos.x, pos.y);
    if (out) {
      setBodyPosition(ref.body, out.x, out.y);
      pos.x = out.x;
      pos.y = out.y;
      const v = bodyVelocity(ref.body);
      const into = v.x * out.nx + v.y * out.ny;
      if (into < 0) setBodyVelocity(ref.body, v.x - out.nx * into, v.y - out.ny * into);
    }
    unit.x = clamp(pos.x, 0, WORLD_WIDTH);
    unit.y = clamp(pos.y, 0, WORLD_HEIGHT);

    // Facing: aim at target if we have one (resolved across players, units,
    // and asteroids — miners face their rock). Else fall back to velocity
    // direction. Else preserve last rotation so a parked unit doesn't snap
    // to 0 every tick.
    let aimX: number | null = null;
    let aimY: number | null = null;
    if (unit.targetId) {
      const t =
        lookupCombatant(state, unit.targetId) ??
        state.asteroids.get(unit.targetId) ??
        rockSpotAt(ctx, unit.targetId);
      if (t) {
        aimX = t.x - pos.x;
        aimY = t.y - pos.y;
      }
    }
    if (aimX === null || (aimX === 0 && aimY === 0)) {
      const vel = bodyVelocity(ref.body);
      // Not for a slow drift, which goes one way and then the other.
      if (lengthOf(vel.x, vel.y) > FACE_COURSE_SPEED) {
        aimX = vel.x;
        aimY = vel.y;
      }
    }
    if (aimX !== null && aimY !== null && (aimX !== 0 || aimY !== 0)) {
      const desired = Math.atan2(aimY, aimX);
      const meta = UNIT_KIND_META[unit.kind];
      const maxStep = (meta?.rotationRateRadPerSec ?? TURN_RATE) * TICK_DT;
      unit.rotation += clamp(shortestAngleDelta(unit.rotation, desired), -maxStep, maxStep);
    }
  }
}

/**
 * Per-tick ranged-ability pass. Decrements every unit's `cooldown` clock;
 * for kinds with `abilityRange + abilityDamage` configured, fires once the
 * cooldown is ready and a live target is in range. Damage is applied via
 * `applyDamage` (drains shield first), and the cooldown jumps back to
 * `abilityCooldownSeconds` — the client treats that rising edge as a fire
 * event and renders a beam visual.
 */
export function runUnitAbilities(state: ArenaState, ctx: SimContext) {
  for (const unit of state.units.values()) {
    let cooldown = ctx.unitCooldownById.get(unit.id) ?? 0;
    if (cooldown > 0) {
      cooldown = Math.max(0, cooldown - TICK_DT);
      ctx.unitCooldownById.set(unit.id, cooldown);
    }
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    const meta = UNIT_KIND_META[unit.kind];
    if (!meta) continue;
    const stats = droneStats(unit.kind, unit.level);
    let dmg = stats.damage;
    const range = stats.range;
    const cd = stats.cooldown;
    if (dmg <= 0 || range <= 0 || cd <= 0) continue;
    if (cooldown > 0) continue;
    if (!unit.targetId) continue;
    const target = lookupCombatant(state, unit.targetId);
    if (!target || target.hp <= 0) continue;
    const dx = target.x - unit.x;
    const dy = target.y - unit.y;
    if (dx * dx + dy * dy > range * range) continue;
    // Bullets take a moment to get there: aim at where the target will be.
    const at = stats.shotSpeed ? leadPoint(unit, target, stats.shotSpeed, state) : target;
    if (!ctx.grids.rocks.inSight(unit, at)) continue;
    // Never through its own ship: it waits until it has flown clear.
    if (ownShipInTheWay(unit, at, state, ctx)) continue;

    if (stats.shotSpeed > 0) {
      const ownerColor = state.players.get(unit.ownerId)?.color ?? "#ffffff";
      spawnProjectile(
        state,
        ctx,
        { x: unit.x, y: unit.y, ownerId: unit.ownerId, color: ownerColor },
        at.x,
        at.y,
        stats.shotSpeed,
        dmg,
        range,
        0,
        stats.flakRadius,
      );
    } else {
      // Hitscan kinds with a turret-style aim delay can only fire when their
      // current rotation lines up with the target — otherwise the visual beam
      // would emerge from the side of the body. Cooldown stays at 0 so the
      // shot fires the instant the barrel finishes swinging into position.
      if (meta.rotationRateRadPerSec !== undefined) {
        const aimAngle = Math.atan2(dy, dx);
        if (Math.abs(shortestAngleDelta(unit.rotation, aimAngle)) > FIRE_ALIGNMENT_TOLERANCE) {
          continue;
        }
      }
      // Focus: every shot in a row on the same target burns hotter.
      if (stats.focus > 0) {
        const last = ctx.focusById.get(unit.id);
        const shots = last && last.targetId === target.id ? Math.min(FOCUS_SHOTS, last.shots + 1) : 0;
        ctx.focusById.set(unit.id, { targetId: target.id, shots });
        dmg *= 1 + (stats.focus * shots) / FOCUS_SHOTS;
      }
      damage(lineOfFire(unit, target, state, ctx), dmg, unit.ownerId, ctx, state);
    }
    ctx.unitCooldownById.set(unit.id, cd);
    // Wrap to keep uint16 range; client only watches for "value increased"
    // so the rollover boundary doesn't matter.
    unit.fireCount = (unit.fireCount + 1) & 0xffff;
  }
}

/** Whether a drone's shot at `target` would have to go through its own ship. */
function ownShipInTheWay(unit: Unit, target: { x: number; y: number }, state: ArenaState, ctx: SimContext): boolean {
  const ship = state.players.get(unit.ownerId);
  if (!ship || ship.hp <= 0) return false;
  const hull = hullOf(ctx, ship.id);
  // Most shots go nowhere near it.
  if (distanceToLine(ship, unit, target) > hull.radius + MODULE_CELL) return false;
  return firstCellHit(ship, hull.modules.filter((m) => m.hp > 0), unit, target) !== null;
}

/** Hitscan kinds with `rotationRateRadPerSec` only fire when their facing is
 *  within this many radians (~8.6°) of the target direction. */
const FIRE_ALIGNMENT_TOLERANCE = 0.15;

/**
 * Detonate any unit that hit 0 HP this tick, dealing AOE damage to enemies
 * within `meta.explodeRadius`. Chains: a kill from this pass that produces
 * a fresh dead unit triggers another sweep, so a stack of rammers can
 * cascade. Bounded by the unit count (each unit explodes at most once per
 * tick — tracked by an `exploded` set) so the loop always terminates.
 *
 * Friendly units are skipped — your own swarm doesn't kill itself when
 * one of your rammers pops.
 */
export function runExplosions(state: ArenaState, ctx: SimContext) {
  const exploded = new Set<string>();
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const unit of state.units.values()) {
      if (unit.hp > 0) continue;
      if (exploded.has(unit.id)) continue;
      exploded.add(unit.id);
      const { blastRadius: radius, blastDamage: dmg } = droneStats(unit.kind, unit.level);
      if (radius <= 0 || dmg <= 0) continue;
      ctx.grids.rocks.blast(unit.x, unit.y, radius * ROCK_BLAST_SHARE);
      const radSq = radius * radius;
      const team = teamOf(unit);
      const cellsByShip = new Map<string, { c: Combatant; d2: number }[]>();
      ctx.grids.combatants.forEachOtherTeamInRadius(team, unit.x, unit.y, radius, (c) => {
        if (c.id === unit.id) return;
        if (c.hp <= 0) return;
        if (!mayAttack(state, team, teamOf(c))) return;
        if (isInert(c)) return;
        const dx = c.x - unit.x;
        const dy = c.y - unit.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > radSq) return;
        if (isUnit(c)) {
          damage(c, dmg, unit.ownerId, ctx, state);
          return;
        }
        const cells = cellsByShip.get(teamOf(c));
        if (cells) cells.push({ c, d2 });
        else cellsByShip.set(teamOf(c), [{ c, d2 }]);
      });
      for (const cells of cellsByShip.values()) {
        // Cells shelter what is behind them from a blast as they do from a shot.
        const exposed = cells.filter(({ c }) => lineOfFire(unit, c, state, ctx) === c);
        exposed.sort((a, b) => a.d2 - b.d2);
        for (const { c } of exposed.slice(0, MAX_CELLS_PER_BLAST)) damage(c, dmg, unit.ownerId, ctx, state);
      }
      progressed = true;
    }
  }
}
