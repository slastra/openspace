import { FINE_ORES, MODULE_CELL, ROCK_CELL, ROCK_MESSAGES, ROCK_OPEN, type RockBlocksMessage, RockGrid, type RockMessage, TICK_RATE_HZ, oreIndex, rockSpotId, unpackBlocks, unpackRock } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { RockField, buildRock, makeRock } from "./rock-field.js";
import { payOut } from "./mining.js";
import { RockViews } from "./rock-views.js";
import { type Rock, Rocks } from "./rocks.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

/** A stone rock with a lump of ore in the middle. */
function withLode(w: TestWorld, x: number, y: number, radius: number, each: number): Rock {
  const rock = w.addRock(x, y, radius);
  for (let i = 0; i < rock.left.length; i++) {
    if (Math.hypot(rock.grid.cellX(i) - x, rock.grid.cellY(i) - y) < 70) rock.ore[i] = each;
  }
  rock.finish();
  return rock;
}

async function miners(count: number) {
  const w = await createTestWorld();
  const ship = w.addPilot("a", 6000, 6000);
  const drones = Array.from({ length: count }, () => w.addUnit("a", "miner", 6000, 6000));
  for (const d of drones) d.docked = true;
  for (let i = 0; i < 5; i++) w.addModule("a", "bay", -2 - i, 0);
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * TICK_RATE_HZ; i++) {
      w.tick();
      each?.();
    }
  };
  return { w, ship, drones, run, paid: () => w.ctx.creditAccrual.get("a") ?? 0 };
}

const middle = (rock: Rock) => rock.grid.cellAt(rock.x, rock.y);

