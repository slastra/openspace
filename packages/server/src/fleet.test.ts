import { describe, expect, it } from "vitest";
import {
  CORE_ORE_AMOUNT,
  CORE_RESEARCH_SECONDS,
  type GameEvent,
  MAX_FLEET_LEVEL,
  type Module,
  TICK_RATE_HZ,
  UNDER_FIRE_HEALING,
  UNIT_KIND_META,
  coreFleetLevel,
  droneStats,
  fleetCore,
  fleetLevel,
  fleetOf,
  fleetUpgrades,
  nextUpgrade,
  upgradeTier,
  withCoreFleetLevel,
} from "@openspace/shared";
import { upgradeCore } from "./building.js";
import { damage } from "./damage.js";
import { spawnProjectile } from "./projectiles.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const seconds = (w: TestWorld, s: number) => {
  for (let i = 0; i < s * TICK_RATE_HZ; i++) w.tick();
};
const GUNNER = UNIT_KIND_META.gunner!;
const KINDS = ["gunner", "laser", "repair", "shielder", "miner", "rammer"];

/** A finished core of a type on "a", at the next free cell out to starboard. */
function core(w: TestWorld, type: string, level: number): Module {
  w.addModule("a", "hull", 1, 0);
  const m = w.addModule("a", "subcore", 2, 0);
  m.core = type;
  m.level = level;
  return m;
}

