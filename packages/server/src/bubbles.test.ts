import { describe, expect, it } from "vitest";
import { BUBBLE_DOWN_SECONDS, Projectile, TICK_RATE_HZ, UNIT_KIND_META } from "@openspace/shared";
import { runBubbles } from "./bubbles.js";
import { damage } from "./damage.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const BUBBLE_DOWN_TICKS = BUBBLE_DOWN_SECONDS * TICK_RATE_HZ;

const SHIELDER = UNIT_KIND_META.shielder!;
const HOLDS = SHIELDER.maxShield;
const REACH = SHIELDER.shieldRange!;

/** "a" at (3000, 3000) with `count` shielders out beside it, and an enemy far off. */
async function scene(count = 1) {
  const w = await createTestWorld();
  const me = w.addPlayer("a", 3000, 3000);
  w.addPlayer("b", 6000, 6000);
  w.holdEscorts("a");
  const shielders = Array.from({ length: count }, () => w.addUnit("a", "shielder", 3040, 3000));
  w.tick();
  const hit = (victim: Parameters<typeof damage>[0], amount: number) => damage(victim, amount, "b", w.ctx, w.state);
  return { w, me, shielders, hit };
}
/** A shot of `team`'s, under way. */
function fire(w: TestWorld, team: string, x: number, y: number, vx: number, vy: number, damage: number): Projectile {
  const p = new Projectile();
  Object.assign(p, { id: `shot${w.state.projectiles.size}`, ownerId: team, team, x, y, vx, vy, damage, expiresAt: Infinity });
  w.state.projectiles.set(p.id, p);
  return p;
}
const run = (w: TestWorld, ticks: number) => {
  for (let i = 0; i < ticks; i++) w.tick();
};

describe("a shielder's bubble", () => {
  it("takes the hits on what is inside it, and only on that", async () => {
    const { w, me, shielders, hit } = await scene();
    const inside = w.addModule("a", "hull", 1, 0);
    const outside = w.addUnit("a", "gunner", shielders[0]!.x + REACH + 60, 3000);
    hit(me, 30);
    hit(inside, 20);
    hit(outside, 10);
    expect(me.hp).toBe(me.maxHp);
    expect(inside.hp).toBe(inside.maxHp);
    expect(outside.hp).toBe(outside.maxHp - 10);
    expect(shielders[0]!.shield).toBeCloseTo(HOLDS - 50);
  });

  it("does nothing for the other side", async () => {
    const { w, shielders, hit } = await scene();
    const foe = w.addUnit("b", "gunner", 3040, 3020);
    damage(foe, 10, "a", w.ctx, w.state);
    expect(foe.hp).toBe(foe.maxHp - 10);
    expect(shielders[0]!.shield).toBe(HOLDS);
    hit(shielders[0]!, 10); // its own bubble covers the drone too
    expect(shielders[0]!.hp).toBe(shielders[0]!.maxHp);
  });

  it("bursts when drained, lets the rest of the hit through, and comes back whole", async () => {
    const { w, me, shielders, hit } = await scene();
    hit(me, HOLDS + 25);
    expect(shielders[0]!.shield).toBe(0);
    expect(me.hp).toBe(me.maxHp - 25);
    hit(me, 10);
    expect(me.hp).toBe(me.maxHp - 35);
    run(w, BUBBLE_DOWN_TICKS - 2);
    expect(shielders[0]!.shield).toBe(0);
    run(w, 3);
    expect(shielders[0]!.shield).toBe(HOLDS);
  });

  it("fills up again once it has been left alone for a while", async () => {
    const { w, me, shielders, hit } = await scene();
    hit(me, 60);
    run(w, 2 * TICK_RATE_HZ);
    expect(shielders[0]!.shield).toBeCloseTo(HOLDS - 60);
    run(w, 5 * TICK_RATE_HZ);
    expect(shielders[0]!.shield).toBe(HOLDS);
  });

  it("shares a hit with the others over the same spot, so that they burst together", async () => {
    const { me, shielders, hit } = await scene(3);
    shielders[0]!.shield = HOLDS / 2;
    hit(me, HOLDS);
    expect(shielders.map((s) => Math.round(s.shield))).toEqual([HOLDS / 2, HOLDS, HOLDS].map((s) => Math.round(s * 0.6)));
    hit(me, HOLDS * 1.5 + 5);
    expect(shielders.map((s) => s.shield)).toEqual([0, 0, 0]);
    expect(me.hp).toBe(me.maxHp - 5);
  });

  it("is not there while the drone is aboard, and covers an ally", async () => {
    const { w, me, shielders, hit } = await scene();
    const ally = w.addPlayer("c", 3060, 3040);
    ally.alliance = me.alliance = "x";
    hit(ally, 20);
    expect(ally.hp).toBe(ally.maxHp);
    shielders[0]!.docked = true;
    runBubbles(w.state, w.ctx);
    hit(me, 20);
    expect(me.hp).toBe(me.maxHp - 20);
  });
});

describe("a shot", () => {
  it("is stopped at the dome, before it gets to what is inside", async () => {
    const { w, me, shielders } = await scene();
    const shot = fire(w, "b", shielders[0]!.x + REACH + 40, 3000, -900, 0, 15);
    run(w, 3);
    expect(w.state.projectiles.has(shot.id)).toBe(false);
    expect(shielders[0]!.shield).toBeCloseTo(HOLDS - 15);
    expect(me.hp).toBe(me.maxHp);
    // It was still outside when it went: at the dome, not at the ship.
    expect(Math.hypot(shot.x - shielders[0]!.x, shot.y - shielders[0]!.y)).toBeGreaterThan(REACH - 40);
  });

  it("goes on with what the bubble couldn't take, and its own side's fly through", async () => {
    const { w, me, shielders } = await scene();
    shielders[0]!.shield = 5;
    w.ctx.bubbleHitAt.set(shielders[0]!.id, w.ctx.tickIndex); // just hit, so it isn't filling
    const shot = fire(w, "b", shielders[0]!.x + REACH + 40, 3000, -900, 0, 15);
    run(w, 2);
    expect(shielders[0]!.shield).toBe(0);
    expect(w.state.projectiles.get(shot.id)?.damage).toBe(10);
    w.state.projectiles.delete(shot.id);
    shielders[0]!.shield = HOLDS;
    w.ctx.bubbleHitAt.clear();
    const own = fire(w, "a", 3000, 3200, 0, -30, 15);
    run(w, 3);
    expect(w.state.projectiles.has(own.id)).toBe(true);
    expect(shielders[0]!.shield).toBe(HOLDS);
    expect(me.hp).toBeLessThanOrEqual(me.maxHp);
  });
});

describe("a hull", () => {
  it("is not stopped: a ship that crashes into what is under a bubble hits it", async () => {
    const { w, me, shielders } = await scene();
    damage(me, 30, "b", w.ctx, w.state, true, true);
    expect(shielders[0]!.shield).toBe(HOLDS);
    expect(me.hp).toBe(me.maxHp - 30);
  });
});