describe("digging", () => {
  it("one miner to a block, and no more sent than there is room for", async () => {
    const { w, drones, run } = await miners(12);
    const rock = w.addRock(6300, 6000, 100);
    const faces = [...rock.left.keys()].filter((i) => rock.left[i]! > 0.4 && rock.isOpenTo(i)).sort((a, b) => rock.grid.cellX(a) - rock.grid.cellX(b)).slice(0, 4);
    for (const i of faces) rock.ore[i] = 1000;
    rock.finish();
    run(12, () => {
      const at = [...w.ctx.digs.values()].map((d) => d.cell);
      expect(new Set(at).size).toBe(at.length);
    });
    expect(drones.filter((d) => !d.docked && !d.returning).length).toBeLessThanOrEqual(5);
    expect(rock.minerals).toBeLessThan(4000);
  });

  it("works all the open ore the ship reaches on a rock, not only what is near the first of it", async () => {
    const { w, drones, run } = await miners(8);
    const rock = w.addRock(6460, 6000, 260);
    const open = [...rock.left.keys()].filter((i) => rock.left[i]! > 0.4 && rock.isOpenTo(i));
    // Two lumps too far apart to be one: facing the ship, and on top.
    const left = [...open].sort((a, b) => rock.grid.cellX(a) - rock.grid.cellX(b)).slice(0, 2);
    const top = [...open].sort((a, b) => rock.grid.cellY(a) - rock.grid.cellY(b)).slice(0, 2);
    for (const i of [...left, ...top]) rock.ore[i] = 1000;
    rock.finish();
    run(25);
    const at = new Set([...w.ctx.digs.values()].map((d) => d.cell));
    expect(left.some((i) => at.has(i))).toBe(true);
    expect(top.some((i) => at.has(i))).toBe(true);
    expect(w.ctx.lodes.get("a")?.goals.length).toBe(4);
    expect(drones.filter((d) => !d.docked).length).toBeGreaterThanOrEqual(4);
  });

  it("takes the ore its pilot wants first, and leaves the rest to the miners that are over", async () => {
    const ruby = oreIndex("ruby");
    const lay = async (count: number) => {
      const all = await miners(count);
      const rock = all.w.addRock(6460, 6000, 260);
      const open = [...rock.left.keys()].filter((i) => rock.left[i]! > 0.4 && rock.isOpenTo(i));
      // Gold facing the ship, ruby farther along on top.
      const gold = [...open].sort((a, b) => rock.grid.cellX(a) - rock.grid.cellX(b)).slice(0, 4);
      const red = [...open].sort((a, b) => rock.grid.cellY(a) - rock.grid.cellY(b)).slice(0, 2);
      for (const i of gold) rock.ore[i] = 5000;
      for (const i of red) {
        rock.ore[i] = 5000;
        rock.kinds[i] = ruby;
      }
      rock.finish();
      const at = () => [...all.w.ctx.digs.values()].map((d) => d.cell);
      return { ...all, gold, red, at };
    };

    // Left to themselves, two miners take what is nearest.
    const plain = await lay(2);
    plain.run(12);
    expect(plain.at().every((i) => plain.gold.includes(i))).toBe(true);

    // Told to, they go past the gold to the ruby.
    const keen = await lay(2);
    keen.ship.oreFirst = ruby;
    keen.run(20);
    expect(keen.at().sort()).toEqual([...keen.red].sort());

    // With more miners than ruby, the rest work the gold: nobody waits.
    const many = await lay(6);
    many.ship.oreFirst = ruby;
    many.run(25);
    expect(many.red.every((i) => many.at().includes(i))).toBe(true);
    expect(many.at().filter((i) => many.gold.includes(i)).length).toBeGreaterThanOrEqual(3);
  });

  it("goes to the rock that has the ore wanted first, of two in reach", async () => {
    const ruby = oreIndex("ruby");
    const { w, ship, run } = await miners(3);
    const near = w.addRock(6300, 6000, 100);
    const far = w.addRock(6000, 6420, 100);
    const face = (rock: Rock) => [...rock.left.keys()].filter((i) => rock.left[i]! > 0.4 && rock.isOpenTo(i)).sort((a, b) => Math.hypot(rock.grid.cellX(a) - 6000, rock.grid.cellY(a) - 6000) - Math.hypot(rock.grid.cellX(b) - 6000, rock.grid.cellY(b) - 6000))[0]!;
    near.ore[face(near)] = 5000;
    far.ore[face(far)] = 5000;
    far.kinds[face(far)] = ruby;
    near.finish();
    far.finish();
    run(8);
    expect(w.ctx.lodes.get("a")?.rock).toBe(near);
    ship.oreFirst = ruby;
    run(8);
    expect(w.ctx.lodes.get("a")?.rock).toBe(far);
    // And back to what there is, once it is gone.
    far.ore[face(far)] = 0;
    far.finish();
    run(8);
    expect(w.ctx.lodes.get("a")?.rock).toBe(near);
  });

  it("brings each ore home as what it is, the fine ones slower than gold", async () => {
    const { w, ship, drones, run, paid } = await miners(6);
    const jade = oreIndex("jade");
    const rock = w.addRock(6300, 6000, 100);
    const faces = [...rock.left.keys()].filter((i) => rock.left[i]! > 0.4 && rock.isOpenTo(i)).sort((a, b) => rock.grid.cellX(a) - rock.grid.cellX(b)).slice(0, 4);
    faces.forEach((i, n) => {
      rock.ore[i] = n % 2 ? 1000 : 50;
      rock.kinds[i] = n % 2 ? jade : 0;
    });
    rock.finish();
    let seen = false;
    run(40, () => (seen ||= drones.some((d) => d.cargoOre === jade && d.cargo > 0)));
    expect(seen).toBe(true);
    const fine = w.ctx.fineAccrual.get("a")!;
    expect(fine[jade]).toBeGreaterThan(8);
    expect(paid()).toBeGreaterThan(fine[jade]! * 1.5);
    payOut(w.ctx, w.state.players);
    expect(ship.jade).toBeGreaterThan(7);
    expect(ship.jade + fine[jade]!).toBeGreaterThan(8);
    expect([ship.cobalt, ship.ruby, ship.iron]).toEqual([0, 0, 0]);
  });

  it("leaves buried ore alone until ordered at it, then tunnels there and brings it home", async () => {
    const { w, ship, drones, run, paid } = await miners(5);
    const rock = withLode(w, 6450, 6000, 260, 30);
    run(6);
    expect(drones.every((d) => d.docked)).toBe(true);
    ship.focusTargetId = rockSpotId(rock.id, middle(rock));
    run(45);
    expect(paid()).toBeGreaterThan(40);
    // A tunnel, not the whole side of the rock.
    const gone = [...rock.left].filter((v, i) => v < 0.2 && Math.hypot(rock.grid.cellX(i) - rock.x, rock.grid.cellY(i) - rock.y) < 240).length;
    expect(gone).toBeLessThan(60);
    expect(drones.every((d) => d.hp > 0)).toBe(true);
    // And out again when it is used up, with the order done.
    run(150);
    expect(rock.minerals).toBe(0);
    expect(ship.focusTargetId).toBe("");
    run(8);
    expect(drones.every((d) => d.docked)).toBe(true);
  });

  it("gets to ore in a hollow around the corner", async () => {
    const { w, run, paid } = await miners(3);
    const rock = withLode(w, 6420, 6000, 240, 40);
    // An open way in from the far side.
    for (let i = 0; i < rock.left.length; i++) {
      if (rock.grid.cellX(i) > rock.x + 20 && Math.abs(rock.grid.cellY(i) - rock.y) < 50) rock.left[i] = rock.ore[i] = 0;
    }
    rock.finish();
    run(30);
    expect(paid()).toBeGreaterThan(30);
  });

  it("lets a saw cut into it", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 6000, 6000);
    w.addModule("a", "saw", 1, 0);
    const rock = w.addRock(6000 + 2 * MODULE_CELL + 200, 6000, 200, 20);
    for (let i = 0; i < 150; i++) {
      w.pushInput("a", 9000, 6000);
      w.tick();
    }
    expect(w.ctx.creditAccrual.get("a")).toBeGreaterThan(30);
    expect(rock.minerals).toBeGreaterThan(0);
    expect(ship.hp).toBeGreaterThan(0);
  });
});

