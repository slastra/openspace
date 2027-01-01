import { type ArenaState, type Combatant, type Unit, TICK_DT, TICK_RATE_HZ, UNIT_KIND_META, alliesOf, droneStats, isInert, teamOf } from "@openspace/shared";
import { mayAttack, provoke } from "./grudges.js";
import type { SimContext } from "./context.js";

/**
 * Shielder drones each carry a bubble: a dome `shieldRange` around them that
 * takes the hits meant for anything of their side inside it. Its strength is
 * the drone's own `shield`, so every client sees it without another field.
 *
 * Bubbles over the same target share a hit by what each has left, so they
 * drain together and burst together. A burst one is gone for a while and
 * comes back whole; one left alone fills up again.
 *
 * A beam is stopped by the bubbles over what it was aimed at (`shelter`, from
 * `damage`), a shot by the first bubble it flies into (`stopShot`).
 */

/** Ticks without a hit before a bubble fills again. */
const REST_TICKS = 3 * TICK_RATE_HZ;

/** Refill the bubbles, and note which are up for this tick's hits. */
export function runBubbles(state: ArenaState, ctx: SimContext) {
  ctx.bubbles.clear();
  for (const u of state.units.values()) {
    const meta = UNIT_KIND_META[u.kind];
    if (!meta?.shieldRange || u.hp <= 0) continue;
    const quiet = ctx.tickIndex - (ctx.bubbleHitAt.get(u.id) ?? -Infinity);
    if (u.shield <= 0) {
      if (quiet >= droneStats(u.kind, u.level).bubbleDownSeconds * TICK_RATE_HZ) u.shield = u.maxShield;
    } else if (quiet >= REST_TICKS && u.shield < u.maxShield) {
      u.shield = Math.min(u.maxShield, u.shield + (meta.shieldRegenPerSec ?? 0) * TICK_DT);
    }
    // Aboard or adrift, it projects nothing.
    if (u.shield <= 0 || isInert(u)) continue;
    const team = teamOf(u);
    const list = ctx.bubbles.get(team);
    if (list) list.push(u);
    else ctx.bubbles.set(team, [u]);
  }
}

const over: Unit[] = [];

/** What is left of a hit on `victim` once the bubbles over it took theirs. */
export function shelter(state: ArenaState, ctx: SimContext, victim: Combatant, amount: number): number {
  if (ctx.bubbles.size === 0 || amount <= 0) return amount;
  const team = teamOf(victim);
  over.length = 0;
  gather(ctx.bubbles.get(team), victim);
  // Allies' bubbles count too. Skipped when there are none to look for.
  if (ctx.bubbles.size > (ctx.bubbles.has(team) ? 1 : 0)) {
    for (const ally of alliesOf(state, team)) gather(ctx.bubbles.get(ally), victim);
  }
  return drain(ctx, amount);
}

/** What is left of a shot that is flying through the bubbles of those it may
 *  hit: they stop it at the dome, before it gets to anything inside. */
export function stopShot(state: ArenaState, ctx: SimContext, shot: { team: string; ownerId: string; x: number; y: number; damage: number }): number {
  over.length = 0;
  for (const [side, bubbles] of ctx.bubbles) {
    if (side === shot.team || !mayAttack(state, shot.team, side)) continue;
    const before = over.length;
    gather(bubbles, shot);
    if (over.length > before) provoke(state, ctx, side, shot.ownerId);
  }
  return drain(ctx, shot.damage);
}

/** Take `amount` out of the bubbles gathered in `over`, each by what it has
 *  left, and return what they could not take. */
function drain(ctx: SimContext, amount: number): number {
  if (over.length === 0) return amount;
  let held = 0;
  // Hardened bubbles: the hit costs them no more than the best of them allows.
  let cost = amount;
  for (const b of over) {
    held += b.shield;
    cost = Math.min(cost, droneStats(b.kind, b.level).hitCap);
  }
  const share = Math.min(1, cost / held);
  for (const b of over) {
    b.shield = share >= 1 ? 0 : b.shield * (1 - share);
    ctx.bubbleHitAt.set(b.id, ctx.tickIndex);
  }
  if (held >= cost) return 0;
  // What they had not the strength for gets through: all of what was left
  // over, or with a hardened bubble the same share of the whole hit.
  return cost === amount ? amount - held : amount * (1 - held / cost);
}

function gather(bubbles: Unit[] | undefined, victim: { x: number; y: number }) {
  if (!bubbles) return;
  for (const b of bubbles) {
    if (b.hp <= 0 || b.shield <= 0) continue;
    const reach = droneStats(b.kind, b.level).bubbleRange;
    if ((victim.x - b.x) ** 2 + (victim.y - b.y) ** 2 <= reach * reach) over.push(b);
  }
}
