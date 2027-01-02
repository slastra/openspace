import { describe, expect, it, vi } from "vitest";
import {
  DERELICT_PARTS,
  hullRadius,
  MODULE_KIND_META,
  type Player,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  cellProblem,
  looseModules,
  openShare,
  shortestAngleDelta,
  hullWeight,
  hullDragFactor,
  LIMP_WEIGHT,
  moduleWorth,
  coreFleetLevel,
} from "@openspace/shared";
import { BOSS_CORE_HP, BOSS_DRONES, BOSS_PART_HP, BOSS_TIERS, type Design, PIRATE_STYLES, SUB_CORE_BUDGET, bossDesign, bossTier, designPirate, oreAboard, rankOf } from "./pirate-designs.js";
import { Pirates } from "./pirates.js";
import { shipWorth } from "./core-blast.js";
import { provoke } from "./grudges.js";
import { setModuleLevel } from "./building.js";
import { hullOf } from "./context.js";
import { armStrike } from "./strikes.js";
import { nearestPart } from "./wreckage.js";
import { armorBonus } from "./damage.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

function hire(w: TestWorld, derelict: Player | null = null, wanted: () => Player | null = () => null) {
  const heard: string[] = [];
  const pirates = new Pirates({
    state: w.state,
    hullOf: (id) => hullOf(w.ctx, id),
    addShip: (id, name, _color, at) => Object.assign(w.addPlayer(id, at.x, at.y), { name }) as Player,
    removeShip: (id) => {
      w.state.players.delete(id);
    },
    addModule: (ship, kind, gx, gy, level) => setModuleLevel(w.addModule(ship.id, kind, gx, gy), level ?? 1),
    addDrone: (ship, kind) => void w.addUnit(ship.id, kind, ship.x, ship.y),
    queueOf: (id) => w.inputQueues.get(id),
    freeSlots: () => 10,
    stowCores: (id, count) => void w.ctx.extraCores.set(id, count),
    derelict: () => derelict,
    nearestPart: (shipId, to) => nearestPart(w.state, w.ctx, shipId, to),
    tell: (id, e) => heard.push(`${id}:${e.kind}`),
    wanted,
    provoke: (pirateId, pilotId) => provoke(w.state, w.ctx, pirateId, pilotId),
    ram: (pirateId, preyId) => void (preyId ? w.ctx.rams.set(pirateId, preyId) : w.ctx.rams.delete(pirateId)),
    rocks: w.ctx.grids.rocks,
    strike: (strike) => armStrike(w.state, w.ctx, strike),
    ended: () => {},
  });
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 30; i++) {
      pirates.update();
      w.tick();
    }
  };
  return { pirates, heard, run };
}

describe("a bounty hunter", () => {
  it("goes for the pilot with the bounty after a while, though nobody provoked it", async () => {
    const w = await createTestWorld();
    const mark = w.addPlayer("a", 6000, 6000);
    mark.maxHp = mark.hp = 60_000;
    let wanted: Player | null = null;
    const { pirates, heard, run } = hire(w, null, () => wanted);
    pirates.spawn(90, PIRATE_STYLES[0]!, { x: 9500, y: 6000 });
    run(50);
    expect(heard).toEqual([]);
    wanted = mark;
    run(40);
    expect(heard).toEqual([]);
    run(35);
    expect(heard).toContain("a:hunted");
    // One at a time, whichever was nearest.
    expect([...w.state.players.values()].filter((p) => p.foes === "a")).toHaveLength(1);
    expect(mark.hp).toBeLessThan(mark.maxHp);
  });
});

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
          modules.reduce((s, m) => s + (m.kind === "subcore" ? SUB_CORE_BUDGET : moduleWorth(m)), 0) +
          drones.reduce((s, k) => s + UNIT_KIND_META[k]!.cost, 0);
        // The first engine is on the house.
        expect(cost - MODULE_KIND_META.engine!.cost).toBeLessThanOrEqual(budget);
        expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply);
        expect(modules.length + drones.length).toBeGreaterThan(0);
      }
    }
    expect(rankOf(16)).toBe("Scrapper");
  });
});

