import {
  ASTEROID_TIERS,
  Asteroid,
  asteroidRadius,
  ArenaState,
  coreBonus,
  CREDITS_PER_ASTEROID_HP,
  PLAYER_MINING_DPS,
  PLAYER_MINING_REACH,
  hullReaches,
  SALVAGE_LOADING,
  TICK_DT,
  isInert,
  UNIT_KIND_META,
} from "@openspace/shared";
import { BodyRef, PhysicsWorld } from "./physics.js";
import { load } from "./carrier.js";
import { type SimContext, hullOf } from "./simulation.js";

/** Largest asteroid tier, for grid queries around a hull. */
export const MAX_ASTEROID_RADIUS = Math.max(...ASTEROID_TIERS.map((t) => t.radius));

/** Asteroids that lost HP this tick; their colliders are resized after. */
const minedThisTick = new Set<Asteroid>();
/** Collider resizes smaller than this are skipped (world units). */
const ASTEROID_RESIZE_STEP = 0.25;

/**
 * Per-tick mining. A miner in reach of the rock it is after (the two radii plus
 * its `miningReach`) digs `miningDps` a second out of it and loads it, until it
 * is full; it is paid for on docking (carrier.ts). Ships dig too, much slower and
 * straight into their account, so a pilot without miners can start from nothing.
 * Salvage off the derelict is for miners only.
 */
export function mineAsteroids(
  state: ArenaState,
  ctx: SimContext,
  phys: PhysicsWorld,
  bodyRefs: Map<string, BodyRef>,
) {
  minedThisTick.clear();
  mineWithUnits(state);
  mineWithShips(state, ctx);
  // A mined rock shrinks: keep its collider at the size clients draw it.
  for (const asteroid of minedThisTick) {
    const ref = bodyRefs.get(asteroid.id);
    if (!ref) continue;
    const collider = phys.world.getCollider(ref.colliderHandle);
    const radius = asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp);
    if (Math.abs(collider.radius() - radius) >= ASTEROID_RESIZE_STEP) collider.setRadius(radius);
  }
}

function mineWithUnits(state: ArenaState) {
  for (const unit of state.units.values()) {
    if (unit.hp <= 0) continue;
    if (isInert(unit)) continue;
    if (!unit.targetId) continue;
    const meta = UNIT_KIND_META[unit.kind];
    const dps = meta?.miningDps ?? 0;
    if (dps <= 0) continue;
    const asteroid = state.asteroids.get(unit.targetId);
    if (!asteroid || asteroid.hp <= 0) continue;
    const reach =
      meta!.contactRadius +
      asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp) +
      (meta!.miningReach ?? 0);
    const dx = asteroid.x - unit.x;
    const dy = asteroid.y - unit.y;
    if (dx * dx + dy * dy > reach * reach) continue;
    // Only as much as still fits aboard. A full one goes home (carrier.ts).
    const room = ((meta!.cargo ?? 0) - unit.hold) / CREDITS_PER_ASTEROID_HP;
    const damage = Math.min(asteroid.hp, dps * (asteroid.salvage ? SALVAGE_LOADING : 1) * TICK_DT, room);
    if (damage <= 0) continue;
    asteroid.hp = Math.max(0, asteroid.hp - damage);
    asteroid.lastHitBy = unit.ownerId;
    minedThisTick.add(asteroid);
    load(unit, unit.hold + damage * CREDITS_PER_ASTEROID_HP);
  }
}

/** A ship mines with any part of its hull that touches a rock. */
function mineWithShips(state: ArenaState, ctx: SimContext) {
  const { creditAccrual, grids } = ctx;
  if (PLAYER_MINING_DPS <= 0) return;
  for (const [sessionId, player] of state.players) {
    if (player.hp <= 0) continue;
    const hull = hullOf(ctx, sessionId);
    const query = hull.radius + MAX_ASTEROID_RADIUS + PLAYER_MINING_REACH;
    grids.asteroids.forEachInRadius(player.x, player.y, query, (asteroid) => {
      if (asteroid.hp <= 0 || asteroid.salvage) return;
      const reach = asteroidRadius(asteroid.radius, asteroid.hp, asteroid.maxHp) + PLAYER_MINING_REACH;
      if (!hullReaches(player, hull.modules, asteroid.x, asteroid.y, reach)) return;
      const damage = Math.min(asteroid.hp, PLAYER_MINING_DPS * TICK_DT);
      asteroid.hp = Math.max(0, asteroid.hp - damage);
      asteroid.lastHitBy = sessionId;
      minedThisTick.add(asteroid);
      const prev = creditAccrual.get(sessionId) ?? 0;
      creditAccrual.set(sessionId, prev + damage * CREDITS_PER_ASTEROID_HP * (1 + coreBonus(hull.modules, "harvest")));
    });
  }
}