describe("the levels of a ship's drones", () => {
  it("come from its cores, a family to each type", () => {
    expect(KINDS.map(fleetCore)).toEqual(["fury", "fury", "bastion", "bastion", "harvest", "rift"]);
    const fleet = fleetOf([
      { core: "fury", level: 2 },
      { core: "harvest", level: 1 },
    ]);
    expect(KINDS.map((k) => fleetLevel(fleet, k))).toEqual([2, 2, 0, 0, 1, 0]);
    expect(fleetLevel(fleet, "nothing")).toBe(0);
  });

  it("add up over cores of a type, as far as four at the top", () => {
    const fury = (level: number) => ({ core: "fury", level });
    expect(coreFleetLevel(fleetOf([fury(3), fury(2), fury(1)]), "fury")).toBe(6);
    expect(coreFleetLevel(fleetOf([fury(3), fury(3), fury(3), fury(3)]), "fury")).toBe(MAX_FLEET_LEVEL);
    expect(MAX_FLEET_LEVEL).toBe(12);
    expect(coreFleetLevel(withCoreFleetLevel(0, "fury", 40), "fury")).toBe(12);
    // One being built, a plain one and a part that is no core count for nothing.
    expect(fleetOf([fury(0), { level: 3 }, { core: "", level: 2 }, {}])).toBe(0);
    // Every type at its most still fits the number it is kept in.
    const all = ["bastion", "fury", "rift", "harvest"].flatMap((c) => Array(4).fill({ core: c, level: 3 }));
    expect(fleetOf(all)).toBe(0xcccc);
  });

  it("raise one of a kind's three upgrades in turn, the first one first", () => {
    const tiers = (level: number) => [0, 1, 2].map((slot) => upgradeTier(level, slot));
    expect([0, 1, 2, 3, 4, 7, 11, 12].map(tiers)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [2, 1, 1],
      [3, 2, 2],
      [4, 4, 3],
      [4, 4, 4],
    ]);
    expect(fleetUpgrades("gunner", 4).map((u) => [u.name, u.tier])).toEqual([
      ["Long barrels", 2],
      ["Rapid fire", 1],
      ["Flak", 1],
    ]);
    expect(nextUpgrade("gunner", 4)).toEqual({ name: "Rapid fire", tier: 2 });
    expect(nextUpgrade("miner", 0)).toEqual({ name: "Bigger hold", tier: 1 });
    expect(nextUpgrade("gunner", 12)).toBeNull();
  });

  it("leave a drone with no core as it always was, and never make one worse", () => {
    for (const kind of KINDS) {
      const meta = UNIT_KIND_META[kind]!;
      const plain = droneStats(kind, 0);
      expect([plain.maxHp, plain.speed, plain.range, plain.damage, plain.cargo, plain.blastRadius]).toEqual([
        meta.maxHp,
        meta.attackSpeed,
        meta.abilityRange ?? 0,
        meta.abilityDamage ?? 0,
        meta.cargo ?? 0,
        meta.explodeRadius ?? 0,
      ]);
      expect([plain.flakRadius, plain.focus, plain.twin, plain.hitCap, plain.underFire, plain.dig]).toEqual([0, 0, 0, Infinity, UNDER_FIRE_HEALING, 1]);
      for (let level = 1; level <= MAX_FLEET_LEVEL; level++) {
        const [was, is] = [droneStats(kind, level - 1), droneStats(kind, level)];
        expect(is.maxHp).toBeGreaterThanOrEqual(was.maxHp);
        expect(is.range).toBeGreaterThanOrEqual(was.range);
        expect(is.cooldown).toBeLessThanOrEqual(was.cooldown);
        expect(is.cargo).toBeGreaterThanOrEqual(was.cargo);
        expect(is.hitCap).toBeLessThanOrEqual(was.hitCap);
        expect(is).not.toEqual(was);
      }
    }
  });

  it("change its drones at once when a core is finished, and again when it is lost", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    w.addPlayer("b", 9000, 9000);
    const rammer = w.addUnit("a", "rammer", 3000, 3000);
    const gunner = w.addUnit("a", "gunner", 3000, 3000);
    const theirs = w.addUnit("b", "rammer", 9000, 9000);
    const rift = core(w, "rift", 2);
    rammer.hp = 10;
    const events: GameEvent[] = [];
    const tick = () => {
      w.tick();
      events.push(...w.ctx.pendingEvents.map((e) => e.event).filter((e) => e.kind === "fleet-level"));
    };
    tick();
    const tough = droneStats("rammer", 2).maxHp;
    expect(tough).toBeGreaterThan(UNIT_KIND_META.rammer!.maxHp);
    expect([me.fleet, rammer.level, rammer.maxHp, rammer.hp]).toEqual([withCoreFleetLevel(0, "rift", 2), 2, tough, 10 + tough - 30]);
    expect([gunner.level, gunner.maxHp, theirs.level, theirs.maxHp]).toEqual([0, GUNNER.maxHp, 0, 30]);
    expect(events).toEqual([{ kind: "fleet-level", playerId: "a", core: "rift", level: 2, was: 0 }]);
    // One launched after is as good.
    expect(w.addUnit("a", "rammer", 3000, 3000).level).toBe(2);
    // The core goes, and the level with it. Nothing dies of that.
    rammer.hp = 1;
    rift.hp = 0;
    tick();
    tick();
    expect([me.fleet, rammer.level, rammer.maxHp]).toEqual([0, 0, 30]);
    expect(rammer.hp).toBeGreaterThan(0);
    expect(rammer.hp).toBeLessThan(5);
    expect(events[1]).toEqual({ kind: "fleet-level", playerId: "a", core: "rift", level: 0, was: 2 });
  });

  it("take half a minute to come once a broken core is dropped on", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    const fury = core(w, "fury", 1);
    const gunner = w.addUnit("a", "gunner", 3000, 3000);
    me.hasCore = true;
    me.ruby = CORE_ORE_AMOUNT * 2;
    w.tick();
    expect(gunner.level).toBe(1);
    expect(upgradeCore(w.state, "a", fury.id)).toBe(true);
    expect(fury.upgradesAt).toBeGreaterThan(0);
    // One at a time.
    me.hasCore = true;
    expect(upgradeCore(w.state, "a", fury.id)).toBe(false);
    expect([me.hasCore, me.ruby]).toEqual([true, CORE_ORE_AMOUNT]);
    seconds(w, CORE_RESEARCH_SECONDS - 1);
    expect([fury.level, gunner.level]).toEqual([1, 1]);
    seconds(w, 2);
    expect([fury.level, fury.upgradesAt, gunner.level]).toEqual([2, 0, 2]);
    expect(upgradeCore(w.state, "a", fury.id)).toBe(true);
  });

  it("go when the ship does, and a drone taken from a wreck gets its new ship's", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("b", 6000, 6000);
    const me = w.addPilot("a", 9000, 6000);
    core(w, "bastion", 1);
    const theirs = w.addModule("b", "subcore", 2, 0);
    theirs.core = "fury";
    theirs.level = 3;
    const drone = w.addUnit("b", "gunner", 6000, 6000);
    w.tick();
    expect([drone.level, coreFleetLevel(ship.fleet, "fury")]).toEqual([3, 3]);
    w.ctx.lastAttackerByVictim.set("b", "a");
    ship.hp = 0;
    w.tick();
    expect(ship.fleet).toBe(0);
    w.bodyRefs.get("a")!.body.setTranslation({ x: 6000, y: 6000 }, true);
    me.x = 6000;
    w.tick();
    expect([drone.ownerId, drone.level, drone.maxHp]).toEqual(["a", 0, GUNNER.maxHp]);
  });
});

