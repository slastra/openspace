import { type ArenaState, type Combatant, isInert, isPlayer, teamOf } from "@openspace/shared";
import { mayAttack } from "./grudges.js";
import type { SimContext } from "./context.js";
import { ROCK_BLAST_SHARE } from "./rocks.js";
import { damage } from "./damage.js";

/**
 * What a named boss does that nobody else can: a blow that is shown before it
 * lands (`strike` event), so there is time to get out of its way. A blast goes
 * off where it was announced; a beam fires along the heading it was announced
 * with, from wherever the boss is by then. Sink the boss first and nothing
 * comes.
 */
export interface Strike {
  ownerId: string;
  shape: "blast" | "beam";
  x: number;
  y: number;
  /** Of the blast, or half the beam's width. */
  radius: number;
  /** Beams only. */
  angle: number;
  length: number;
  damage: number;
  /** Server time. */
  at: number;
}

/** It takes no more than this share of a ship's own core. */
export const STRIKE_CORE_MOST = 0.3;

export function armStrike(state: ArenaState, ctx: SimContext, strike: Strike) {
  ctx.strikes.push(strike);
  const { ownerId, shape, x, y, radius, angle, length, at } = strike;
  ctx.queuedEvents.push({ kind: "strike", ownerId, shape, x: Math.round(x), y: Math.round(y), radius, angle, length, fuseMs: Math.round(at - state.serverTime) });
}

/** Land those whose time has come. */
export function runStrikes(state: ArenaState, ctx: SimContext) {
  if (ctx.strikes.length === 0) return;
  const now = state.serverTime;
  const due = ctx.strikes.filter((s) => now >= s.at);
  if (due.length === 0) return;
  ctx.strikes = ctx.strikes.filter((s) => now < s.at);
  for (const s of due) {
    const owner = state.players.get(s.ownerId);
    if (!owner || owner.hp <= 0) continue;
    const from = s.shape === "beam" ? owner : s;
    const cos = Math.cos(s.angle);
    const sin = Math.sin(s.angle);
    const caught = new Set<Combatant>();
    const consider = (c: Combatant) => {
      if (c.hp <= 0 || isInert(c) || !mayAttack(state, s.ownerId, teamOf(c))) return;
      const dx = c.x - from.x;
      const dy = c.y - from.y;
      if (s.shape === "blast") {
        if (dx * dx + dy * dy <= s.radius ** 2) caught.add(c);
        return;
      }
      const along = dx * cos + dy * sin;
      if (along >= 0 && along <= s.length && Math.abs(dx * sin - dy * cos) <= s.radius) caught.add(c);
    };
    if (s.shape === "blast") ctx.grids.combatants.forEachOtherTeamInRadius(s.ownerId, s.x, s.y, s.radius, consider);
    else {
      // Beads along the beam, close enough together to leave no gap.
      const step = 200;
      for (let d = 0; d <= s.length + step / 2; d += step) {
        ctx.grids.combatants.forEachOtherTeamInRadius(s.ownerId, from.x + cos * d, from.y + sin * d, step / 2 + s.radius, consider);
      }
    }
    if (s.shape === "blast") ctx.grids.rocks.blast(s.x, s.y, s.radius * ROCK_BLAST_SHARE);
    else for (let d = s.radius; d <= s.length; d += s.radius) ctx.grids.rocks.blast(from.x + cos * d, from.y + sin * d, s.radius);
    for (const c of caught) damage(c, isPlayer(c) ? Math.min(s.damage, c.maxHp * STRIKE_CORE_MOST) : s.damage, s.ownerId, ctx, state);
  }
}
