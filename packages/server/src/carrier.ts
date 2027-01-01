import {
  ArenaState,
  Combatant,
  Player,
  TICK_DT,
  TICK_MS,
  UNIT_KIND_META,
  type UnitRole,
  Unit,
  UnitKindMeta,
  isSpared,
  isInert,
  lookupCombatant,
  MODULE_KIND_META,
  coreBonus,
  modulePower,
  teamOf,
  lengthOf,
  droneStats,
  fleetLevel,
} from "@openspace/shared";
import {
  BodyRef,
  bodyVelocity,
  setBodyEnabled,
  setSolid,
  setBodyPosition,
  setBodyVelocity,
} from "./physics.js";
import type { Hull, SimContext } from "./context.js";
import { findLode, lodeTarget, stopDigging } from "./digging.js";
import { credit } from "./mining.js";
import { nearestWork } from "./repairs.js";
import { gridNearestAsteroid, gridNearestEnemy } from "./spatial.js";

/**
 * Carrier drones. A ship's drones live inside it: hidden, safe and healing.
 * They launch from its bays when there is work in reach, and fly home when
 * hurt, idle, recalled, too far out, or over the supply cap.
 *
 *   docked -> deployed -> returning -> docked
 *
 * This module decides who launches and who goes home, and handles both
 * moves. What a deployed drone does in between is its kind's behavior
 * (behaviors.ts), or its place in the formation (formation.ts).
 */

/** Deployed drones work within this distance of their ship, ordered targets
 *  included, and turn back past it. */
export const CONTROL_RANGE = 900;
/** Attackers launch at enemies this far beyond their own aggro radius: that
 *  radius is measured from a drone, and here the ship does the looking. */
const LAUNCH_REACH = 250;
/** Escorts launch while an enemy is within this distance of the ship, or on an
 *  attack order, which reaches as far as it does for attackers. */
const ESCORT_RANGE = 700;
/** How long escorts stay out once neither is true. */
const ESCORT_LINGER_MS = 2500;

/** A drone needs this much HP to launch, */
const LAUNCH_HP_FRAC = 0.9;
/** and goes home below this much. */
const RETREAT_HP_FRAC = 0.35;
/** Seconds without a target before a drone goes home. */
const IDLE_SECONDS = 1;
/** The core sends out one drone per this many ms. Slow on purpose: getting a
 *  swarm out quickly is what bays are for (`launchIntervalMs`). */
const CORE_LAUNCH_INTERVAL_MS = 800;
/** Speed a drone leaves its launch point with, on top of the ship's. */
const LAUNCH_SPEED = 160;
/** A returning drone docks within this distance of a dock point. */
const DOCK_DISTANCE = 22;
/** One still outside after this long is probably shut out by an enemy hull
 *  pressed against the ship, so its docking distance grows until it is in. */
const DOCK_PATIENCE_SECONDS = 4;
const DOCK_REACH_GROWTH = 60;
const DOCK_REACH_MAX = 200;
/** HP/s a docked drone regains; finished medbays add theirs on top. */
const DOCK_HEAL_HPS = 10;

/** One ship's launch bookkeeping, kept across ticks. */
export interface CarrierState {
  /** Server time each launch point (bay id, or the ship's) is ready again. */
  readyAt: Map<string, number>;
  /** Server time until which escorts stay out. */
  escortUntil: number;
  /** What its escorts face: the ordered target, or else the nearest enemy. */
  threat?: { x: number; y: number } | null;
  /** What it saw when it last looked around, and the tick it does so again. */
  contacts?: Contacts;
  looksAt?: number;
}

/** Ticks between two looks around a ship. Looking covers a wide circle, and
 *  what is there changes little in a tenth of a second. */
const LOOK_TICKS = 3;

/** A place drones leave from and return to. */
interface DockPoint {
  id: string;
  x: number;
  y: number;
  /** Time between two launches from here. */
  intervalMs: number;
}

/** The core and every finished bay. */
function dockPoints(ship: Player, hull: Hull): DockPoint[] {
  const points: DockPoint[] = [];
  for (const m of hull.modules) {
    const intervalMs = MODULE_KIND_META[m.kind]?.launchIntervalMs;
    if (intervalMs && m.hp > 0 && m.completesAt <= 0) {
      points.push({ id: m.id, x: m.x, y: m.y, intervalMs: intervalMs / modulePower(m) });
    }
  }
  points.push({ id: ship.id, x: ship.x, y: ship.y, intervalMs: CORE_LAUNCH_INTERVAL_MS });
  return points;
}

