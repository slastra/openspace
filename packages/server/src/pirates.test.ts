import { describe, expect, it } from "vitest";
import {
  MAX_MODULES_PER_SHIP,
  MODULE_KIND_META,
  type Player,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  cellProblem,
  disconnectedModules,
  openShare,
  shortestAngleDelta,
  hullWeight,
} from "@openspace/shared";
import { PIRATE_STYLES, Pirates, bossDesign, designPirate, rankOf, shipWorth } from "./pirates.js";
import { hullOf } from "./simulation.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

function hire(w: TestWorld) {
  const heard: string[] = [];
  const pirates = new Pirates({
    state: w.state,
    hullOf: (id) => hullOf(w.ctx, id),
    addShip: (id, name, _color, at) => Object.assign(w.addPlayer(id, at.x, at.y), { name }) as Player,
    removeShip: (id) => {
      w.state.players.delete(id);
    },
    addModule: (ship, kind, gx, gy) => void w.addModule(ship.id, kind, gx, gy),
    addDrone: (ship, kind) => void w.addUnit(ship.id, kind, ship.x, ship.y),
    queueOf: (id) => w.inputQueues.get(id),
    freeSlots: () => 10,
    tell: (id, e) => heard.push(`${id}:${e.kind}`),
  });
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 30; i++) {
      pirates.update();
      w.tick();
    }
  };
  return { pirates, heard, run };
}

describe("designPirate", () => {
  it("builds a legal ship within budget at every size", () => {
    for (const style of PIRATE_STYLES) {
      for (const budget of [16, 40, 90, 180, 420]) {
        const { modules, drones } = designPirate(style, budget);
        const built: typeof modules = [];
        let supply = STARTING_SUPPLY_CAP;
        for (const m of modules) {
          expect(cellProblem(built, m.gx, m.gy)).toBeNull();
          built.push(m);
          supply += MODULE_KIND_META[m.kind]!.supplyContribution;
        }
        const cost =
          modules.reduce((s, m) => s + MODULE_KIND_META[m.kind]!.cost, 0) +
          drones.reduce((s, k) => s + UNIT_KIND_META[k]!.cost, 0);
        expect(cost).toBeLessThanOrEqual(budget);
        expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply);
        expect(modules.length + drones.length).toBeGreaterThan(0);
      }
    }
    expect(rankOf(16)).toBe("Scrapper");
  });
});

describe("Pirates", () => {
  it("arrive out of sight, then close in on a pilot worth robbing", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (let i = 1; i <= 3; i++) w.addModule("a", "armor", i, 0);
    run(20);
    expect(pirates.size).toBe(0);
    run(6);
    expect(pirates.size).toBe(1);
    const foe = [...w.state.players.values()].find((p) => p.id !== "a")!;
    expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeGreaterThan(1500);
    expect(shipWorth(w.state, foe)).toBeGreaterThan(5);
    run(8);
    expect(heard).toContain("a:hunted");
    expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeLessThan(900);
  });

  it("leave a pilot who has nothing alone", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    w.addPlayer("a", 6000, 6000);
    run(45);
    expect(pirates.size).toBeGreaterThan(0);
    expect(heard).toEqual([]);
  });
});

describe("guns on pirate ships", () => {
  it("all have a clear shot", () => {
    const designs = PIRATE_STYLES.flatMap((style) => [40, 90, 200, 400].map((budget) => designPirate(style, budget)));
    for (const { modules } of [bossDesign(), ...designs]) {
      for (const m of modules) {
        if (m.kind === "turret") expect(openShare(m, modules)).toBeGreaterThan(0.2);
        if (m.kind === "cannon") expect(openShare(m, modules)).toBeGreaterThan(0.45);
      }
    }
  });
});

