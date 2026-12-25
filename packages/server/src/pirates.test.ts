import { describe, expect, it } from "vitest";
import {
  MAX_MODULES_PER_SHIP,
  MODULE_KIND_META,
  type Player,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  cellProblem,
  disconnectedModules,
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