/** Advance every ship's drones: launch, send home, dock and heal. */
export function runCarriers(
  state: ArenaState,
  bodyRefs: Map<string, BodyRef>,
  hullOf: (ownerId: string) => Hull,
  ctx: SimContext,
) {
  const fleets = new Map<string, Unit[]>();
  for (const u of state.units.values()) {
    if (u.wreckageId || u.hp <= 0) continue;
    const fleet = fleets.get(u.ownerId);
    if (fleet) fleet.push(u);
    else fleets.set(u.ownerId, [u]);
  }
  for (const id of ctx.carriers.keys()) if (!fleets.has(id)) ctx.carriers.delete(id);

  for (const [ownerId, fleet] of fleets) {
    const ship = state.players.get(ownerId);
    if (!ship || ship.hp <= 0) continue;
    let carrier = ctx.carriers.get(ownerId);
    if (!carrier) ctx.carriers.set(ownerId, (carrier = { readyAt: new Map(), escortUntil: 0 }));
    const hull = hullOf(ownerId);
    const docks = dockPoints(ship, hull);
    if (!carrier.contacts || ctx.tickIndex >= (carrier.looksAt ?? 0)) {
      carrier.contacts = scan(state, ship, hull, fleet, ctx);
      carrier.looksAt = ctx.tickIndex + LOOK_TICKS;
    }
    const contacts = fresh(carrier.contacts);
    if (contacts.focus || contacts.enemyDistance <= ESCORT_RANGE) {
      carrier.escortUntil = Math.max(carrier.escortUntil, state.serverTime + ESCORT_LINGER_MS);
    }
    carrier.threat = contacts.focus ?? contacts.enemy;
    const escorting = state.serverTime < carrier.escortUntil;
    let mining = 0;
    for (const u of fleet) if (!u.docked && !u.returning && UNIT_KIND_META[u.kind]?.role === "mine") mining++;
    // Charging a jump calls everyone in: whoever is aboard goes along.
    const recalled = ship.chargeSeq > 0;

    groundExcess(ship, fleet);
    healDocked(fleet, hull);
    for (const unit of fleet) {
      const meta = UNIT_KIND_META[unit.kind];
      if (!meta) continue;
      if (unit.docked) {
        if (recalled || unit.grounded || unit.hp < unit.maxHp * LAUNCH_HP_FRAC) continue;
        const target = launchTarget(meta, contacts, escorting);
        if (target === null) continue;
        // No more miners than there are places to dig.
        if (meta.role === "mine" && contacts.rockRoom <= mining) continue;
        const from = docks.find((d) => (carrier.readyAt.get(d.id) ?? 0) <= state.serverTime);
        if (!from) continue; // every launch point is busy: wait for a turn
        carrier.readyAt.set(from.id, state.serverTime + from.intervalMs - TICK_MS / 2);
        launch(unit, target, from, ship, bodyRefs);
        if (meta.role === "mine") mining++;
        continue;
      }
      if (!unit.returning) unit.returning = recalled || shouldReturn(unit, meta, ship, escorting);
      if (!unit.returning) continue;
      unit.targetId = "";
      stopDigging(ctx, unit.id);
      const wasLate = isLateHome(unit);
      unit.returnSeconds += TICK_DT;
      if (!wasLate && isLateHome(unit)) {
        const ref = bodyRefs.get(unit.id);
        if (ref) setSolid(ref.body, false);
      }
      const dock = nearestDock(unit, docks);
      if (lengthOf(dock.x - unit.x, dock.y - unit.y) <= dockReach(unit)) {
        dockUnit(unit, bodyRefs);
        unload(unit, hull, ctx);
      }
    }
  }
}

/** How much of what a miner carries is each of the fine ores. */
const HELD = ["heldJade", "heldCobalt", "heldRuby", "heldIron"] as const;

/** Set how much a miner carries. Clients only hear of whole units, and of
 *  the ore that most of it is. Emptied, it carries none of any. */
export function load(unit: Unit, amount: number) {
  unit.hold = amount;
  const whole = Math.floor(amount + 1e-6);
  if (unit.cargo !== whole) unit.cargo = whole;
  if (amount <= 0) for (const key of HELD) unit[key] = 0;
  let most = 0;
  let gold = amount;
  HELD.forEach((key, n) => {
    gold -= unit[key];
    if (unit[key] > (most === 0 ? 0 : unit[HELD[most - 1]!])) most = n + 1;
  });
  if (most !== 0 && gold > unit[HELD[most - 1]!]) most = 0;
  if (unit.cargoOre !== most) unit.cargoOre = most;
}

/** What a miner carries, in whole units of each. */
export function cargoOf(unit: Unit): { gold: number; jade: number; cobalt: number; ruby: number; iron: number } {
  const [jade, cobalt, ruby, iron] = HELD.map((key) => Math.floor(unit[key] + 1e-6)) as [number, number, number, number];
  const fine = HELD.reduce((sum, key) => sum + unit[key], 0);
  return { gold: Math.floor(unit.hold - fine + 1e-6), jade, cobalt, ruby, iron };
}

