import { ArenaState, PlayerInput } from "@openspace/shared";
import { runBubbles } from "./bubbles.js";
import { advanceConstruction, rebuildHulls } from "./building.js";
import { runCarriers } from "./carrier.js";
import { hullOf, type SimContext, type TickResult } from "./context.js";
import { runCoreBlasts } from "./core-blast.js";
import { resolveCollisions } from "./damage.js";
import { cullAndRespawn } from "./deaths.js";
import { runDigs } from "./digging.js";
import { readBackUnits, runExplosions, runUnitAbilities, runUnitAI } from "./drones.js";
import { syncFleets } from "./fleet.js";
import { coolGrudges } from "./grudges.js";
import { runModuleAbilities } from "./guns.js";
import { mine } from "./mining.js";
import { BodyRef, PhysicsWorld, stepWorld } from "./physics.js";
import { stepProjectiles } from "./projectiles.js";
import { reserveForEngine } from "./repairs.js";
import { rebuildTickGrids, reindexMovers } from "./spatial.js";
import { applyPlayerInputs, moveShips } from "./steering.js";
import { runStrikes } from "./strikes.js";
import { runMedbays, runRepairs, runShieldGenerators } from "./upkeep.js";
import { claimWreckages } from "./wreckage.js";

/**
 * One tick of the arena, in the order it happens: ships take their pilots'
 * inputs, drones launch, choose and steer, physics moves everything, contacts
 * hurt, weapons and healing run at where things are now, and what was
 * destroyed is cleared away. Each part lives in the file it is imported from.
 */
export function simulateTick(
  state: ArenaState,
  inputQueues: Map<string, PlayerInput[]>,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
): TickResult {
  ctx.tickIndex = (ctx.tickIndex + 1) | 0;
  ctx.pendingEvents.length = 0;
  for (const event of ctx.queuedEvents.splice(0)) ctx.pendingEvents.push({ event });
  rebuildHulls(state, ctx.hulls);
  syncFleets(state, ctx);
  for (const p of state.players.values()) reserveForEngine(p, ctx.hulls.get(p.id));
  coolGrudges(state, ctx);
  applyPlayerInputs(state, inputQueues, bodyRefs, ctx);
  advanceConstruction(state);
  rebuildTickGrids(ctx.grids, state);
  ctx.paths.start(ctx.tickIndex);
  ctx.laps?.lap("ships");
  runCarriers(state, bodyRefs, (id) => hullOf(ctx, id), ctx);
  ctx.laps?.lap("carriers");
  runUnitAI(state, bodyRefs, ctx);
  ctx.laps?.lap("drones");
  stepWorld(phys);
  ctx.laps?.lap("physics");
  // Ships first: contact damage uses how fast they really moved.
  moveShips(state, bodyRefs, ctx);
  resolveCollisions(state, phys, bodyRefs, ctx);
  ctx.laps?.lap("collisions");
  readBackUnits(state, bodyRefs, ctx);
  // Re-index at the post-step positions so every pass below (abilities,
  // auras, projectiles, explosions, and the room's AOI views) queries
  // where things are now, not where they were before the physics step.
  reindexMovers(ctx.grids, state);
  ctx.laps?.lap("reindex");
  runDigs(ctx, state.units);
  mine(state, ctx, phys, bodyRefs);
  ctx.grids.rocks.tidy(ctx.tickIndex);
  runUnitAbilities(state, ctx);
  runModuleAbilities(state, ctx);
  runRepairs(state, ctx);
  runMedbays(state, ctx);
  runBubbles(state, ctx);
  runShieldGenerators(state, ctx);
  ctx.laps?.lap("abilities");
  stepProjectiles(state, ctx);
  runCoreBlasts(state, ctx, bodyRefs);
  runStrikes(state, ctx);
  runExplosions(state, ctx);
  ctx.laps?.lap("weapons");
  claimWreckages(state, bodyRefs, phys, ctx);
  return cullAndRespawn(state, bodyRefs, phys, ctx);
}
