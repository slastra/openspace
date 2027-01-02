import {
  alliesOf,
  AOI_RADIUS_U,
  ArenaState,
  CORE_DROP_WORTH,
  isDerelict,
  isInert,
  isPirate,
  lengthOf,
  lookupCombatant,
  parseRockSpot,
  type Module,
  MODULE_KIND_META,
  moduleBuildProgress,
  moduleKillBounty,
  modulePower,
  type Player,
  SALVAGE_LOCK_MS,
  salvageValue,
  SUB_CORE_BLAST_DAMAGE,
  SUB_CORE_BLAST_REACH,
  hasOres,
  moveOres,
  moduleOre,
  salvageOres,
} from "@openspace/shared";
import { removeModule } from "./building.js";
import { isLateHome, undock } from "./carrier.js";
import { hullOf, type SimContext, type TickResult } from "./context.js";
import { burstPlacedCore, lightFuse, shipWorth } from "./core-blast.js";
import { damage } from "./damage.js";
import { removeUnit } from "./fleet.js";
import { BodyRef, PhysicsWorld, removeBody, setSolid } from "./physics.js";
import { TickGrids } from "./spatial.js";
import { respawn } from "./spawning.js";
import { breakOff, dropWreckage, isUpgraded, keepOrders, scatterCores, sizeWreck } from "./wreckage.js";

/** Clearing away what was destroyed in a tick, and what that pays. */

/** How far from a dead ship's core its docked drones reappear. */
const SPILL_RADIUS = 30;

/**
 * Remove dead units and spent salvage (and their bodies). Respawn dead players:
 * teleport their body to a fresh spawn, reset HP/shield, increment
 * deathCount (so clients fire FX), and drop all of their owned units.
 */
export function cullAndRespawn(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
): TickResult {
  cullUnits(state, bodyRefs, phys, ctx);
  cullModules(state, bodyRefs, phys, ctx);
  cullSalvage(state, ctx.grids, bodyRefs, phys);

  // Dead players: on the first dead tick, break up the ship and spawn a
  // wreckage holding its credits and part of its modules' cost, and orphan
  // every owned unit (they orbit the wreckage in formation, see runUnitAI).
  // Anyone touching the wreckage claims everything (see claimWreckages).
  // Until respawn requested via `"respawn"`, the player stays dead and the
  // client shows the RESPAWN button.
  const respawnedIds: string[] = [];
  for (const [id, player] of state.players) {
    if (player.hp > 0 || isDerelict(id)) continue;
    const ref = bodyRefs.get(id);
    if (!ref) continue;
    if (!ctx.deathsHandled.has(id)) {
      ctx.deathsHandled.add(id);
      shipDestroyed(state, player, bodyRefs, phys, ctx);
    }
    if (!ctx.pendingRespawnSet.has(id)) continue;
    ctx.pendingRespawnSet.delete(id);
    ctx.deathsHandled.delete(id);
    respawn(state, player, ref, ctx);
    respawnedIds.push(id);
  }

  dropStaleFocus(state, ctx);
  return { respawnedIds, events: ctx.pendingEvents };
}

/** Drones that were destroyed this tick. */
function cullUnits(state: ArenaState, bodyRefs: Map<string, BodyRef>, phys: PhysicsWorld, ctx: SimContext) {
  const deadUnitIds: string[] = [];
  for (const [id, unit] of state.units) {
    if (unit.hp <= 0) deadUnitIds.push(id);
  }
  for (const id of deadUnitIds) {
    removeUnit(state, state.units.get(id)!, bodyRefs, phys, ctx);
  }
}

/** Parts that were destroyed this tick: whoever did it is paid, a core goes
 *  off, and what the part held on to breaks away. */
