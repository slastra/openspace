import { describe, expect, it } from "vitest";
import { MODULE_KIND_META, TICK_RATE_HZ, engineThrust, moduleWorth, upgradeCost } from "@openspace/shared";
import { setModuleLevel, upgradeCore, upgradeModule } from "./building.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const seconds = (w: TestWorld, s: number) => {
  for (let i = 0; i < s * TICK_RATE_HZ; i++) w.tick();
};

describe("upgrading modules", () => {
  it("costs more each time, and stops at the top", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    const gun = w.addModule("a", "turret", 1, 0);
    me.credits = 200;
    me.ruby = 80;
    expect(upgradeModule(w.state, "a", gun.id)).toBe(true);
    expect([me.credits, me.ruby]).toEqual([160, 60]);
    // One at a time, and it is still a level 1 until the work is done.
    expect(upgradeModule(w.state, "a", gun.id)).toBe(false);
    expect(gun.maxHp).toBe(120);
    gun.hp = 100;
    seconds(w, 25);
    expect([gun.level, gun.hp, gun.maxHp]).toEqual([2, 160, 180]);
    expect(upgradeModule(w.state, "a", gun.id)).toBe(true);
    expect([me.credits, me.ruby]).toEqual([60, 0]);
    seconds(w, 37);
    expect([gun.level, gun.maxHp]).toEqual([3, 240]);
    expect(upgradeCost(gun)).toBeNull();
    expect(moduleWorth(gun)).toBe(160);
  });

  it("is for your own finished modules, of the kinds that take it, if you can pay", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 5000, 3000).credits = 500;
    const gun = w.addModule("a", "turret", 1, 0);
    const armor = w.addModule("a", "hull", 2, 0);
    me.credits = 39;
    expect(upgradeModule(w.state, "a", gun.id)).toBe(false);
    me.credits = 500;
    // A turret takes ruby as well, and no other ore will do.
    me.ruby = 19;
    me.iron = 500;
    expect(upgradeModule(w.state, "a", gun.id)).toBe(false);
    me.ruby = 100;
    expect(upgradeModule(w.state, "b", gun.id)).toBe(false);
    expect(upgradeModule(w.state, "a", armor.id)).toBe(false);
    gun.completesAt = w.state.serverTime + 1000;
    expect(upgradeModule(w.state, "a", gun.id)).toBe(false);
    expect([me.credits, me.ruby, me.iron]).toEqual([500, 100, 500]);
  });

  it("makes armor tougher, at the same weight", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    const plate = w.addModule("a", "armor", 1, 0);
    me.credits = 12 + 30;
    const hp = [plate.maxHp];
    for (const wait of [9, 13]) {
      expect(upgradeModule(w.state, "a", plate.id)).toBe(true);
      seconds(w, wait);
      hp.push(plate.maxHp);
    }
    expect(hp).toEqual([280, 420, 630]);
    expect([plate.hp, me.credits]).toEqual([630, 0]);
  });

  it("isn't something a broken core can do", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    const gun = w.addModule("a", "turret", 1, 0);
    setModuleLevel(gun, 2);
    me.hasCore = true;
    expect(upgradeCore(w.state, "a", gun.id)).toBe(false);
    expect(me.hasCore).toBe(true);
    // Nor does losing one leave a core behind.
    gun.hp = 0;
    seconds(w, 1);
    expect(w.state.wreckages.size).toBe(0);
  });

  it("makes guns hit harder and engines push more", async () => {
    const dealt = async (level: number) => {
      const w = await createTestWorld();
      w.addPlayer("a", 3000, 3000);
      const foe = w.addPlayer("b", 3200, 3000);
      foe.hp = foe.maxHp = 10_000;
      setModuleLevel(w.addModule("a", "turret", 1, 0), level);
      seconds(w, 5);
      return foe.maxHp - foe.hp;
    };
    expect((await dealt(3)) / (await dealt(1))).toBeCloseTo(2.25);
    expect(engineThrust({ kind: "engine", level: 2 })).toBe(1.5);
  });
});

describe("paying for repairs", () => {
  async function hurt(level: number, credits: number) {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    w.addModule("a", "medbay", 0, 1);
    const gun = w.addModule("a", "turret", 1, 0);
    setModuleLevel(gun, level);
    gun.hp = gun.maxHp / 2;
    me.credits = credits;
    return { w, me, gun };
  }
  it("takes half of what the damaged part is worth", async () => {
    for (const [level, price] of [[1, 5], [3, 40]] as const) {
      const { w, me, gun } = await hurt(level, 100);
      seconds(w, 20);
      expect(gun.hp).toBe(gun.maxHp);
      expect(Math.abs(100 - me.credits - price)).toBeLessThanOrEqual(1);
    }
  });
  it("stops with nothing left to pay with, but for the core and drones", async () => {
    const { w, me, gun } = await hurt(1, 2);
    me.hp = 20;
    seconds(w, 20);
    expect(me.credits).toBe(0);
    expect(gun.hp).toBeGreaterThan(gun.maxHp / 2);
    expect(gun.hp).toBeLessThan(gun.maxHp * 0.8);
    expect(me.hp).toBe(me.maxHp);
  });
  it("heals more with a better medbay", async () => {
    const gain = async (level: number) => {
      const { w, me, gun } = await hurt(1, 100);
      for (const m of w.state.modules.values()) if (m.kind === "medbay") setModuleLevel(m, level);
      me.hp = 20;
      gun.hp = 10;
      seconds(w, 2);
      return gun.hp - 10;
    };
    expect((await gain(2)) / (await gain(1))).toBeCloseTo(1.5);
    expect(MODULE_KIND_META.medbay!.upgradable).toBe(true);
  });
});

describe("a shield generator", () => {
  it("covers what is around it, and refills once the shooting stops", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    const gen = w.addModule("a", "shield", 1, 0);
    const near = w.addModule("a", "armor", 2, 1);
    const far = w.addModule("a", "armor", 3, 0);
    seconds(w, 5);
    expect([me.shield, gen.shield, near.shield, far.shield]).toEqual([60, 60, 60, 0]);
    near.shield = 0;
    w.ctx.underFireUntil.set("a", w.ctx.tickIndex + 60);
    seconds(w, 1.5);
    expect(near.shield).toBe(0);
    seconds(w, 5);
    expect(near.shield).toBe(60);
    setModuleLevel(gen, 3);
    seconds(w, 5);
    expect(near.shield).toBe(135);
  });
});