describe("how pirates fly", () => {
  /** A pirate of each style against a pilot parked in the open at (6000, 6000). */
  async function against(style: number, budget: number, rocks: [number, number, number][] = []) {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (let i = 0; i < 16; i++) w.addModule("a", "armor", -1 - (i % 4), Math.floor(i / 4));
    for (const [x, y, radius] of rocks) w.addAsteroid(x, y, radius, 1e6);
    const foe = w.state.players.get(pirates.spawn(budget, PIRATE_STYLES[style]!, { x: 7600, y: 6300 })!)!;
    const step = () => {
      for (const c of [me, foe, ...w.state.modules.values()]) c.hp = c.maxHp;
      pirates.update();
      w.tick();
    };
    return { w, me, foe, step };
  }

  // Miners sit among rocks, and a pirate caught between circling them and
  // dodging a rock used to turn right round and back every other tick.
  it.each([0, 1, 2, 3])("style %i holds a steady course among rocks", async (style) => {
    const { foe, step } = await against(style, 20, [
      [6130, 6000, 50], [5800, 6250, 50], [6350, 5700, 32], [5700, 5750, 32], [6300, 6350, 50], [6000, 5400, 252],
    ]);
    let flips = 0;
    let lastSign = 0;
    let lastCourse = Number.NaN;
    for (let i = 0; i < 900; i++) {
      const { x, y } = foe;
      step();
      if (Math.hypot(foe.x - x, foe.y - y) < 2) continue;
      const course = Math.atan2(foe.y - y, foe.x - x);
      const turn = shortestAngleDelta(lastCourse, course);
      if (Math.abs(turn) > 0.25) {
        if (lastSign === -Math.sign(turn)) flips++;
        lastSign = Math.sign(turn);
      }
      lastCourse = course;
    }
    expect(flips).toBeLessThan(30); // under one a second; it was 29
  });

  it("jump to close a long gap, from Raider up", async () => {
    for (const [budget, jumps] of [[30, false], [90, true]] as const) {
      const { me, foe, step } = await against(0, budget);
      let warned = 0;
      for (let i = 0; i < 240 && foe.jumpCount === 0; i++) {
        step();
        if (foe.chargeSeq > 0) warned++;
      }
      expect(foe.jumpCount > 0).toBe(jumps);
      if (!jumps) continue;
      expect(warned).toBeGreaterThan(10); // seen coming
      const gap = Math.hypot(foe.x - me.x, foe.y - me.y);
      expect(gap).toBeGreaterThan(250);
      expect(gap).toBeLessThan(1100);
    }
  });
});

describe("a pirate that got its kill", () => {
  it("flies off and is gone", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (let i = 1; i <= 3; i++) w.addModule("a", "armor", i, 0);
    const id = pirates.spawn(20, PIRATE_STYLES[0]!, { x: 7000, y: 6000 })!;
    run(1);
    me.hp = 0;
    run(3);
    const foe = w.state.players.get(id)!;
    expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeGreaterThan(1300);
    run(6);
    expect(w.state.players.has(id)).toBe(false);
  });
});

describe("the Dreadnought", () => {
  it("is a legal ship, in some order of building", () => {
    const { modules, drones } = bossDesign();
    expect(modules.length).toBeLessThanOrEqual(MAX_MODULES_PER_SHIP);
    expect(disconnectedModules(modules)).toEqual([]);
    const supply = modules.reduce((s, m) => s + MODULE_KIND_META[m.kind]!.supplyContribution, STARTING_SUPPLY_CAP);
    expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply);
  });

  it("guards its post, and turns on whoever comes close", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    const id = pirates.spawnBoss({ x: 9000, y: 6000 })!;
    const boss = w.state.players.get(id)!;
    run(12);
    expect(heard).toContain("a:boss");
    expect(heard).not.toContain("a:hunted");
    expect(Math.hypot(boss.x - 9000, boss.y - 6000)).toBeLessThan(900);
    w.bodyRefs.get("a")!.body.setTranslation({ x: 9000, y: 6000 }, true);
    me.x = 9000;
    run(2);
    expect(heard).toContain("a:hunted");
  });
});

describe("cannon", () => {
  it("hits what the bow points at and nothing else", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addModule("a", "cannon", 1, 0);
    const ahead = w.addPlayer("b", 3400, 3000);
    const beside = w.addPlayer("c", 3000, 3400);
    for (let i = 0; i < 60; i++) w.tick();
    expect(ahead.hp).toBeLessThan(ahead.maxHp);
    expect(beside.hp).toBe(beside.maxHp);
  });
});

describe("a cannon chased from behind", () => {
  it("holds its fire instead of shooting at its own hull", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 6000, 6000);
    const foe = w.addPlayer("b", 5550, 6000);
    const gun = w.addModule("a", "cannon", 1, 0);
    w.addModule("a", "armor", 2, 0);
    for (let i = 0; i < 90; i++) {
      w.pushInput("a", me.x + 600, me.y);
      w.pushInput("b", foe.x + 600, foe.y);
      w.tick();
    }
    expect(gun.fireCount).toBe(0);
  });
});

describe("engine", () => {
  it("carries weight but never below nothing", () => {
    const armor = { kind: "armor" };
    const engine = { kind: "engine" };
    expect(hullWeight([armor, armor, armor, armor, engine])).toBe(2);
    expect(hullWeight([armor, engine])).toBe(0);
  });
});
