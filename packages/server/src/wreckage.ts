import {
  ArenaState,
  CORE_WRECK_HALF_SIZE,
  hullReaches,
  looseModules,
  isDerelict,
  severedModules,
  SALVAGE_LOCK_MS,
  salvageValue,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  WRECKAGE_LIFETIME_MS,
  Wreckage,
  wreckageHalfSize,
  UNIT_KIND_META,
  type Player,
  type Module,
  lengthOf,
  moveOres,
  salvageOres,
  fleetLevel,
  isPirate,
  FINE_ORES,
} from "@openspace/shared";
import { BodyRef, PhysicsWorld, removeBody, setColliderOwnerBit } from "./physics.js";
import { removeModule } from "./building.js";
import { hullOf, type SimContext } from "./context.js";
import { fitDrone, forgetUnit, ownerSlotIndexes, takeLowestFreeSlot } from "./fleet.js";

/** A wreck comes no nearer to the edge of the world than this. */
export const WRECK_EDGE_MARGIN = 220;
/** How far out a Dreadnought's extra cores land, and how much longer they stay. */
const CORE_SCATTER = 170;
const EXTRA_CORE_MS = 45_000;

/**
 * Per-tick wreckage claim + expiry. Any live player whose ship overlaps a
 * wreckage instantly inherits everything: credits added, every orphan unit
 * (i.e. unit.wreckageId === wid) ownership transfers and AI resumes
 * normally. Past `expiresAt`, an unclaimed wreckage despawns and its
 * orphan units are removed (with their bodies).
 */
export function claimWreckages(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  if (state.wreckages.size === 0) return;
  const now = state.serverTime;
  const removed: string[] = [];

  for (const [wid, w] of state.wreckages) {
    if (now >= w.expiresAt) {
      for (const [uid, u] of state.units) {
        if (u.wreckageId !== wid) continue;
        const ref = bodyRefs.get(uid);
        if (ref) removeBody(phys, ref);
        bodyRefs.delete(uid);
        state.units.delete(uid);
        forgetUnit(ctx, uid);
      }
      removed.push(wid);
      continue;
    }

    if (now < w.claimableAt) continue;

    let claimerId = "";
    let claimer: Player | null = null;
    for (const [pid, p] of state.players) {
      if (p.hp <= 0 || isDerelict(pid)) continue;
      if (!hullReaches(p, hullOf(ctx, pid).modules, w.x, w.y, w.halfSize)) continue;
      // Whoever has room for the core goes first.
      if (claimer && (!w.core || p.hasCore)) continue;
      claimer = p;
      claimerId = pid;
      if (!w.core || !p.hasCore) break;
    }
    if (!claimer) continue;

    // Someone with a core aboard already can't take another: it stays, and
    // everything else goes with them.
    const leaveCore = w.core && claimer.hasCore;
    if (w.core && !leaveCore) claimer.hasCore = true;
    claimer.credits += w.credits;
    w.credits = 0;
    moveOres(w, claimer);
    const claimerBit = ctx.ownerBitOf?.(claimerId);
    const takenSlots = ownerSlotIndexes(state, claimerId);
    for (const u of state.units.values()) {
      if (u.wreckageId !== wid) continue;
      if (u.ownerId !== claimerId) u.captured = true;
      u.ownerId = claimerId;
      u.wreckageId = "";
      // It is as good as its new pilot's are.
      fitDrone(u, fleetLevel(claimer.fleet, u.kind));
      // Renumber into the claimer's sequence; the old owner's indexes
      // would collide with the claimer's own units.
      u.slotIndex = takeLowestFreeSlot(takenSlots);
      const meta = UNIT_KIND_META[u.kind];
      if (meta) claimer.supplyUsed += meta.supplyCost;
      claimer.ownedUnitCount++;
      // Refresh the unit's collision group so it passes through its new ship.
      if (claimerBit !== undefined) {
        const ref = bodyRefs.get(u.id);
        if (ref) setColliderOwnerBit(phys, ref.colliderHandle, claimerBit);
      }
    }
    if (!leaveCore) removed.push(wid);
  }

  for (const wid of removed) state.wreckages.delete(wid);
}

/** A wreck is as big as what is in it, ore and all: call again once its ore
 *  is aboard. */
export function sizeWreck(w: Wreckage) {
  const ore = FINE_ORES.reduce((sum, kind) => sum + w[kind], 0);
  w.halfSize = Math.max(w.core ? CORE_WRECK_HALF_SIZE : 0, wreckageHalfSize(w.credits + ore));
}