describe("Pirates", () => {
  it("arrive out of sight, and keep to themselves", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (let i = 1; i <= 3; i++) w.addModule("a", "armor", i, 0);
    w.addModule("a", "turret", 0, 1);
    run(14);
    expect(pirates.size).toBe(0);
    run(2);
    expect(pirates.size).toBe(1);
    const foe = [...w.state.players.values()].find((p) => p.id !== "a")!;
    expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeGreaterThan(1500);
    expect(shipWorth(w.state, foe.id)).toBeGreaterThan(5);
    run(40);
    expect(heard).toEqual([]);
    expect(me.hp).toBe(me.maxHp);
  });

  /** An armed pilot with a pirate parked right beside them. */
  async function neighbors(style = 0, budget = 60) {
    const w = await createTestWorld();
    const { pirates, heard } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (const [gx, gy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) w.addModule("a", "turret", gx, gy);
    w.addUnit("a", "gunner", 6000, 6000).docked = true;
    const id = pirates.spawn(budget, PIRATE_STYLES[style]!, { x: 6260, y: 6000 })!;
    const foe = w.state.players.get(id)!;
    const shots = () => [...w.state.modules.values(), ...w.state.units.values()].reduce((n, m) => n + m.fireCount, 0);
    const run = (seconds: number, each?: () => void) => {
      for (let i = 0; i < seconds * 30; i++) {
        pirates.update();
        w.tick();
        each?.();
      }
    };
    return { w, me, foe, id, heard, shots, run };
  }

  it("and pilots' guns leave each other alone until the pilot orders an attack", async () => {
    const { w, me, foe, id, heard, shots, run } = await neighbors();
    run(2);
    expect(shots()).toBe(0);
    me.focusTargetId = id;
    const unhurt = () => {
      for (const m of w.state.modules.values()) if (m.ownerId === id) m.hp = m.maxHp;
      foe.hp = foe.maxHp;
    };
    run(2, unhurt);
    expect(foe.foes).toBe("a");
    expect(heard).toContain("a:hunted");
    // And now it fights back.
    const fired = () => [...w.state.modules.values()].some((m) => m.ownerId === id && m.fireCount > 0);
    for (let i = 0; i < 20 && !fired(); i++) run(1, unhurt);
    expect(fired()).toBe(true);
  });

  it("don't stay jammed against each other with nothing to do", async () => {
    const w = await createTestWorld();
    const idle = w.addPlayer("a", 6000, 6000);
    idle.maxHp = idle.hp = 60_000;
    const { pirates, run } = hire(w);
    const ids = [0, 1, 2, 3, 4].map((i) => pirates.spawn(480, PIRATE_STYLES[i % PIRATE_STYLES.length]!, { x: 6000 + Math.cos(i * 1.3) * 1800, y: 6000 + Math.sin(i * 1.3) * 1800 })!);
    let worst = 0;
    const runs = new Map<string, number>();
    const last = new Map<string, { x: number; y: number }>();
    for (let second = 0; second < 600; second++) {
      run(1);
      for (const id of ids) {
        const ship = w.state.players.get(id);
        if (!ship) continue;
        const was = last.get(id);
        last.set(id, { x: ship.x, y: ship.y });
        if (!was) continue;
        const stuck = Math.hypot(ship.x - was.x, ship.y - was.y) < 14;
        runs.set(id, stuck ? (runs.get(id) ?? 0) + 1 : 0);
        worst = Math.max(worst, runs.get(id)!);
      }
    }
    expect(worst).toBeLessThan(6);
  });

  it("calm down when left alone", async () => {
    const { w, me, foe, run } = await neighbors();
    provoke(w.state, w.ctx, foe.id, "a");
    expect(foe.foes).toBe("a");
    // Out of each other's reach.
    w.bodyRefs.get("a")!.body.setTranslation({ x: 16_000, y: 16_000 }, true);
    me.x = me.y = 16_000;
    run(26);
    expect(foe.foes).toBe("");
  });

  it("aim for guns before anything else, and stick with one", async () => {
    const { w, foe, run } = await neighbors();
    w.addModule("a", "bay", 2, 0);
    w.addModule("a", "armor", 0, 2);
    provoke(w.state, w.ctx, foe.id, "a");
    const aims: string[] = [];
    run(4, () => {
      if (foe.focusTargetId && aims.at(-1) !== foe.focusTargetId) aims.push(foe.focusTargetId);
    });
    expect(aims.length).toBeGreaterThan(0);
    expect(aims.length).toBeLessThan(6);
    expect(w.state.modules.get(aims[0]!)?.kind ?? "turret").toBe("turret");
  });

  it("ram whoever provoked them once they have no weapons left", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    for (const [gx, gy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) w.addModule("a", "armor", gx, gy);
    const id = pirates.spawn(60, PIRATE_STYLES[0]!, { x: 6700, y: 6000 })!;
    const foe = w.state.players.get(id)!;
    const disarm = () => {
      for (const m of w.state.modules.values()) if (m.ownerId === id && m.kind === "turret") m.hp = 0;
    };
    disarm();
    run(8);
    expect(foe.crashCount).toBe(0); // disarmed, but nobody has touched it
    provoke(w.state, w.ctx, id, "a");
    run(12);
    expect(heard.filter((h) => h === "a:hunted").length).toBeGreaterThan(0);
    // It comes back for more, unless it went in core first and died of it.
    expect(foe.crashCount).toBeGreaterThan(0);
    // A long way round for the second pass is no failure: give it a while.
    for (let i = 0; i < 10 && foe.crashCount < 2 && w.state.players.has(id); i++) run(1);
    expect(foe.crashCount > 1 || !w.state.players.has(id)).toBe(true);
    expect([...w.state.modules.values()].some((m) => m.ownerId === "a" && m.hp < m.maxHp) || me.hp < me.maxHp).toBe(true);
  });
});