describe("blasting", () => {
  it("opens stone, loses half the ore it reaches, and lets crumbs go", async () => {
    const w = await createTestWorld();
    const rock = withLode(w, 6000, 6000, 200, 40);
    const before = rock.minerals;
    w.ctx.grids.rocks.blast(6000, 5900, 90);
    expect(w.ctx.grids.rocks.isSolid(6000, 5880)).toBe(false);
    expect(rock.minerals).toBeLessThan(before);
    expect(rock.minerals).toBeGreaterThan(before * 0.5);
    expect(rock.faces().length).toBeGreaterThan(0);
    const speck = rock.grid.cellAt(6000, 5880);
    rock.left[speck] = 1;
    rock.grid.fill[speck] = 15;
    rock.crumble();
    expect(rock.grid.fill[speck]).toBe(0);
  });

  it("a cannon shell stops at a rock and breaks some off", async () => {
    const w = await createTestWorld();
    w.addPilot("a", 6000, 6000);
    w.addModule("a", "cannon", 1, 0);
    const foe = w.addPilot("b", 6400, 6000);
    const rock = w.addRock(6230, 6000, 60);
    const whole = rock.left.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 60; i++) w.tick();
    // It can't see the other ship, so it holds its fire.
    expect(w.state.projectiles.size).toBe(0);
    expect(foe.hp).toBe(foe.maxHp);
    expect(rock.left.reduce((a, b) => a + b, 0)).toBeGreaterThan(whole - 0.5);
  });
});

describe("cover", () => {
  it("keeps turrets and gunners from hitting through rock", async () => {
    for (const hidden of [true, false]) {
      const w = await createTestWorld();
      w.addPilot("a", 6000, 6000);
      w.addModule("a", "turret", 1, 0);
      const foe = w.addPilot("b", 6260, 6000);
      foe.invulnerableUntil = 0;
      if (hidden) w.addRock(6140, 6000, 60);
      for (let i = 0; i < 90; i++) w.tick();
      const hurt = foe.hp < foe.maxHp || [...w.state.modules.values()].some((m) => m.ownerId === "b" && m.hp < m.maxHp);
      expect(hurt).toBe(!hidden);
    }
  });
});

describe("what pilots are told of rocks", () => {
  it("is what they look like, never what is buried in them", async () => {
    const w = await createTestWorld();
    w.addPilot("a", 6000, 6000);
    const rock = withLode(w, 6500, 6000, 240, 40);
    const views = new RockViews(w.ctx.grids.rocks);
    let seen: RockGrid | null = null;
    let gone = false;
    const send = (type: string, message: unknown) => {
      if (type === ROCK_MESSAGES.rock) {
        const m = message as RockMessage;
        seen = new RockGrid(m.id, m.gx, m.gy, m.w, m.h);
        expect(unpackRock(seen, m.blocks)).toBe(true);
      } else if (type === ROCK_MESSAGES.blocks) unpackBlocks(seen!, (message as RockBlocksMessage).blocks);
      else if (type === ROCK_MESSAGES.gone) gone = true;
    };
    let tick = 0;
    const look = () => {
      for (let i = 0; i < 3; i++) views.update(++tick, w.state, [{ sessionId: "a", send }]);
      return seen!;
    };
    expect(look().ore.every((o) => o === 0)).toBe(true);
    expect(look().fill).toEqual(rock.grid.fill);
    w.ctx.grids.rocks.blast(6500, 5850, 110);
    look();
    expect(look().fill).toEqual(rock.grid.fill);
    expect(look().ore.some((o) => o > 0)).toBe(true);
    for (let i = 0; i < rock.ore.length; i++) if (!rock.shown[i]) expect(look().ore[i]).toBe(0);
    w.state.players.get("a")!.x = 20_000;
    look();
    expect(gone).toBe(true);
  });
});

