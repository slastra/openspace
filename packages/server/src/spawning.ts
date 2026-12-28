import {
  areAllies,
  ArenaState,
  ASTEROID_MIN_SPACING,
  clamp,
  isPilot,
  lengthOf,
  MAX_HULL_RADIUS,
  type Player,
  PLAYER_MAX_HP,
  SPAWN_AREA_HALF_EXTENT,
  SPAWN_INVULN_MS,
  SPAWN_NEAR_PILOTS,
  STARTING_CREDITS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@openspace/shared";
import type { SimContext } from "./context.js";
import { BodyRef, setBodyRotation } from "./physics.js";

/** Where a ship starts, and starts again. */

const SPAWN_CANDIDATES = 24;

/** Where `id` starts: near an ally if they have one flying, or else some way
 *  off another pilot, and in the middle of the arena when there is nobody. */
function spawnAround(state: ArenaState, id: string): { x: number; y: number } {
  const flying = [...state.players.values()].filter((p) => p.hp > 0 && p.id !== id && isPilot(p.id));
  const allies = flying.filter((p) => areAllies(state, id, p.id));
  const near = allies.length > 0 ? allies : flying;
  const pick = near[Math.floor(Math.random() * near.length)];
  if (!pick) return { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2 };
  const angle = Math.random() * Math.PI * 2;
  const within = (v: number, size: number) => clamp(v, SPAWN_AREA_HALF_EXTENT * 1.5, size - SPAWN_AREA_HALF_EXTENT * 1.5);
  return {
    x: within(pick.x + Math.cos(angle) * SPAWN_NEAR_PILOTS, WORLD_WIDTH),
    y: within(pick.y + Math.sin(angle) * SPAWN_NEAR_PILOTS, WORLD_HEIGHT),
  };
}

/** A spot there clear of rocks, as far as possible from other live ships. */
export function openSpawnPoint(state: ArenaState, id = ""): { x: number; y: number } {
  const around = spawnAround(state, id);
  let best = around;
  let bestGap = -Infinity;
  for (let i = 0; i < SPAWN_CANDIDATES; i++) {
    const x = around.x + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    const y = around.y + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    let gap = SPAWN_AREA_HALF_EXTENT * 4;
    for (const p of state.players.values()) {
      if (p.hp > 0) gap = Math.min(gap, lengthOf(p.x - x, p.y - y) - MAX_HULL_RADIUS);
    }
    for (const a of state.asteroids.values()) {
      // Any spot clear of rocks beats any spot inside one.
      if (lengthOf(a.x - x, a.y - y) < a.radius + ASTEROID_MIN_SPACING) gap -= WORLD_WIDTH;
    }
    if (gap > bestGap) {
      bestGap = gap;
      best = { x, y };
    }
  }
  return best;
}

/** Put a dead pilot back in a starting ship, somewhere open. */
export function respawn(state: ArenaState, player: Player, ref: BodyRef, ctx: SimContext) {
  const { x: sx, y: sy } = openSpawnPoint(state, player.id);
  ref.body.setTranslation({ x: sx, y: sy }, true);
  ref.body.setLinvel({ x: 0, y: 0 }, true);
  player.x = sx;
  player.y = sy;
  player.rotation = player.lastRotation = 0;
  setBodyRotation(ref.body, 0);
  player.hp = PLAYER_MAX_HP;
  player.shield = 0;
  player.maxShield = 0;
  player.deathCount++;
  // Reset spawn invuln on each respawn so the player has time to fly
  // build before taking hits.
  player.invulnerableUntil = state.serverTime + SPAWN_INVULN_MS;
  player.credits = STARTING_CREDITS + (ctx.owed.get(player.id) ?? 0);
  ctx.owed.delete(player.id);
  player.invested = 0;
}