describe("a pirate with a saw", () => {
  it("presses it against whoever provoked it, and cuts", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    me.maxHp = me.hp = 3000;
    const plates = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([gx, gy]) => w.addModule("a", "armor", gx!, gy!));
    const id = pirates.spawn(160, PIRATE_STYLES[2]!, { x: 6500, y: 6000 })!;
    // Only the hull: its drones would do the damage otherwise.
    for (const u of w.state.units.values()) if (u.ownerId === id) u.hp = 0;
    const saws = [...w.state.modules.values()].filter((m) => m.ownerId === id && m.kind === "saw");
    expect(saws.length).toBeGreaterThan(0);
    run(5);
    expect(saws.every((s) => s.fireCount === 0)).toBe(true); // nobody has touched it
    provoke(w.state, w.ctx, id, "a");
    run(20);
    expect(Math.max(...saws.map((s) => s.fireCount))).toBeGreaterThan(20);
    expect(plates.some((p) => p.hp <= 0)).toBe(true);
  });
});

describe("a ramming pirate's jump", () => {
  it("lands in its prey and smashes what it lands on, however far it flew while charging", async () => {
    let jumped = 0;
    for (let n = 0; n < 12; n++) {
      const w = await createTestWorld();
      const { pirates, run } = hire(w);
      const me = w.addPlayer("a", 6000, 6000);
      me.maxHp = me.hp = 5000;
      const mine = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([gx, gy]) => w.addModule("a", "hull", gx!, gy!));
      const id = pirates.spawn(60, PIRATE_STYLES[0]!, { x: 6900 + n * 40, y: 6000 })!;
      const foe = w.state.players.get(id)!;
      for (const m of w.state.modules.values()) if (m.ownerId === id && m.kind === "turret") m.hp = 0;
      provoke(w.state, w.ctx, id, "a");
      for (let i = 0; i < 300 && foe.jumpCount === 0 && foe.crashCount === 0; i++) run(1 / 30);
      if (foe.jumpCount === 0) continue; // it flew all the way
      jumped++;
      expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeLessThan(hullOf(w.ctx, id).radius + hullOf(w.ctx, "a").radius);
      expect(mine.some((m) => m.hp < m.maxHp) || me.hp < me.maxHp).toBe(true);
      expect(foe.crashCount).toBe(1);
    }
    expect(jumped).toBeGreaterThan(5);
  });
});