describe("what the levels do", () => {
  /** Damage a laser of "a" does to a far tougher "b" in 12 seconds, with this much Fury. */
  const burned = async (level: number, distance = 300) => {
    const w = await createTestWorld();
    w.addPilot("a", 3000, 3000);
    const foe = w.addPlayer("b", 3000 + distance, 3000);
    if (level > 0) core(w, "fury", 3).level = level;
    foe.maxHp = foe.hp = 1e6;
    w.addUnit("a", "laser", 3000 + distance - 150, 3000);
    seconds(w, 12);
    return 1e6 - foe.hp;
  };

  it("a laser burns hotter, and hotter yet on a target it keeps to", async () => {
    // Level 1 is a longer lens only.
    const [none, one, two, three] = [await burned(0), await burned(1), await burned(2), await burned(3)];
    expect(none).toBeGreaterThan(0);
    expect(one).toBeCloseTo(none, 0);
    expect(two / none).toBeCloseTo(1.25, 1);
    // Focus at its first step is 30% more after five shots: seven shots in 12 s.
    expect(three / two).toBeGreaterThan(1.1);
    expect(three / two).toBeLessThan(1.31);
  });

  it("a gunner's shot bursts among drones, and leaves hulls alone", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    const foe = w.addPlayer("b", 5000, 3000);
    const hit = w.addUnit("b", "gunner", 3200, 3000);
    const near = w.addUnit("b", "gunner", 3200, 3024);
    const far = w.addUnit("b", "gunner", 3200, 3100);
    const part = w.addModule("b", "hull", 1, 0);
    w.tick();
    const flak = droneStats("gunner", 3).flakRadius;
    expect(flak).toBe(30);
    const muzzle = { x: me.x, y: me.y, ownerId: "a", color: me.color };
    spawnProjectile(w.state, w.ctx, muzzle, 3200, 3000, 950, 8, 400, 0, flak);
    seconds(w, 0.5);
    expect([hit.hp, near.hp, far.hp]).toEqual([GUNNER.maxHp - 8, GUNNER.maxHp - 4, GUNNER.maxHp]);
    expect([part.hp, foe.hp]).toEqual([part.maxHp, foe.maxHp]);
  });

  it("a hardened bubble loses no more than so much to one hit", async () => {
    const w = await createTestWorld();
    const me = w.addPilot("a", 3000, 3000);
    w.addPlayer("b", 9000, 9000);
    core(w, "bastion", 1);
    const shielder = w.addUnit("a", "shielder", 3040, 3000);
    shielder.docked = false;
    w.tick();
    const holds = shielder.shield;
    const cap = droneStats("shielder", 1).hitCap;
    expect(cap).toBe(40);
    damage(me, 150, "b", w.ctx, w.state);
    expect([me.hp, shielder.shield]).toEqual([me.maxHp, holds - cap]);
    // Down to less than a hit's worth: the rest of that hit gets through in proportion.
    shielder.shield = 10;
    damage(me, 100, "b", w.ctx, w.state);
    expect(shielder.shield).toBe(0);
    // (And its Bastion core takes a tenth of what reaches the ship.)
    expect(me.hp).toBeCloseTo(me.maxHp - 75 * 0.9, 5);
  });

  it("a repair drone mends a ship under fire better, and a second part besides", async () => {
    const mended = async (level: number, parts: number) => {
      const w = await createTestWorld();
      const me = w.addPilot("a", 3000, 3000);
      w.addPlayer("b", 9000, 9000);
      if (level > 0) core(w, "bastion", 3).level = level;
      me.credits = 5000;
      const hurt = [w.addModule("a", "hull", 0, 1), w.addModule("a", "hull", 0, -1)].slice(0, parts);
      const drone = w.addUnit("a", "repair", 3060, 3060);
      w.tick();
      for (const part of hurt) part.hp = 1;
      w.ctx.underFireUntil.set("a", w.ctx.tickIndex + 10_000);
      seconds(w, 2);
      return { each: hurt.map((part) => part.hp - 1), all: hurt.reduce((sum, part) => sum + part.hp - 1, 0), aid: drone.aidId !== "" };
    };
    const [plain, welding] = [await mended(0, 1), await mended(2, 1)];
    expect(plain.all).toBeGreaterThan(0);
    expect(welding.all / plain.all).toBeCloseTo(0.5 / UNDER_FIRE_HEALING, 1);
    expect([plain.aid, welding.aid]).toEqual([false, false]);
    // With two to mend, a plain one does them in turn and a twin beam both at once.
    const [one, twin] = [await mended(2, 2), await mended(3, 2)];
    expect([one.aid, twin.aid]).toEqual([false, true]);
    expect(Math.min(...one.each)).toBe(0);
    expect(Math.min(...twin.each)).toBeGreaterThan(0);
    expect(twin.all / one.all).toBeCloseTo(1.4, 1);
  });

  it("a rammer's blast is wider", async () => {
    const reached = async (level: number) => {
      const w = await createTestWorld();
      w.addPilot("a", 3000, 3000);
      w.addPlayer("b", 9000, 9000);
      if (level > 0) core(w, "rift", 3).level = level;
      w.tick();
      const rammer = w.addUnit("a", "rammer", 5000, 5000);
      const foe = w.addUnit("b", "gunner", 5080, 5000);
      rammer.hp = 0;
      w.tick();
      return foe.hp < foe.maxHp;
    };
    expect(droneStats("rammer", 3).blastRadius).toBeGreaterThan(80);
    expect([await reached(0), await reached(3)]).toEqual([false, true]);
  });

  it("a miner holds more, flies faster and digs quicker", () => {
    const [plain, one, two, three] = [0, 1, 2, 3].map((l) => droneStats("miner", l));
    expect([plain!.cargo, one!.cargo, three!.cargo]).toEqual([10, 13, 13]);
    expect([one!.speed, two!.speed]).toEqual([320, 360]);
    expect([two!.dig, three!.dig]).toEqual([1, 1.125]);
    expect(droneStats("miner", 12).cargo).toBe(17);
  });
});