describe("the shape of rocks", () => {
  it("stays inside its grid and holds what it was given", () => {
    for (let n = 0; n < 30; n++) {
      const rock = buildRock("k", "giant", [{ x: 5000, y: 5000, radius: 800, veins: [{ atSurface: false, blocks: 60, minerals: 6000 }, { atSurface: true, blocks: 12, minerals: 300 }] }], Math.random);
      const { w, h, fill } = rock.grid;
      expect(rock.minerals).toBeCloseTo(6300, 0);
      for (let x = 0; x < w; x++) for (const y of [0, 1, h - 2, h - 1]) expect(fill[y * w + x]! + fill[x * w + y]!).toBe(0);
      expect(rock.radius).toBeLessThan((w * ROCK_CELL) / 2);
      // What starts in the open can be worked at once.
      expect(rock.faces().length).toBeGreaterThan(0);
    }
  });

  it("shows ore only in blocks that touch open space, before and after digging", () => {
    for (const kind of ["patch", "mid", "giant"] as const) {
      const rock = makeRock("k", kind, 5000, 5000, Math.random);
      const { fill, ore, w } = rock.grid;
      const check = () => {
        let shown = 0;
        for (let i = 0; i < ore.length; i++) {
          if (ore[i] === 0) continue;
          shown++;
          const around = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1].map((d) => fill[i + d]!);
          expect(Math.min(...around)).toBeLessThanOrEqual(ROCK_OPEN);
        }
        return shown;
      };
      expect(check()).toBeGreaterThan(0);
      // Dig the open ore out: what was behind it comes to light, and no more.
      for (const i of rock.faces().slice()) rock.dig(i, 1000);
      check();
    }
  });
});

describe("the ores of a rock", () => {
  it("shows its own ore in its face, keeps the rest to itself, and is slow to give it up", () => {
    const jade = oreIndex("jade");
    for (const kind of ["mid", "giant"] as const) {
      const rock = makeRock("k", kind, 5000, 5000, Math.random, jade);
      expect(rock.fine).toBe(jade);
      expect(rock.fineLeft).toBe(kind === "mid" ? 320 : 5400);
      const shown = [...rock.grid.kind.keys()].filter((i) => rock.grid.ore[i]! > 0 && rock.grid.kind[i] === jade);
      expect(shown.length).toBeGreaterThan(0);
      // Nothing is told of ore that nobody has uncovered, not even which it is.
      for (let i = 0; i < rock.ore.length; i++) if (!rock.shown[i]) expect(rock.block(i) >> 8).toBe(0);
      expect(rock.kinds.filter((k) => k === jade).length).toBeGreaterThan(shown.length);
      const gold = rock.faces().find((i) => rock.kinds[i] === 0)!;
      expect(rock.dig(shown[0]!, 1)).toBeLessThan(rock.dig(gold, 1) * 0.7);
      expect(rock.fineLeft).toBeLessThan(kind === "mid" ? 320 : 5400);
    }
    expect(makeRock("k", "patch", 5000, 5000, Math.random, jade).fine).toBe(0);
  });

  it("deals all four out evenly, each within reach of anywhere", () => {
    const rocks = new Rocks();
    const field = new RockField(rocks);
    field.fill();
    const fine = FINE_ORES.map(oreIndex);
    const giants = field.sites.filter((s) => s.kind === "giant");
    for (const ore of fine) expect(giants.filter((s) => s.rock.fine === ore).length).toBe(giants.length / 4);
    expect(field.sites.filter((s) => s.kind === "patch").every((s) => s.rock.fine === 0)).toBe(true);
    // From any rock, the nearest of the ore that is farthest to go for.
    const far = field.sites.map((from) => Math.max(...fine.map((ore) => Math.min(...field.sites.filter((s) => s.rock.fine === ore).map((s) => Math.hypot(s.x - from.x, s.y - from.y))))));
    far.sort((a, b) => a - b);
    expect(far[Math.floor(far.length / 2)]).toBeLessThan(9000);
    expect(far[Math.floor(far.length * 0.95)]).toBeLessThan(16_000);
  });

  it("is replaced once its own ore is gone, by one with the same", () => {
    const rocks = new Rocks();
    const field = new RockField(rocks);
    field.fill();
    const site = field.sites.find((s) => s.kind === "mid")!;
    const { rock } = site;
    for (let i = 0; i < rock.ore.length; i++) if (rock.kinds[i] !== 0 && rock.ore[i]! > 0) rock.dig(i, 10_000);
    expect(rock.fineLeft).toBe(0);
    expect(rock.minerals).toBeGreaterThan(100);
    const before = field.sites.filter((s) => s.rock.fine === rock.fine).length;
    field.update(0, 0, [], () => true);
    field.update(0, 200_000, [], () => true);
    expect(rocks.byId.has(rock.id)).toBe(false);
    expect(field.sites.filter((s) => s.rock.fine === rock.fine).length).toBe(before);
  });
});