describe("the derelict", () => {
  it("draws one pirate, which shoots it up and mines it but leaves pilots be", async () => {
    const w = await createTestWorld();
    const wreck = w.addDerelict("derelict:1", 9000, 6000);
    const { pirates, run } = hire(w, wreck);
    w.addPlayer("a", 9000, 6900);
    const ids = [1, 2].map((i) => pirates.spawn(60, PIRATE_STYLES[i]!, { x: 6500 - i * 300, y: 6000 })!);
    run(25);
    const p = w.state.players.get(ids[0]!)!;
    expect(Math.hypot(p.x - wreck.x, p.y - wreck.y)).toBeLessThan(hullRadius(DERELICT_PARTS) + 400);
    expect([...w.state.units.values()].filter((u) => u.ownerId === p.id && u.kind === "miner")).toHaveLength(4);
    expect([...w.state.units.values()].filter((u) => u.ownerId === ids[1] && u.kind === "miner")).toHaveLength(0);
    run(15);
    expect([...w.state.modules.values()].some((m) => m.ownerId === wreck.id && m.hp < m.maxHp)).toBe(true);
    expect(p.foes).toBe("");
    expect(p.hp).toBe(p.maxHp);
  });

  it("is never finished off by pirates", async () => {
    const w = await createTestWorld();
    const wreck = w.addDerelict("derelict:1", 9000, 6000);
    const { pirates, run } = hire(w, wreck);
    w.addPlayer("a", 9000, 8500);
    pirates.spawn(420, PIRATE_STYLES[1]!, { x: 7800, y: 6000 });
    run(240);
    const left = [...w.state.modules.values()].filter((m) => m.ownerId === wreck.id).length;
    expect(left).toBeLessThan(DERELICT_PARTS.length * 0.65);
    expect(left).toBeGreaterThan(DERELICT_PARTS.length * 0.45);
    expect(wreck.hp).toBe(wreck.maxHp);
  });
});

