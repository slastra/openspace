import {
  type ArenaState,
  type Combatant,
  type Module,
  type Player,
  CORE_BLAST_EDGE,
  CORE_BLAST_MOST,
  CORE_BLAST_FULL_WORTH,
  CORE_BLAST_FUSE_MS,
  CORE_BLAST_REACH_MAX,
  CORE_BLAST_REACH_MIN,
  CORE_BLAST_SHARE,
  CORE_BLAST_TILT_MAX,
  CORE_DROP_WORTH,
  SUB_CORE_BLAST_POWER,
  SUB_CORE_BLAST_RADIUS,
  UNIT_KIND_META,
  hullRadius,
  CORE_BLAST_PAST_HULL,
  isDerelict,
  isInert,
  isSpared,
  isUnit,
  moduleWorth,
  teamOf,
  lengthOf,
} from "@openspace/shared";
import type { BodyRef } from "./physics.js";
import { hullOf, type SimContext } from "./context.js";
import { damage } from "./damage.js";
import { ROCK_BLAST_SHARE } from "./rocks.js";
import { throwBack } from "./steering.js";

/** A core that is about to go up. */
export interface CoreBlast {
  ownerId: string;
  x: number;
  y: number;
  radius: number;
  /** Share of full HP lost right beside it, by a ship of the same worth. */
  share: number;
  /** What the ship it belongs to was worth. */
  worth: number;
  /** Server time. */
  at: number;
}

/** What a ship has put into the fight, in minerals. */
export function shipWorth(state: ArenaState, shipId: string): number {
  let worth = 0;
  for (const m of state.modules.values()) {
    if (m.ownerId === shipId) worth += moduleWorth(m);
  }
  for (const u of state.units.values()) {
    if (u.ownerId === shipId && !u.wreckageId) worth += UNIT_KIND_META[u.kind]?.cost ?? 0;
  }
  return worth;
}

/** A ship just died: its core goes up in a moment, where it was. `worth` is
 *  what the ship had been. */
export function lightFuse(state: ArenaState, ctx: SimContext, ship: Player, worth: number) {
  const size = Math.sqrt(Math.min(1, worth / CORE_BLAST_FULL_WORTH));
  arm(ctx, ship.color, CORE_BLAST_FUSE_MS, {
    ownerId: ship.id,
    x: ship.x,
    y: ship.y,
    // Always some way past its own hull, however big that was.
    radius: Math.round(Math.max(CORE_BLAST_REACH_MIN + (CORE_BLAST_REACH_MAX - CORE_BLAST_REACH_MIN) * size, hullRadius(hullOf(ctx, ship.id).modules) + CORE_BLAST_PAST_HULL)),
    // A bare core hardly pops, or dying over and over would be a weapon.
    share: CORE_BLAST_SHARE * Math.min(1, 0.1 + (worth / CORE_DROP_WORTH) ** 2),
    worth,
    at: state.serverTime + CORE_BLAST_FUSE_MS,
  });
}

/** A placed core was shot: it takes the enemies around it along, at once. */
export function burstPlacedCore(state: ArenaState, ctx: SimContext, core: Module) {
  arm(ctx, state.players.get(core.ownerId)?.color ?? core.color, 0, {
    ownerId: core.ownerId,
    x: core.x,
    y: core.y,
    radius: SUB_CORE_BLAST_RADIUS[Math.max(1, Math.min(core.level, 3)) - 1]!,
    share: CORE_BLAST_SHARE * SUB_CORE_BLAST_POWER,
    worth: shipWorth(state, core.ownerId),
    at: state.serverTime,
  });
}

function arm(ctx: SimContext, color: string, fuseMs: number, blast: CoreBlast) {
  ctx.coreBlasts.push(blast);
  const { ownerId, x, y, radius } = blast;
  ctx.pendingEvents.push({ event: { kind: "core-blast", ownerId, x, y, radius, color, fuseMs } });
}

/** Set off the cores whose time has come. What one of them kills can be the
 *  next to go, a tick later or after its own fuse. */
export function runCoreBlasts(state: ArenaState, ctx: SimContext, bodyRefs: Map<string, BodyRef>) {
  if (ctx.coreBlasts.length === 0) return;
  const due = ctx.coreBlasts.filter((b) => state.serverTime >= b.at);
  if (due.length === 0) return;
  ctx.coreBlasts = ctx.coreBlasts.filter((b) => state.serverTime < b.at);
  for (const blast of due) {
    ctx.grids.rocks.blast(blast.x, blast.y, blast.radius * ROCK_BLAST_SHARE);
    const worths = new Map<string, number>();
    const caught: { c: Combatant; amount: number; d: number }[] = [];
    ctx.grids.combatants.forEachOtherTeamInRadius(blast.ownerId, blast.x, blast.y, blast.radius, (c) => {
      const team = teamOf(c);
      if (c.hp <= 0 || isInert(c) || isDerelict(team) || isSpared(state, blast.ownerId, team)) return;
      const d = lengthOf(c.x - blast.x, c.y - blast.y);
      if (d > blast.radius) return;
      let worth = worths.get(team);
      if (worth === undefined) worths.set(team, (worth = shipWorth(state, team)));
      const fade = 1 - (1 - CORE_BLAST_EDGE) * (d / blast.radius);
      caught.push({ c, d, amount: c.maxHp * Math.min(CORE_BLAST_MOST, blast.share * tilt(worth, blast.worth) * fade) });
    });
    for (const { c, amount, d } of caught) {
      // Nobody aimed it, so no pirate holds it against the dead.
      damage(c, amount, blast.ownerId, ctx, state, false);
      if (isUnit(c)) throwBack(state, c, blast, d / blast.radius, bodyRefs);
    }
  }
}

/** What makes it an equalizer: a giant loses twice the share that a ship like
 *  the dead one does, and a beginner half. */
function tilt(worth: number, dead: number): number {
  const ratio = Math.sqrt((worth + CORE_DROP_WORTH) / (dead + CORE_DROP_WORTH));
  return Math.max(1 / CORE_BLAST_TILT_MAX, Math.min(CORE_BLAST_TILT_MAX, ratio));
}
