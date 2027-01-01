import {
  areAllies,
  ArenaState,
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
  FINE_ORES,
} from "@openspace/shared";
import type { SimContext } from "./context.js";
import { BodyRef, setBodyRotation } from "./physics.js";
import type { Rock, Rocks } from "./rocks.js";

/** Where a ship starts, and starts again. */

const SPAWN_CANDIDATES = 24;
/** How far past the circle around a patch: its ore is in reach of the first miner. */
const BESIDE_PATCH = 90;
const CLEAR_OF_ROCKS = 70;
const PATCH_MINERALS = 40;
const NEAREST_PATCHES = 8;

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

/** Patches with enough left in them to start from, the nearest few. */
function patchesNear(rocks: Rocks, x: number, y: number): Rock[] {
  const rich = (reach: number) => rocks.near(x, y, reach).filter((r) => r.kind === "patch" && r.minerals >= PATCH_MINERALS);
  let found: Rock[] = [];
  for (let reach = SPAWN_AREA_HALF_EXTENT; found.length === 0 && reach < WORLD_WIDTH / 2; reach *= 2) found = rich(reach);
  return found.sort((a, b) => lengthOf(a.x - x, a.y - y) - lengthOf(b.x - x, b.y - y)).slice(0, NEAREST_PATCHES);
}

/** A spot beside a mineral patch there, clear of rocks, as far as possible from other live ships. */
export function openSpawnPoint(state: ArenaState, rocks: Rocks, id = ""): { x: number; y: number } {
  const around = spawnAround(state, id);
  const patches = patchesNear(rocks, around.x, around.y);
  let best = around;
  let bestGap = -Infinity;
  for (let i = 0; i < SPAWN_CANDIDATES; i++) {
    const patch = patches[Math.floor(Math.random() * patches.length)];
    const angle = Math.random() * Math.PI * 2;
    const far = patch ? patch.radius + BESIDE_PATCH : 0;
    const x = patch ? patch.x + Math.cos(angle) * far : around.x + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    const y = patch ? patch.y + Math.sin(angle) * far : around.y + (Math.random() * 2 - 1) * SPAWN_AREA_HALF_EXTENT;
    let gap = SPAWN_AREA_HALF_EXTENT * 4;
    for (const p of state.players.values()) {
      if (p.hp > 0) gap = Math.min(gap, lengthOf(p.x - x, p.y - y) - MAX_HULL_RADIUS);
    }
    // Any spot clear of rocks beats any spot inside one.
    if (rocks.near(x, y, CLEAR_OF_ROCKS).length > 0) gap -= WORLD_WIDTH;
    if (gap > bestGap) {
      bestGap = gap;
      best = { x, y };
    }
  }
  return best;
}

/** Put a dead pilot back in a starting ship, somewhere open. */
export function respawn(state: ArenaState, player: Player, ref: BodyRef, ctx: SimContext) {
  const { x: sx, y: sy } = openSpawnPoint(state, ctx.grids.rocks, player.id);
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
  // Whatever ore it had is in its wreck.
  for (const ore of FINE_ORES) player[ore] = 0;
  // And the levels of its drones went with it.
  player.fleet = 0;
  ctx.owed.delete(player.id);
  player.invested = 0;
}