describe("guns on pirate ships", () => {
  it("are upgraded on the big ones", () => {
    const best = (budget: number) =>
      Math.max(...PIRATE_STYLES.flatMap((s) => designPirate(s, budget).modules.map((m) => m.level ?? 1)));
    expect(best(180)).toBe(1);
    expect(best(420)).toBeGreaterThan(1);
  });
  it("all have a clear shot", () => {
    const designs = PIRATE_STYLES.flatMap((style) => [40, 90, 200, 400].map((budget) => designPirate(style, budget)));
    for (const { modules } of [...[1, 2, 3, 4].map(bossDesign), ...designs]) {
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
    for (const [x, y, radius] of rocks) w.addRock(x, y, radius);
    const foe = w.state.players.get(pirates.spawn(budget, PIRATE_STYLES[style]!, { x: 7600, y: 6300 })!)!;
    const step = () => {
      for (const c of [me, foe, ...w.state.modules.values()]) c.hp = c.maxHp;
      provoke(w.state, w.ctx, foe.id, "a");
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
    expect(flips).toBeLessThan(30); // under one a second; wedged against a rock it was 120
  });

  it("jump to close a long gap, from Raider up", async () => {
    for (const [budget, jumps] of [[30, false], [90, true]] as const) {
      let { me, foe, step } = await against(0, budget);
      let warned = 0;
      // Whether it jumps is a roll of the dice, so it gets a few approaches.
      for (let approach = 0; approach < 8 && foe.jumpCount === 0; approach++) {
        if (approach > 0) ({ me, foe, step } = await against(0, budget));
        warned = 0;
        for (let i = 0; i < 240 && foe.jumpCount === 0; i++) {
          step();
          if (foe.chargeSeq > 0) warned++;
        }
      }
      expect(foe.jumpCount > 0).toBe(jumps);
      if (!jumps) continue;
      expect(warned).toBeGreaterThan(7); // seen coming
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
    provoke(w.state, w.ctx, id, "a");
    run(1);
    me.hp = 0;
    run(4);
    const foe = w.state.players.get(id)!;
    expect(Math.hypot(foe.x - me.x, foe.y - me.y)).toBeGreaterThan(1300);
    run(6);
    expect(w.state.players.has(id)).toBe(false);
  });
});

describe("the Dreadnought", () => {
  it.each([1, 2, 3, 4])("holds together at tier %i, with the supply for its drones", (tier) => {
    const { modules, drones } = bossDesign(tier);
    expect(modules.filter((m) => m.kind === "subcore").length).toBe([2, 2, 4, 6][tier - 1]);
    expect(looseModules(modules)).toEqual([]);
    const supply = modules.reduce((s, m) => s + MODULE_KIND_META[m.kind]!.supplyContribution, STARTING_SUPPLY_CAP);
    // It flies more than a pilot's hull of that size could, by this much and no more.
    expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply * BOSS_DRONES);
  });

  it("comes in higher tiers the more pilots there are", () => {
    const rolls = Array.from({ length: 100 }, (_, i) => i / 100);
    const seen = (pilots: number) => [...new Set(rolls.map((r) => bossTier(pilots, r)))].sort();
    expect([1, 2, 3, 4, 9].map(seen)).toEqual([[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4]]);
    const sizes = [1, 2, 3, 4].map((tier) => bossDesign(tier).modules.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    const armor = [1, 2, 3, 4].map((tier) => new Set(bossDesign(tier).modules.filter((m) => m.kind === "armor").map((m) => m.level)));
    expect(armor.map((levels) => [...levels])).toEqual([[1], [2], [3], [3]]);
  });

  it("is built tougher than a pilot's ship of the same parts", async () => {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const boss = w.state.players.get(pirates.spawnBoss({ x: 6000, y: 6000 }, 1)!)!;
    expect(boss.maxHp).toBe(BOSS_TIERS[0]!.hp * BOSS_CORE_HP);
    const hull = [...w.state.modules.values()].find((m) => m.ownerId === boss.id && m.kind === "hull")!;
    expect(hull.hp).toBe(Math.round(MODULE_KIND_META.hull!.hp * BOSS_PART_HP));
    expect(hull.maxHp).toBe(hull.hp);
    const drawn = BOSS_TIERS[0]!.drones.length;
    expect(bossDesign(1).drones.length).toBe(Math.round(drawn * BOSS_DRONES));
  });

  it("flies better drones for its cores, until they are broken", async () => {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const boss = w.state.players.get(pirates.spawnBoss({ x: 6000, y: 6000 }, 2)!)!;
    const cores = [...w.state.modules.values()].filter((m) => m.ownerId === boss.id && m.kind === "subcore");
    expect(cores.map((m) => [m.core, m.level])).toEqual([["fury", 3], ["bastion", 3]]);
    w.tick();
    expect([coreFleetLevel(boss.fleet, "fury"), coreFleetLevel(boss.fleet, "bastion"), coreFleetLevel(boss.fleet, "rift")]).toEqual([3, 3, 0]);
    const drones = [...w.state.units.values()].filter((u) => u.ownerId === boss.id);
    const levels = (kind: string) => [...new Set(drones.filter((u) => u.kind === kind).map((u) => u.level))];
    expect([levels("gunner"), levels("repair"), levels("rammer")]).toEqual([[3], [3], [0]]);
    // Its guns and armor get nothing from them: they are for the drones.
    const turret = [...w.state.modules.values()].find((m) => m.ownerId === boss.id && m.kind === "turret")!;
    expect(armorBonus(turret, w.ctx)).toBe(0);
    cores[0]!.hp = 0;
    w.tick();
    w.tick();
    expect([levels("gunner"), levels("repair")]).toEqual([[0], [3]]);
  });

  it("leaves ore of the kinds its guns and drones would take, as much as its gold", async () => {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const boss = w.state.players.get(pirates.spawnBoss({ x: 6000, y: 6000 }, 1)!)!;
    const { credits } = BOSS_TIERS[0]!;
    // Gunners and cannons, turrets, repair drones and a medbay: iron, ruby and jade.
    expect(boss.cobalt).toBe(0);
    expect(boss.iron).toBeGreaterThan(boss.jade);
    expect(boss.ruby).toBeGreaterThan(0);
    expect(boss.jade).toBeGreaterThan(0);
    expect(Math.abs(boss.iron + boss.ruby + boss.jade - credits)).toBeLessThanOrEqual(2);
    const held = boss.iron;
    boss.hp = 0;
    w.tick();
    expect([...w.state.wreckages.values()].reduce((sum, d) => sum + d.iron, 0)).toBe(held);
  });

  it("gives ordinary pirates a tenth of their budget in ore, and none to one that flies nothing that takes it", async () => {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const ores = (design: Design, total: number) => Object.values(oreAboard(design, total));
    expect(ores({ modules: [{ kind: "hull", gx: 1, gy: 0 }, { kind: "armor", gx: 2, gy: 0 }], drones: ["rammer", "miner"] }, 500)).toEqual([0, 0, 0, 0]);
    expect(ores({ modules: [{ kind: "shield", gx: 1, gy: 0 }], drones: ["laser", "laser"] }, 90)).toEqual([0, 40, 50, 0]);
    const foe = w.state.players.get(pirates.spawn(400, PIRATE_STYLES[1]!, { x: 7800, y: 6000 })!)!;
    const all = foe.jade + foe.cobalt + foe.ruby + foe.iron;
    expect(all).toBeGreaterThan(30);
    expect(all).toBeLessThanOrEqual(42);
  });

  it.each([1, 2, 3, 4])("drops a core for each tier (%i), one to a pilot at a time", async (tier) => {
    const w = await createTestWorld();
    const { pirates } = hire(w);
    const boss = w.state.players.get(pirates.spawnBoss({ x: 6000, y: 6000 }, tier)!)!;
    boss.hp = 0;
    w.tick();
    const cores = () => [...w.state.wreckages.values()].filter((d) => d.core);
    expect(cores()).toHaveLength(tier);
    const me = w.addPlayer("a", 6000, 6000);
    w.tick();
    expect(me.hasCore).toBe(true);
    expect(cores()).toHaveLength(tier - 1);
    if (tier === 1) return;
    // Beside a full pilot, an ally with room still gets one.
    const next = cores()[0]!;
    for (const id of ["a", "b"]) {
      const p = id === "a" ? me : w.addPlayer("b", next.x, next.y);
      w.bodyRefs.get(id)!.body.setTranslation({ x: next.x, y: next.y }, true);
      Object.assign(p, { x: next.x, y: next.y });
    }
    w.tick();
    expect(w.state.players.get("b")!.hasCore).toBe(true);
    expect(cores()).toHaveLength(tier - 2);
  });

  it("guards its post, and turns on whoever attacks it", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = w.addPlayer("a", 6000, 6000);
    const id = pirates.spawnBoss({ x: 9000, y: 6000 })!;
    const boss = w.state.players.get(id)!;
    run(12);
    expect(heard).toContain("a:boss");
    expect(boss.hasCore).toBe(true);
    expect(heard).not.toContain("a:hunted");
    expect(Math.hypot(boss.x - 9000, boss.y - 6000)).toBeLessThan(900);
    // Well inside its territory, but clear of it: bumping into it is an attack.
    const beside = { x: boss.x, y: boss.y + 600 };
    w.bodyRefs.get("a")!.body.setTranslation(beside, true);
    Object.assign(me, beside);
    run(2);
    expect(heard).not.toContain("a:hunted");
    provoke(w.state, w.ctx, id, "a");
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

describe("a pirate's course", () => {
  /** Sharp turns taken back within a couple of seconds, over half a minute. */
  async function dithers(style: number, pack: number) {
    const w = await createTestWorld();
    const pilot = w.addPlayer("a", 6000, 6000);
    for (const [x, y, r] of [[6330, 6100, 50], [5700, 5800, 32], [6050, 6420, 50], [6300, 5600, 32]] as const) w.addRock(x, y, r);
    const { pirates } = hire(w);
    const ids = Array.from({ length: pack }, (_, i) => {
      const at = { x: 6000 + 900 * Math.cos(i * 2.1 + 0.3), y: 6000 + 900 * Math.sin(i * 2.1 + 0.3) };
      return pirates.spawn(180, PIRATE_STYLES[style]!, at)!;
    });
    const seen = ids.map(() => ({ turned: 0, extreme: 0, way: 0, at: -999, last: 0 }));
    let count = 0;
    for (let t = 0; t < 900; t++) {
      if (t % 30 === 0) for (const id of ids) provoke(w.state, w.ctx, id, "a");
      for (const p of [pilot, ...w.state.players.values(), ...w.state.modules.values()]) p.hp = p.maxHp;
      pirates.update();
      ids.forEach((id, i) => {
        const input = w.inputQueues.get(id)!.at(-1)!;
        const ship = w.state.players.get(id)!;
        const s = seen[i]!;
        const heading = Math.atan2(input.targetY - ship.y, input.targetX - ship.x);
        s.turned += shortestAngleDelta(s.last, heading);
        s.last = heading;
        const off = s.turned - s.extreme;
        if (off * s.way >= 0) {
          if (Math.abs(off) > 0.7 || s.way !== 0) {
            s.way = Math.sign(off) || s.way;
            s.extreme = s.turned;
          }
        } else if (Math.abs(off) > 0.7) {
          if (t - s.at < 75) count++;
          s.at = t;
          s.way *= -1;
          s.extreme = s.turned;
        }
      });
      w.tick();
    }
    return count / pack;
  }

  it("holds instead of swinging back and forth", async () => {
    let seed = 1;
    const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    const counts: number[] = [];
    try {
      for (const [style, pack] of [[0, 3], [1, 3], [2, 3], [3, 1], [3, 3]] as const) counts.push(await dithers(style, pack));
    } finally {
      random.mockRestore();
    }
    const average = counts.reduce((sum, n) => sum + n) / counts.length;
    // Over many seeds this comes to 3.5 to 4.5. Before they kept to a way
    // around, it was about twice that.
    expect(average, counts.map((n) => n.toFixed(1)).join(" ")).toBeLessThan(5);
  });
});

describe("engines", () => {
  const some = (kind: string, n: number, extra = {}) => Array.from({ length: n }, () => ({ kind, ...extra }));

  it("carry a small ship at full speed, and a big one needs more of them", () => {
    expect(hullDragFactor(hullWeight([...some("engine", 1), ...some("hull", 6)]))).toBeGreaterThan(1.1);
    const big = some("armor", 12);
    const by = [1, 2, 3, 4].map((n) => hullWeight([...big, ...some("engine", n)]));
    expect(by).toEqual([...by].sort((a, b) => b - a));
    // Twice the ship on twice the engines is still slower: mass counts too.
    expect(hullWeight([...big, ...big, ...some("engine", 4)])).toBeGreaterThan(by[1]! + 10);
    // And no number of engines gets a giant back to full speed.
    const giant = some("armor", 60);
    for (const n of [10, 20, 40]) {
      expect(hullDragFactor(hullWeight([...giant, ...some("engine", n)]))).toBeLessThan(0.65);
    }
  });

  it("leave the ship limping when they are all gone, but never slower with one than without", () => {
    expect(hullWeight([])).toBe(LIMP_WEIGHT);
    expect(hullWeight(some("engine", 1, { completesAt: 5 }))).toBe(LIMP_WEIGHT);
    expect(hullDragFactor(LIMP_WEIGHT)).toBeCloseTo(0.25);
    expect(hullDragFactor(hullWeight([...some("armor", 200), ...some("engine", 1)]))).toBeGreaterThan(0.29);
  });

  it("have every kind of part weigh something else, a core the most", () => {
    const weights = Object.values(MODULE_KIND_META).map((m) => m.weight);
    expect(new Set(weights).size).toBe(weights.length);
    expect(MODULE_KIND_META.subcore!.weight).toBe(Math.max(...weights));
  });

  it("leave every Dreadnought slower than half a small ship, but not limping", () => {
    const small = hullDragFactor(hullWeight([...some("engine", 1), ...some("hull", 3), ...some("turret", 1)]));
    for (const tier of [1, 2, 3, 4]) {
      const speed = hullDragFactor(hullWeight(bossDesign(tier).modules));
      expect(speed).toBeLessThan(small / 2);
      expect(speed).toBeGreaterThan(0.33);
    }
  });

  it("push less when hurt", () => {
    const flying = (hp: number) => hullWeight([...some("armor", 8), ...some("engine", 1, { hp, maxHp: 70 })]);
    expect(flying(70)).toBeLessThan(flying(35));
    expect(flying(35)).toBeLessThan(flying(1));
  });

  it("are aboard every pirate", () => {
    for (const style of PIRATE_STYLES) {
      for (const budget of [16, 40, 90, 180, 420]) {
        const { modules } = designPirate(style, budget);
        expect(hullDragFactor(hullWeight(modules))).toBeGreaterThan(0.65);
      }
    }
  });
});
