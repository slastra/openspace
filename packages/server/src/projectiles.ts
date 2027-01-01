import {
  type ArenaState,
  type Combatant,
  MAX_PROJECTILES_PER_ROOM,
  MODULE_RADIUS,
  PLAYER_CONTACT_RADIUS,
  PROJECTILE_LIFETIME_GRACE_MS,
  PROJECTILE_RADIUS,
  Projectile,
  TICK_DT,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  contactRadiusOf,
  isInert,
  teamOf,
  lengthOf,
  FLAK_SHARE,
  isUnit,
} from "@openspace/shared";
import { stopShot } from "./bubbles.js";
import { mayAttack } from "./grudges.js";
import type { SimContext } from "./context.js";
import { damage } from "./damage.js";

/** Shots under way: gunners' rounds and cannon shells. */

/** Build a projectile aimed from the unit's current position toward (tx, ty). */
export function spawnProjectile(
  state: ArenaState,
  ctx: SimContext,
  unit: { x: number; y: number; ownerId: string; color: string },
  tx: number,
  ty: number,
  speed: number,
  damage: number,
  range: number,
  /** Radius of the hole it makes in rock. */
  hole = 0,
  /** Radius it bursts in where it lands, for a gunner with flak. */
  flak = 0,
) {
  // Hard cap on simultaneous projectiles. Drops the shot under sustained
  // gunner spam so the snapshot stream doesn't blow out — the firing unit's
  // cooldown still resets in the caller, so the next attempt fires once a
  // slot frees up.
  if (state.projectiles.size >= MAX_PROJECTILES_PER_ROOM) return;
  const dx = tx - unit.x;
  const dy = ty - unit.y;
  const dist = lengthOf(dx, dy) || 1;
  const inv = 1 / dist;
  const p = new Projectile();
  p.id = ctx.allocProjectileId();
  p.ownerId = unit.ownerId;
  p.team = unit.ownerId;
  p.color = unit.color;
  p.x = Math.round(unit.x);
  p.y = Math.round(unit.y);
  p.vx = Math.round(dx * inv * speed);
  p.vy = Math.round(dy * inv * speed);
  p.damage = damage;
  if (flak > 0) p.flak = Math.min(255, Math.round(flak));
  p.hole = hole;
  // Lifetime = travel time at max range, plus a small grace so a shot fired
  // exactly at max range still has time to land before expiring mid-flight.
  p.expiresAt = state.serverTime + (range / speed) * 1000 + PROJECTILE_LIFETIME_GRACE_MS;
  state.projectiles.set(p.id, p);
}

/**
 * Per-tick projectile pass. Advance by velocity, check overlap with any
 * non-friendly Combatant, and remove on hit / expiry / out-of-bounds.
 * Damage attribution flows through `lastAttackerByVictim` so a projectile
 * kill awards bounty to the firing unit's owner.
 */
/** Largest contact radius of any combatant, so a projectile's grid query
 *  (centered on the projectile) reaches every body it could overlap. */
const MAX_CONTACT_RADIUS = Math.max(
  PLAYER_CONTACT_RADIUS,
  ...Object.values(UNIT_KIND_META).map((m) => m.contactRadius),
  MODULE_RADIUS,
);
const PROJECTILE_HIT_QUERY_RADIUS = MAX_CONTACT_RADIUS + PROJECTILE_RADIUS;

/** Flak: the drones around where a shot landed take a share of it. Only
 *  drones: a hull's parts sit so close that it would hit a ship many times. */
function burst(state: ArenaState, ctx: SimContext, p: Projectile, victim: Combatant) {
  const share = p.damage * FLAK_SHARE;
  ctx.grids.combatants.forEachOtherTeamInRadius(p.team, p.x, p.y, p.flak, (c) => {
    if (c === victim || c.hp <= 0 || !isUnit(c) || isInert(c)) return;
    if (!mayAttack(state, p.team, teamOf(c))) return;
    if ((c.x - p.x) ** 2 + (c.y - p.y) ** 2 > p.flak * p.flak) return;
    damage(c, share, p.ownerId, ctx, state);
  });
}

export function stepProjectiles(state: ArenaState, ctx: SimContext) {
  if (state.projectiles.size === 0) return;
  const now = state.serverTime;
  const removed: string[] = [];
  for (const [id, p] of state.projectiles) {
    if (now >= p.expiresAt) {
      removed.push(id);
      continue;
    }
    // Schema-bound x,y are int16 — round on update so projectiles only
    // dirty the schema field when their position visibly moves (every tick
    // for fast bullets, but no spurious sub-unit oscillation).
    p.x = Math.round(p.x + p.vx * TICK_DT);
    p.y = Math.round(p.y + p.vy * TICK_DT);
    if (p.x < 0 || p.x > WORLD_WIDTH || p.y < 0 || p.y > WORLD_HEIGHT) {
      removed.push(id);
      continue;
    }
    // A bubble in its way stops it at the dome, as far as it can.
    if (ctx.bubbles.size > 0) {
      const left = stopShot(state, ctx, p);
      if (left <= 0) {
        removed.push(id);
        continue;
      }
      if (left < p.damage) p.damage = left;
    }
    // Several cells of one hull can be in reach: hit the one nearest to where
    // the shot came from, not whichever the grid lists first.
    const fromX = p.x - p.vx * TICK_DT;
    const fromY = p.y - p.vy * TICK_DT;
    const rock = ctx.grids.rocks.between(fromX, fromY, p.x, p.y);
    let victim = null as Combatant | null;
    let victimD2 = Infinity;
    ctx.grids.combatants.forEachOtherTeamInRadius(p.team, p.x, p.y, PROJECTILE_HIT_QUERY_RADIUS, (c) => {
      if (c.hp <= 0) return;
      if (!mayAttack(state, p.team, teamOf(c))) return;
      if (isInert(c)) return;
      const r = contactRadiusOf(c) + PROJECTILE_RADIUS;
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      if (dx * dx + dy * dy > r * r) return;
      const d2 = (c.x - fromX) ** 2 + (c.y - fromY) ** 2;
      if (d2 >= victimD2) return;
      victimD2 = d2;
      victim = c;
    });
    if (rock && !victim) {
      const { hole } = p;
      // Into the rock, not on its face.
      const x = fromX + (p.x - fromX) * rock.t;
      const y = fromY + (p.y - fromY) * rock.t;
      const speed = lengthOf(p.vx, p.vy) || 1;
      if (hole > 0) ctx.grids.rocks.blast(x + (p.vx / speed) * hole * 0.5, y + (p.vy / speed) * hole * 0.5, hole);
      removed.push(id);
    }
    if (victim) {
      damage(victim, p.damage, p.ownerId, ctx, state);
      if (p.flak > 0) burst(state, ctx, p, victim);
      removed.push(id);
    }
  }
  for (const id of removed) state.projectiles.delete(id);
}