/** Take some of an ore aboard, which `oreIndex` numbers. */
export function stow(unit: Unit, ore: number, amount: number) {
  const key = HELD[ore - 1];
  if (key) unit[key] += amount;
  load(unit, unit.hold + amount);
}

/** A miner has docked: what it carries is its ship's now. */
function unload(unit: Unit, hull: Hull, ctx: SimContext) {
  if (unit.hold <= 0) return;
  const times = 1 + coreBonus(hull.modules, "harvest");
  let gold = unit.hold;
  HELD.forEach((key, n) => {
    gold -= unit[key];
    if (unit[key] > 0) credit(ctx, unit.ownerId, n + 1, unit[key] * times);
  });
  if (gold > 0) credit(ctx, unit.ownerId, 0, gold * times);
  load(unit, 0);
}

/** What a ship can see that would make drones launch. */
interface Contacts {
  /** Ordered target, if it is an enemy in control range. */
  focus: Combatant | null;
  enemy: Combatant | null;
  enemyDistance: number;
  /** What miners should go for, and how many have room there. */
  rockId: string;
  rockRoom: number;
  /** Something of ours that a repair drone could go and fix, or help build. */
  toRepair: Combatant | null;
}

/** Looks only for what some drone in the fleet would act on. */
function scan(state: ArenaState, ship: Player, hull: Hull, fleet: Unit[], ctx: SimContext): Contacts {
  const { x, y } = ship;
  const inside = new Set<UnitRole>();
  let fights = false;
  let mines = false;
  for (const u of fleet) {
    const role = UNIT_KIND_META[u.kind]?.role;
    if (!role) continue;
    if (u.docked) inside.add(role);
    if (role === "mine") mines = true;
    if (role === "escort" || (role === "attack" && u.docked)) fights = true;
  }
  const ordered = ship.focusTargetId ? lookupCombatant(state, ship.focusTargetId) : null;
  const focus =
    ordered && ordered.hp > 0 && !isInert(ordered) && !isSpared(state, teamOf(ordered), ship.id) && inControlRange(ship, ordered)
      ? ordered
      : null;
  const enemy = fights ? gridNearestEnemy(state, ctx.grids.combatants, ship.id, x, y, CONTROL_RANGE) : null;
  const miningRange = UNIT_KIND_META.miner?.miningRange ?? 0;
  const orderedRock = state.asteroids.get(ship.focusTargetId);
  const rock =
    orderedRock && orderedRock.hp > 0 && inControlRange(ship, orderedRock)
      ? orderedRock
      : mines ? gridNearestAsteroid(ctx.grids.asteroids, x, y, miningRange + hull.radius) : null;
  // Salvage first: it is soon gone.
  const lode = mines && !rock ? findLode(ctx, ship, hull, ctx.lodes.get(ship.id) ?? null) : null;
  if (lode) ctx.lodes.set(ship.id, lode);
  else ctx.lodes.delete(ship.id);
  const repairRange = droneStats("repair", fleetLevel(ship.fleet, "repair")).repairRange;
  return {
    focus,
    enemy,
    enemyDistance: enemy ? lengthOf(enemy.x - x, enemy.y - y) : Infinity,
    rockId: rock?.id ?? (lode ? lodeTarget(lode) : ""),
    rockRoom: rock ? Infinity : (lode?.room ?? 0),
    toRepair: inside.has("repair")
      ? nearestWork(state, ctx.grids.combatants, ship.id, "", x, y, repairRange + hull.radius)
      : null,
  };
}

/** Contacts from a tick or two ago, without what died or went aboard since. */
function fresh(seen: Contacts): Contacts {
  const gone = (c: Combatant | null) => c !== null && (c.hp <= 0 || isInert(c));
  if (gone(seen.focus)) seen.focus = null;
  if (gone(seen.enemy)) {
    seen.enemy = null;
    seen.enemyDistance = Infinity;
  }
  if (gone(seen.toRepair)) seen.toRepair = null;
  return seen;
}

export function inControlRange(ship: { x: number; y: number }, p: { x: number; y: number }): boolean {
  return lengthOf(p.x - ship.x, p.y - ship.y) <= CONTROL_RANGE;
}

/** Whether a docked drone of this kind has something to do: the id of its
 *  first target ("" for escorts, who just take up position), or null. */
function launchTarget(meta: UnitKindMeta, contacts: Contacts, escorting: boolean): string | null {
  switch (meta.role) {
    case "attack": {
      if (contacts.focus) return contacts.focus.id;
      return contacts.enemy && contacts.enemyDistance <= meta.aggroRadius + LAUNCH_REACH ? contacts.enemy.id : null;
    }
    case "mine":
      return contacts.rockId || null;
    case "repair":
      return contacts.toRepair?.id ?? null;
    case "escort":
      return escorting ? "" : null;
  }
}

