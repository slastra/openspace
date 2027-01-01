import { describe, expect, it } from "vitest";
import { CORE_DROP_WORTH, TICK_RATE_HZ, UNIT_KIND_META, droneMaxHp, fleetLevel, fleetPrice, salvageFleet, withFleetLevel } from "@openspace/shared";
import { upgradeFleet } from "./fleet.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const seconds = (w: TestWorld, s: number) => {
  for (let i = 0; i < s * TICK_RATE_HZ; i++) w.tick();
};
const GUNNER = UNIT_KIND_META.gunner!;

describe("the levels of a kind of drone", () => {
  it("are kept two bits to a kind, and only by the kinds that have them", () => {
    let fleet = withFleetLevel(0, "laser", 3);
    fleet = withFleetLevel(fleet, "shielder", 2);
    expect(["gunner", "laser", "repair", "shielder", "miner", "rammer"].map((k) => fleetLevel(fleet, k))).toEqual([1, 3, 1, 2, 1, 1]);
    expect(fleet).toBeLessThan(256);
    expect(fleetPrice(0, "laser")).toEqual({ gold: 150, ore: "ruby", amount: 120 });
    expect(fleetPrice(fleet, "shielder")).toEqual({ gold: 400, ore: "cobalt", amount: 360 });
    expect([fleetPrice(fleet, "laser"), fleetPrice(0, "miner"), fleetPrice(0, "rammer")]).toEqual([null, null, null]);
  });

  it("cost gold and the kind's ore, more the second time, and stop at the top", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    me.credits = 600;
    me.iron = 119;
    me.ruby = 900;
    expect(upgradeFleet(w.state, "a", "gunner")).toBeNull();
    me.iron = 500;
    expect(upgradeFleet(w.state, "a", "gunner")).toBe(2);
    expect([me.credits, me.iron]).toEqual([450, 380]);
    expect(upgradeFleet(w.state, "a", "gunner")).toBe(3);
    expect([me.credits, me.iron, me.ruby]).toEqual([50, 20, 900]);
    me.credits = me.iron = 5000;
    expect(upgradeFleet(w.state, "a", "gunner")).toBeNull();
    expect(upgradeFleet(w.state, "a", "miner")).toBeNull();
    expect(upgradeFleet(w.state, "a", "rammer")).toBeNull();
    expect(upgradeFleet(w.state, "nobody", "gunner")).toBeNull();
    expect([me.credits, me.iron]).toEqual([5000, 5000]);
  });

  it("make the drones a pilot has tougher at once, and those they get after", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 9000, 9000).credits = 0;
    me.credits = me.iron = 1000;
    const mine = w.addUnit("a", "gunner", 3000, 3000);
    const other = w.addUnit("a", "laser", 3000, 3000);
    const theirs = w.addUnit("b", "gunner", 9000, 9000);
    mine.hp = 10;
    upgradeFleet(w.state, "a", "gunner");
    const tougher = droneMaxHp("gunner", 2);
    expect(tougher).toBe(Math.round(GUNNER.maxHp * 1.5));
    expect([mine.level, mine.maxHp, mine.hp]).toEqual([2, tougher, 10 + tougher - GUNNER.maxHp]);
    expect([other.level, other.maxHp, theirs.level, theirs.maxHp]).toEqual([1, UNIT_KIND_META.laser!.maxHp, 1, GUNNER.maxHp]);
    upgradeFleet(w.state, "a", "gunner");
    const next = w.addUnit("a", "gunner", 3000, 3000);
    expect([next.level, next.hp, next.maxHp]).toEqual([3, GUNNER.maxHp * 2, GUNNER.maxHp * 2]);
  });

  it("make them hit harder", async () => {
    const hurt = async (level: number) => {
      const w = await createTestWorld();
      const me = w.addPlayer("a", 3000, 3000);
      const foe = w.addPlayer("b", 3300, 3000);
      me.fleet = withFleetLevel(0, "laser", level);
      foe.maxHp = foe.hp = 1e6;
      w.addUnit("a", "laser", 3150, 3000);
      seconds(w, 12);
      return 1e6 - foe.hp;
    };
    const [one, three] = [await hurt(1), await hurt(3)];
    expect(one).toBeGreaterThan(0);
    expect(three / one).toBeCloseTo(2.25, 1);
  });

  it("give a shielder a bigger bubble", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    me.credits = me.cobalt = 1000;
    const shielder = w.addUnit("a", "shielder", 3040, 3000);
    const holds = UNIT_KIND_META.shielder!.maxShield;
    upgradeFleet(w.state, "a", "shielder");
    expect([shielder.maxShield, shielder.shield]).toEqual([holds * 1.5, holds * 1.5]);
    upgradeFleet(w.state, "a", "shielder");
    expect(shielder.maxShield).toBe(holds * 2.25);
  });

  it("go down with the ship, which leaves half their ore in the wreck", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("b", 6000, 6000);
    const me = w.addPlayer("a", 9000, 6000);
    ship.invested = CORE_DROP_WORTH;
    ship.fleet = withFleetLevel(withFleetLevel(0, "gunner", 3), "shielder", 2);
    const drone = w.addUnit("b", "gunner", 6000, 6000);
    expect(drone.maxHp).toBe(GUNNER.maxHp * 2);
    w.ctx.lastAttackerByVictim.set("b", "a");
    ship.hp = 0;
    w.tick();
    const wreck = [...w.state.wreckages.values()][0]!;
    expect([ship.fleet, wreck.iron, wreck.cobalt, wreck.jade, wreck.ruby]).toEqual([0, 240, 60, 0, 0]);
    const store = { jade: 0, cobalt: 0, ruby: 0, iron: 0 };
    salvageFleet(0, store);
    expect(store).toEqual({ jade: 0, cobalt: 0, ruby: 0, iron: 0 });
    // Whoever takes its drones gets them at the level of their own.
    w.bodyRefs.get("a")!.body.setTranslation({ x: 6000, y: 6000 }, true);
    me.x = 6000;
    w.tick();
    expect([drone.ownerId, drone.level, drone.maxHp, me.iron]).toEqual(["a", 1, GUNNER.maxHp, 240]);
    expect(drone.hp).toBeLessThanOrEqual(GUNNER.maxHp);
  });
});
