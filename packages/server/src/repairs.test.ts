import { describe, expect, it } from "vitest";
import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";
import { dockUnit } from "./carrier.js";
import { setModuleLevel, upgradeModule } from "./simulation.js";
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

describe("building", () => {
  /** Seconds to build and then upgrade a turret with `n` repair drones aboard. */
  async function timed(n: number, underFire = false) {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    me.supplyCap = 20;
    me.credits = 100;
    if (underFire) w.ctx.underFireUntil.set("a", Infinity);
    for (let i = 0; i < n; i++) dockUnit(w.addUnit("a", "repair", 3000, 3000), w.bodyRefs);
    const gun = w.addModule("a", "turret", 1, 0);
    const until = (done: () => boolean) => {
      let ticks = 0;
      while (!done() && ticks++ < 3000) w.tick();
      return ticks / 30;
    };
    gun.hp = gun.maxHp * 0.1;
    gun.completesAt = w.state.serverTime + 12_000;
    const build = until(() => gun.completesAt === 0);
    expect(gun.hp).toBeCloseTo(gun.maxHp, 3);
    expect(upgradeModule(w.state, "a", gun.id)).toBe(true);
    const upgrade = until(() => gun.level === 2);
    expect(gun.hp).toBeCloseTo(gun.maxHp, 3);
    seconds(w, 4);
    for (const u of w.state.units.values()) expect(u.docked).toBe(true);
    return { build, upgrade };
  }

  it("goes faster with every repair drone, upgrades too", async () => {
    const [none, two, four] = [await timed(0), await timed(2), await timed(4)];
    expect(none.build).toBeCloseTo(12, 0);
    expect(none.upgrade).toBeCloseTo(24, 0);
    // They take a moment to get out there.
    expect(two.build).toBeGreaterThan(5.9);
    expect(two.build).toBeLessThan(7.5);
    expect(two.upgrade).toBeLessThan(13.5);
    expect(four.build).toBeLessThan(5.8);
    expect(four.upgrade).toBeLessThan(10);
  });

  it("gets less help under fire", async () => {
    expect((await timed(4, true)).build).toBeGreaterThan(7);
  });

  it("waits while something is hurt", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    const site = w.addModule("a", "turret", 1, 0);
    site.completesAt = w.state.serverTime + 60_000;
    const drone = w.addUnit("a", "repair", 3080, 3000);
    seconds(w, 1);
    expect(drone.targetId).toBe(site.id);
    me.hp = 100;
    seconds(w, 0.5);
    expect(drone.targetId).toBe("a");
    seconds(w, 5);
    expect(me.hp).toBe(me.maxHp);
    expect(drone.targetId).toBe(site.id);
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
