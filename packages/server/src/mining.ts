import {
  Asteroid,
  asteroidRadius,
  ArenaState,
  coreBonus,
  CREDITS_PER_ASTEROID_HP,
  PLAYER_MINING_REACH,
  ROCK_CELL,
  ROCK_OPEN,
  lengthOf,
  isDerelict,
  SALVAGE_LOADING,
  TICK_DT,
  isInert,
  UNIT_KIND_META,
  ORES,
  FINE_ORES,
  addOre,
  type Player,
  droneStats,
} from "@openspace/shared";
import { BodyRef, PhysicsWorld } from "./physics.js";
import { load } from "./carrier.js";
import { hullOf, type SimContext } from "./context.js";
import type { Rock } from "./rocks.js";

/** Chunks that lost HP this tick; their colliders are resized after. */
const minedThisTick = new Set<Asteroid>();
/** Collider resizes smaller than this are skipped (world units). */
const ASTEROID_RESIZE_STEP = 0.25;

/**
 * Per-tick mining besides what miners dig (digging.ts). One in reach of the
 * chunk of salvage it is after loads `miningDps` a second of it until it is
 * full; it is paid for on docking (carrier.ts). Ships dig at rock too, much
 * slower and straight into their account, so a pilot without miners can start
 * from nothing. Salvage is for miners only.
 */
export function mine(
  state: ArenaState,
  ctx: SimContext,
  phys: PhysicsWorld,
  bodyRefs: Map<string, BodyRef>,
) {
  minedThisTick.clear();
  mineWithUnits(state);
  mineWithShips(state, ctx);
  // A chunk shrinks: keep its collider at the size clients draw it.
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
    const stats = droneStats(unit.kind, unit.level);
    const room = (stats.cargo - unit.hold) / CREDITS_PER_ASTEROID_HP;
    const damage = Math.min(asteroid.hp, dps * stats.dig * (asteroid.salvage ? SALVAGE_LOADING : 1) * TICK_DT, room);
    if (damage <= 0) continue;
    asteroid.hp = Math.max(0, asteroid.hp - damage);
    asteroid.lastHitBy = unit.ownerId;
    minedThisTick.add(asteroid);
    load(unit, unit.hold + damage * CREDITS_PER_ASTEROID_HP);
  }
}

/** Ticks between a ship's bites at the rock it lies against. */
const SHIP_DIG_TICKS = 3;
/** How much slower than a miner. */
const SHIP_DIG_POWER = 0.17;

/** A ship digs at the one block nearest to any of its parts, ore before stone. */
function mineWithShips(state: ArenaState, ctx: SimContext) {
  let n = 0;
  for (const [id, player] of state.players) {
    if (player.hp <= 0 || isDerelict(id) || (ctx.tickIndex + n++) % SHIP_DIG_TICKS !== 0) continue;
    const hull = hullOf(ctx, id);
    const near = ctx.grids.rocks.near(player.x, player.y, hull.radius + SHIP_DIG_REACH);
    if (near.length === 0) continue;
    let best: { rock: Rock; cell: number } | null = null;
    let least = SHIP_DIG_REACH;
    const look = (x: number, y: number) => {
      for (const rock of near) {
        for (const [dx, dy] of AROUND) {
          const cell = rock.grid.cellAt(x + dx * ROCK_CELL, y + dy * ROCK_CELL);
          if (cell < 0 || rock.grid.fill[cell]! <= ROCK_OPEN) continue;
          const d = lengthOf(rock.grid.cellX(cell) - x, rock.grid.cellY(cell) - y) * (rock.ore[cell]! > 0 ? 0.5 : 1);
          if (d >= least) continue;
          least = d;
          best = { rock, cell };
        }
      }
    };
    look(player.x, player.y);
    for (const m of hull.modules) look(m.x, m.y);
    const spot = best as { rock: Rock; cell: number } | null;
    if (!spot) continue;
    const ore = spot.rock.kinds[spot.cell]!;
    const got = spot.rock.dig(spot.cell, TICK_DT * SHIP_DIG_TICKS, SHIP_DIG_POWER);
    if (got > 0) earn(ctx, id, got, ore);
  }
}

/** From the middle of a part to that of a block it touches, and some. */
const SHIP_DIG_REACH = ROCK_CELL + PLAYER_MINING_REACH * 2;
const AROUND = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [dx, dy] as const));

/** What a ship dug up itself goes straight into its account. `ore` is which,
 *  as `oreIndex` numbers them. */
export function earn(ctx: SimContext, id: string, amount: number, ore = 0) {
  credit(ctx, id, ore, amount * (1 + coreBonus(hullOf(ctx, id).modules, "harvest")));
}

/** Add to what a pilot has of an ore. Parts of one wait until they make a
 *  whole (see `payOut`). */
export function credit(ctx: SimContext, id: string, ore: number, amount: number) {
  if (ore === 0) {
    ctx.creditAccrual.set(id, (ctx.creditAccrual.get(id) ?? 0) + amount);
    return;
  }
  let fine = ctx.fineAccrual.get(id);
  if (!fine) ctx.fineAccrual.set(id, (fine = ORES.map(() => 0)));
  fine[ore]! += amount;
}

/** Hand the pilots the whole units of what has come in for them. */
export function payOut(ctx: SimContext, players: { get(id: string): Player | undefined }) {
  for (const [id, accrued] of ctx.creditAccrual) {
    if (accrued < 1) continue;
    const whole = Math.floor(accrued);
    ctx.creditAccrual.set(id, accrued - whole);
    const player = players.get(id);
    if (player) player.credits += whole;
  }
  for (const [id, fine] of ctx.fineAccrual) {
    const player = players.get(id);
    FINE_ORES.forEach((ore, n) => {
      const whole = Math.floor(fine[n + 1]!);
      if (whole < 1) return;
      fine[n + 1]! -= whole;
      if (player) addOre(player, ore, whole);
    });
  }
}