function cullModules(state: ArenaState, bodyRefs: Map<string, BodyRef>, phys: PhysicsWorld, ctx: SimContext) {
  const { lastAttackerByVictim } = ctx;
  const brokenShips = new Set<string>();
  const deadModules: string[] = [];
  for (const [id, s] of state.modules) {
    if (s.hp <= 0) deadModules.push(id);
  }
  for (const id of deadModules) {
    const s = state.modules.get(id)!;
    if (isDerelict(s.ownerId)) {
      // Worth nothing to whoever shot it off: miners have to fetch it.
      ctx.lostParts.push({ kind: s.kind, x: s.x, y: s.y });
      removeModule(state, s, bodyRefs, phys, ctx);
      brokenShips.add(s.ownerId);
      keepOrders(state, id, s.ownerId, ctx);
      continue;
    }
    const meta = MODULE_KIND_META[s.kind];
    const attackerId = lastAttackerByVictim.get(id);
    const attacker = attackerId ? state.players.get(attackerId) : undefined;
    if (attacker && meta && attacker.id !== s.ownerId) {
      const progress = moduleBuildProgress(meta, s.completesAt, state.serverTime);
      const reward = Math.floor(moduleKillBounty(meta, progress) * modulePower(s));
      const owner = state.players.get(s.ownerId);
      for (const [pilot, share] of shareBounty(state, attacker, s, reward)) {
        pay(ctx, pilot, share);
        ctx.pendingEvents.push({
          targetSessionId: pilot.id,
          event: {
            kind: "module-kill",
            moduleKind: s.kind,
            victimId: s.ownerId,
            victimName: owner?.name ?? "",
            victimColor: owner?.color ?? s.color,
            reward: share,
            x: s.x,
            y: s.y,
          },
        });
      }
    }
    if (s.kind === "subcore" && s.completesAt <= 0) {
      blowSubCore(s, attackerId, state, ctx);
      burstPlacedCore(state, ctx, s);
    }
    const ship = state.players.get(s.ownerId);
    if (ship && isUpgraded(s)) dropWreckage(state, ctx, ship, s.x, s.y, 0, SALVAGE_LOCK_MS, true);
    removeModule(state, s, bodyRefs, phys, ctx);
    brokenShips.add(s.ownerId);
  }
  for (const id of brokenShips) breakOff(state, id, bodyRefs, phys, ctx);
}

/** A finished sub core goes up as it dies, and hurts what is built against it. */
function blowSubCore(core: Module, attackerId: string | undefined, state: ArenaState, ctx: SimContext) {
  for (const m of hullOf(ctx, core.ownerId).modules) {
    if (m === core || m.hp <= 0) continue;
    if (lengthOf(m.gx - core.gx, m.gy - core.gy) > SUB_CORE_BLAST_REACH) continue;
    damage(m, SUB_CORE_BLAST_DAMAGE, attackerId, ctx, state, false);
  }
}

/** What each pilot gets of a bounty: `attacker` splits it with the allies who
 *  are near enough to see it happen, and keeps what doesn't divide. */
/** Give a pilot minerals. A destroyed ship can still earn some, by its core's
 *  blast or a shell still on its way, and what it holds is not carried over:
 *  those wait for the pilot's next ship. */
export function pay(ctx: SimContext, pilot: Player, minerals: number) {
  if (ctx.deathsHandled.has(pilot.id)) ctx.owed.set(pilot.id, (ctx.owed.get(pilot.id) ?? 0) + minerals);
  else pilot.credits += minerals;
}

export function shareBounty(state: ArenaState, attacker: Player, at: { x: number; y: number }, reward: number): [Player, number][] {
  const near = alliesOf(state, attacker.id)
    .map((id) => state.players.get(id)!)
    .filter((p) => p.hp > 0 && lengthOf(p.x - at.x, p.y - at.y) <= AOI_RADIUS_U);
  const each = Math.floor(reward / (near.length + 1));
  const shares: [Player, number][] = [[attacker, reward - each * near.length], ...near.map((p): [Player, number] => [p, each])];
  return shares.filter(([, share]) => share > 0);
}

/** Chunks the miners have emptied. */
function cullSalvage(state: ArenaState, grids: TickGrids, bodyRefs: Map<string, BodyRef>, phys: PhysicsWorld) {
  for (const [id, asteroid] of state.asteroids) {
    if (asteroid.hp > 0) continue;
    const ref = bodyRefs.get(id);
    if (ref) removeBody(phys, ref);
    bodyRefs.delete(id);
    state.asteroids.delete(id);
    grids.rocksIndexed = -1;
  }
}

/** The first tick of a ship being dead: the kill is told, its parts and
 *  minerals go into a wreck, and its drones are left around it. */
