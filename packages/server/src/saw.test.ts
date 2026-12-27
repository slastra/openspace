import { describe, expect, it } from "vitest";
import { MODULE_KIND_META, TICK_RATE_HZ, openShare } from "@openspace/shared";
import { turnGun } from "./simulation.js";
import { createTestWorld } from "./testWorld.js";

const SAW = MODULE_KIND_META.saw!;
const DPS = SAW.abilityDamage! / SAW.abilityCooldownSeconds!;

/** "a" with a saw on its bow at (3000, 3000), and "b" `gap` units off its blade's side. */
async function scene(gap: number, facing = 0) {
  const w = await createTestWorld();
  w.addPlayer("a", 3000, 3000);
  const saw = w.addModule("a", "saw", 1, 0);
  saw.facing = facing;
  const other = w.addPlayer("b", 3000 + 32 + gap, 3000);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * TICK_RATE_HZ; i++) w.tick();
  };
  return { w, saw, other, run };
}

describe("saw", () => {
  it("cuts the enemy part against its blade, and only that", async () => {
    const { w, other, run } = await scene(40);
    const beside = w.addModule("b", "armor", 0, 3);
    run(1);
    expect(other.maxHp - other.hp).toBeGreaterThan(DPS * 0.8);
    expect(other.maxHp - other.hp).toBeLessThan(DPS * 1.2);
    expect(beside.hp).toBe(beside.maxHp);
  });

  it("cuts through a shielder's bubble, which stops fire only", async () => {
    const { w, other, run } = await scene(40);
    w.holdEscorts("b");
    const shielder = w.addUnit("b", "shielder", other.x + 70, 3000);
    run(1);
    // Whole but for a bump or two as the drone settles in beside its ship.
    expect(shielder.shield).toBeGreaterThan(shielder.maxShield - 10);
    expect(other.maxHp - other.hp).toBeGreaterThan(DPS * 0.8);
  });

  it("reaches no farther than its blade", async () => {
    const { other, saw, run } = await scene(80);
    run(1);
    expect(other.hp).toBe(other.maxHp);
    expect(saw.fireCount).toBe(0);
  });

  it("only cuts to the side it faces, and can be turned", async () => {
    const { w, other, saw, run } = await scene(40, 2);
    run(1);
    expect(other.hp).toBe(other.maxHp);
    expect(turnGun(w.state, w.ctx, "a", saw.id, 0)).toBe(true);
    run(1);
    expect(other.hp).toBeLessThan(other.maxHp);
  });

  it("shreds every drone that flies into it", async () => {
    const { w, run } = await scene(400);
    const drones = [0, 1, 2].map((i) => w.addUnit("b", "gunner", 3000 + 32 + 24 + i * 4, 2996 + i * 4));
    w.tick();
    expect(drones.every((d) => d.hp <= d.maxHp - SAW.abilityDamage!)).toBe(true);
    run(0.1);
  });

  it("does nothing with its own ship in the blade's way", async () => {
    const { w, other, run } = await scene(40);
    w.addModule("a", "hull", 2, 0);
    run(1);
    expect(other.hp).toBe(other.maxHp);
  });

  it("leaves allies alone", async () => {
    const { w, other, run } = await scene(40);
    w.state.players.get("a")!.alliance = other.alliance = "x";
    run(1);
    expect(other.hp).toBe(other.maxHp);
  });
});

describe("a saw's room", () => {
  it("is the cell in front of it, and no more than that", () => {
    const saw = { kind: "saw", gx: 1, gy: 0, facing: 0 };
    const hull = (gx: number, gy: number) => ({ kind: "hull", gx, gy });
    expect(openShare(saw, [saw])).toBeCloseTo(1);
    expect(openShare(saw, [saw, hull(1, 1), hull(2, 1), hull(2, -1), hull(3, 0)])).toBeCloseTo(1);
    expect(openShare(saw, [saw, hull(2, 0)])).toBe(0);
    // Facing astern, the core is in its way.
    expect(openShare({ ...saw, facing: 2 }, [saw])).toBe(0);
  });
});
