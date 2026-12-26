import { describe, expect, it } from "vitest";
import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";
import { setModuleLevel } from "./simulation.js";
import { createTestWorld, type TestWorld } from "./testWorld.js";

const seconds = (w: TestWorld, s: number) => {
  for (let i = 0; i < s * 30; i++) w.tick();
};

describe("repairs", () => {
  it("go to the core first when there are no minerals for the rest", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    const plates = [w.addModule("a", "armor", 1, 0), w.addModule("a", "armor", 0, 1)];
    for (const m of plates) m.hp = 10;
    me.hp = 20;
    me.credits = 0;
    w.addUnit("a", "repair", 3060, 3000);
    seconds(w, 12);
    expect(me.hp).toBe(me.maxHp);
    expect(plates.map((m) => m.hp)).toEqual([10, 10]);
  });

  it("leave the price of an engine to a ship without one", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    const price = MODULE_KIND_META.engine!.cost;
    w.addModule("a", "medbay", 0, 1);
    const turret = w.addModule("a", "turret", 1, 0);
    turret.hp = 5;
    me.credits = price;
    seconds(w, 5);
    expect([me.credits, turret.hp]).toEqual([price, 5]);
    w.addModule("a", "engine", -1, 0);
    seconds(w, 5);
    expect(me.credits).toBeLessThan(price);
    expect(turret.hp).toBeGreaterThan(5);
  });
});

describe("shields", () => {
  it("from a generator are gone after a respawn, and drones can't fill them", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    setModuleLevel(w.addModule("a", "shield", 0, 1), 3);
    seconds(w, 20);
    const grant = UNIT_KIND_META.shielder!.shieldGrant!;
    expect(me.shield).toBeGreaterThan(grant);
    me.shield = 0;
    w.ctx.underFireUntil.set("a", Infinity);
    w.addUnit("a", "shielder", 3080, 3000);
    w.holdEscorts("a");
    seconds(w, 20);
    expect(me.shield).toBe(grant);
    me.hp = 0;
    w.tick();
    w.ctx.pendingRespawnSet.add("a");
    w.tick();
    expect(me.hp).toBeGreaterThan(0);
    expect([me.shield, me.maxShield]).toEqual([0, 0]);
  });
});