function shipDestroyed(
  state: ArenaState,
  player: Player,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  const { lastAttackerByVictim } = ctx;
  const id = player.id;
  // Kill event for the toast feed and the victim's death screen.
  // Empty killerId/Name/Color = environmental death (perimeter wall,
  // asteroid impact): the client renders it without a
  // killer name.
  const attackerId = lastAttackerByVictim.get(id) ?? "";
  const attacker = attackerId && attackerId !== id ? state.players.get(attackerId) : null;
  if (attacker) {
    ctx.killsByPlayer.set(attackerId, (ctx.killsByPlayer.get(attackerId) ?? 0) + 1);
  }
  ctx.pendingEvents.push({
    event: {
      kind: "kill",
      killerId: attacker ? attackerId : "",
      killerName: attacker?.name ?? "",
      killerColor: attacker?.color ?? "",
      victimId: id,
      victimName: player.name,
      victimColor: player.color,
      ...(ctx.edgeDeaths.delete(id) ? { byEdge: true } : {}),
      ...(ctx.rockDeaths.delete(id) ? { byRock: true } : {}),
    },
  });
  lastAttackerByVictim.delete(id);

  let hasFleet = false;
  for (const u of state.units.values()) {
    if (u.ownerId === id && !u.wreckageId) {
      hasFleet = true;
      break;
    }
  }
  lightFuse(state, ctx, player, shipWorth(state, id));
  const lost = [...state.modules.values()].filter((m) => m.ownerId === id);
  const loot = player.credits + salvageValue(lost);
  for (const m of lost) removeModule(state, m, bodyRefs, phys, ctx);
  // A pilot's own core is the prize for killing them, if there was a ship
  // around it; crashing into a rock gives nothing away. One they had captured is always lost with the ship.
  const core = player.hasCore || (!!attacker && !isPirate(id) && player.invested >= CORE_DROP_WORTH);
  player.hasCore = false;
  // No word of the levels going with it: a dead pilot knows.
  player.fleet = 0;
  if (loot > 0 || hasFleet || core || hasOres(player) || lost.some((m) => moduleOre(m))) {
    const wreck = dropWreckage(state, ctx, player, player.x, player.y, loot, 0, core);
    const wid = wreck.id;
    player.credits = 0;
    moveOres(player, wreck);
    // A pirate paid no ore for its parts: what it leaves is what it carried.
    if (!isPirate(id)) salvageOres(lost, wreck);
    sizeWreck(wreck);
    for (const u of state.units.values()) {
      if (u.ownerId === id && !u.wreckageId) {
        u.wreckageId = wid;
        // Drones that were inside spill out around the wreck.
        if (u.docked) {
          const angle = Math.random() * Math.PI * 2;
          undock(u, player.x + Math.cos(angle) * SPILL_RADIUS, player.y + Math.sin(angle) * SPILL_RADIUS, bodyRefs);
        } else if (isLateHome(u)) {
          const ref = bodyRefs.get(u.id);
          if (ref) setSolid(ref.body, true);
          u.returnSeconds = 0;
        }
        u.returning = false;
        u.targetId = "";
      }
    }
  }
  scatterCores(state, ctx, player);
  player.supplyUsed = 0;
  player.ownedUnitCount = 0;
  // Clear designated focus so respawn starts on auto-acquire — the
  // target the player chose pre-death is almost certainly no longer
  // relevant (and even if alive, units freshly orphaned have no
  // owner to read focus from until the player respawns).
  player.focusTargetId = "";
}

/** Stale-focus sweep: a designated target may have died, been recycled, or
 *  mined out this tick. Once its id no longer resolves to anything, drop the
 *  focus so client UI and behavior fall back to auto-acquire on the next AI
 *  pass. Cheap — N players × O(1) lookup. */
function dropStaleFocus(state: ArenaState, ctx: SimContext) {
  for (const player of state.players.values()) {
    if (!player.focusTargetId) continue;
    const combatant = lookupCombatant(state, player.focusTargetId);
    if (combatant && combatant.hp > 0 && !isInert(combatant)) continue;
    const asteroid = state.asteroids.get(player.focusTargetId);
    if (asteroid && asteroid.hp > 0) continue;
    // Whether there is anything left to dig there is for the miners to say.
    const spot = parseRockSpot(player.focusTargetId);
    if (spot && ctx.grids.rocks.byId.has(spot.rockId)) continue;
    player.focusTargetId = "";
  }
}