function shouldReturn(unit: Unit, meta: UnitKindMeta, ship: Player, escorting: boolean): boolean {
  if (unit.grounded || unit.hp < unit.maxHp * RETREAT_HP_FRAC || !inControlRange(ship, unit)) return true;
  if (meta.role === "escort") return !escorting;
  if (meta.cargo && unit.hold > droneStats(unit.kind, unit.level).cargo - 0.01) return true;
  unit.idleSeconds = unit.targetId ? 0 : unit.idleSeconds + TICK_DT;
  return unit.idleSeconds >= IDLE_SECONDS;
}

/** Ground the newest drones of a fleet that is over its supply cap (hull
 *  was lost). They come home and stay docked until there is room again.
 *  `slotIndex` never changes while a drone lives, so the choice is stable. */
function groundExcess(ship: Player, fleet: Unit[]) {
  let over = -ship.supplyCap;
  for (const u of fleet) over += UNIT_KIND_META[u.kind]?.supplyCost ?? 1;
  if (over > 0) fleet.sort((a, b) => b.slotIndex - a.slotIndex);
  for (const u of fleet) {
    u.grounded = over > 0;
    if (over > 0) over -= UNIT_KIND_META[u.kind]?.supplyCost ?? 1;
  }
}

function healDocked(fleet: Unit[], hull: Hull) {
  let hps = DOCK_HEAL_HPS;
  for (const m of hull.modules) {
    if (m.hp > 0 && m.completesAt <= 0) hps += (MODULE_KIND_META[m.kind]?.healHps ?? 0) * modulePower(m);
  }
  for (const u of fleet) {
    if (u.docked && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + hps * TICK_DT);
  }
}

function launch(unit: Unit, targetId: string, from: DockPoint, ship: Player, bodyRefs: Map<string, BodyRef>) {
  undock(unit, from.x, from.y, bodyRefs);
  unit.targetId = targetId;
  // Outward from the core; from the core itself, toward the bow.
  const dx = from.x - ship.x;
  const dy = from.y - ship.y;
  const angle = dx || dy ? Math.atan2(dy, dx) : ship.rotation;
  unit.rotation = angle;
  const shipRef = bodyRefs.get(ship.id);
  const ref = bodyRefs.get(unit.id);
  if (!ref || !shipRef) return;
  const v = bodyVelocity(shipRef.body);
  setBodyVelocity(ref.body, v.x + Math.cos(angle) * LAUNCH_SPEED, v.y + Math.sin(angle) * LAUNCH_SPEED);
}

/** Put a docked drone into the world at (x, y). */
export function undock(unit: Unit, x: number, y: number, bodyRefs: Map<string, BodyRef>) {
  unit.docked = false;
  unit.returning = false;
  unit.returnSeconds = 0;
  unit.idleSeconds = 0;
  unit.x = x;
  unit.y = y;
  const ref = bodyRefs.get(unit.id);
  if (!ref) return;
  setBodyEnabled(ref.body, true);
  setSolid(ref.body, true);
  setBodyPosition(ref.body, x, y);
  setBodyVelocity(ref.body, 0, 0);
}

/** Take a drone inside. Its position is left as it was: nothing reads it
 *  while docked, and not touching it keeps docked drones off the wire. */
export function dockUnit(unit: Unit, bodyRefs: Map<string, BodyRef>) {
  unit.docked = true;
  unit.returning = false;
  unit.returnSeconds = 0;
  unit.targetId = "";
  const ref = bodyRefs.get(unit.id);
  if (!ref) return;
  setBodyVelocity(ref.body, 0, 0);
  setBodyEnabled(ref.body, false);
}

function nearestDock(unit: Unit, docks: DockPoint[]): DockPoint {
  let best = docks[0]!;
  let bestD2 = Infinity;
  for (const d of docks) {
    const d2 = (d.x - unit.x) ** 2 + (d.y - unit.y) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = d;
    }
  }
  return best;
}

/** A drone this long on its way home is stuck, in a pocket of someone's hull or
 *  between rocks. It then flies straight home through whatever is there. */
export function isLateHome(unit: Unit): boolean {
  return unit.returning && unit.returnSeconds > DOCK_PATIENCE_SECONDS;
}

function dockReach(unit: Unit): number {
  const late = Math.max(0, unit.returnSeconds - DOCK_PATIENCE_SECONDS);
  return Math.min(DOCK_REACH_MAX, DOCK_DISTANCE + late * DOCK_REACH_GROWTH);
}

/** Where a returning drone steers: its nearest dock, moving with the ship. */
export function homeTarget(
  unit: Unit,
  ship: Player,
  hull: Hull,
): { x: number; y: number; vx: number; vy: number } {
  const dock = nearestDock(unit, dockPoints(ship, hull));
  return { x: dock.x, y: dock.y, vx: ship.movedVx, vy: ship.movedVy };
}
