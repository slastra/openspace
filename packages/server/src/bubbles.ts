import { type ArenaState, type Combatant, type Unit, TICK_DT, TICK_RATE_HZ, UNIT_KIND_META, alliesOf, isInert, teamOf } from "@openspace/shared";
import type { SimContext } from "./simulation.js";

/**
 * Shielder drones each carry a bubble: a dome `shieldRange` around them that
 * takes the hits meant for anything of their side inside it. Its strength is
 * the drone's own `shield`, so every client sees it without another field.
 *
 * Bubbles over the same target share a hit by what each has left, so they
 * drain together and burst together. A burst one is gone for a while and
 * comes back whole; one left alone fills up again.
 */

/** Ticks without a hit before a bubble fills again. */
const REST_TICKS = 3 * TICK_RATE_HZ;
/** Ticks a burst bubble stays down. */
export const BUBBLE_DOWN_TICKS = 7 * TICK_RATE_HZ;

/** Refill the bubbles, and note which are up for this tick's hits. */
export function runBubbles(state: ArenaState, ctx: SimContext) {
  ctx.bubbles.clear();
  for (const u of state.units.values()) {
    const meta = UNIT_KIND_META[u.kind];
    if (!meta?.shieldRange || u.hp <= 0) continue;
    const quiet = ctx.tickIndex - (ctx.bubbleHitAt.get(u.id) ?? -Infinity);
    if (u.shield <= 0) {
      if (quiet >= BUBBLE_DOWN_TICKS) u.shield = u.maxShield;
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
  if (over.length === 0) return amount;
  let held = 0;
  for (const b of over) held += b.shield;
  const share = Math.min(1, amount / held);
  for (const b of over) {
    b.shield = share >= 1 ? 0 : b.shield * (1 - share);
    ctx.bubbleHitAt.set(b.id, ctx.tickIndex);
  }
  return Math.max(0, amount - held);
}

function gather(bubbles: Unit[] | undefined, victim: Combatant) {
  if (!bubbles) return;
  for (const b of bubbles) {
    if (b.hp <= 0 || b.shield <= 0) continue;
    const reach = UNIT_KIND_META[b.kind]!.shieldRange!;
    if ((victim.x - b.x) ** 2 + (victim.y - b.y) ** 2 <= reach * reach) over.push(b);
  }
}