export function dropWreckage(
  state: ArenaState,
  ctx: SimContext,
  from: Player,
  x: number,
  y: number,
  credits: number,
  lockMs: number,
  core = false,
): Wreckage {
  const w = new Wreckage();
  w.id = ctx.allocWreckageId();
  // What is lost at the deadly edge can still be fetched: it lands a little way in.
  w.x = Math.min(WORLD_WIDTH - WRECK_EDGE_MARGIN, Math.max(WRECK_EDGE_MARGIN, x));
  w.y = Math.min(WORLD_HEIGHT - WRECK_EDGE_MARGIN, Math.max(WRECK_EDGE_MARGIN, y));
  w.color = from.color;
  w.ownerId = from.id;
  w.ownerName = from.name;
  w.credits = credits;
  w.core = core;
  sizeWreck(w);
  w.claimableAt = state.serverTime + lockMs;
  w.expiresAt = state.serverTime + WRECKAGE_LIFETIME_MS;
  state.wreckages.set(w.id, w);
  return w;
}

/** Leave the cores a Dreadnought had on top of the first in a ring around its
 *  wreck. They stay longer, since a pilot can only carry one at a time. */
export function scatterCores(state: ArenaState, ctx: SimContext, ship: Player) {
  const count = ctx.extraCores.get(ship.id) ?? 0;
  ctx.extraCores.delete(ship.id);
  for (let i = 0; i < count; i++) {
    const angle = ship.rotation + (i / count) * Math.PI * 2;
    const x = ship.x + Math.cos(angle) * CORE_SCATTER;
    const y = ship.y + Math.sin(angle) * CORE_SCATTER;
    dropWreckage(state, ctx, ship, x, y, 0, 0, true).expiresAt += EXTRA_CORE_MS;
  }
}

/**
 * Shed every module that lost its connection to the core, or the last core in
 * reach of it. The pieces are
 * gone for good; part of their cost stays behind as one salvage wreck. A
 * ship that died this tick is left alone: its whole hull goes in its wreck.
 */
export function breakOff(
  state: ArenaState,
  ownerId: string,
  bodyRefs: Map<string, BodyRef>,
  phys: PhysicsWorld,
  ctx: SimContext,
) {
  const ship = state.players.get(ownerId);
  if (!ship || ship.hp <= 0) return;
  const dead = isDerelict(ownerId);
  const attached = hullOf(ctx, ownerId).modules.filter((m) => state.modules.has(m.id));
  const loose = dead ? severedModules(attached) : looseModules(attached);
  if (loose.length === 0) return;
  let x = 0;
  let y = 0;
  for (const m of loose) {
    x += m.x / loose.length;
    y += m.y / loose.length;
    removeModule(state, m, bodyRefs, phys, ctx);
    if (!dead) continue;
    ctx.lostParts.push({ kind: m.kind, x: m.x, y: m.y });
    keepOrders(state, m.id, ownerId, ctx);
  }
  if (dead) return;
  const wreck = dropWreckage(state, ctx, ship, x, y, salvageValue(loose), SALVAGE_LOCK_MS, loose.some(isUpgraded));
  if (!isPirate(ownerId)) salvageOres(loose, wreck);
  sizeWreck(wreck);
}

/** Whoever was ordered onto part `lostId` of the derelict goes on to the part
 *  nearest to them, so taking it apart isn't a click for every piece. */
export function keepOrders(state: ArenaState, lostId: string, derelictId: string, ctx: SimContext) {
  for (const p of state.players.values()) {
    if (p.focusTargetId === lostId) p.focusTargetId = nearestPart(state, ctx, derelictId, p);
  }
}

/** The part of a ship nearest to a point: its core's id with nothing left. */
export function nearestPart(state: ArenaState, ctx: SimContext, shipId: string, to: { x: number; y: number }): string {
  let best = shipId;
  let bestDistance = Infinity;
  for (const m of hullOf(ctx, shipId).modules) {
    if (m.hp <= 0 || !state.modules.has(m.id)) continue;
    const d = lengthOf(m.x - to.x, m.y - to.y);
    if (d >= bestDistance) continue;
    bestDistance = d;
    best = m.id;
  }
  return best;
}

/** Losing one of these leaves a broken core for whoever gets there first, which
 *  makes a much-upgraded ship worth sniping at. */
export function isUpgraded(m: Module): boolean {
  return m.kind === "subcore" && m.level >= 2;
}
