import { upgradeCore, useCore } from "./building.js";
import { hullOf } from "./context.js";
import { describe, expect, it } from "vitest";
import { shortestAngleDelta, CORE_LEVEL_HP, CORE_ORE_AMOUNT, CORE_RESEARCH_SECONDS, TICK_RATE_HZ, moduleOre, addOre, coreOre, ENGINE_CARRIES, LIGHTEST_WEIGHT, LIGHT_MASS, OVERLOAD_WEIGHT, CORE_DROP_WORTH, CORE_HEAL, CORE_TYPES, type CoreType, MODULE_KIND_META, UNIT_KIND_META, coreBonus, hullWeight, MODULE_CELL, type Player, cellToWorld, wreckageHalfSize } from "@openspace/shared";
import { type TestWorld, createTestWorld } from "./testWorld.js";
import { ContactProbe } from "./contact-probe.js";
import { createTelemetry } from "./telemetry.js";

const ARM = [1, 2, 3];

describe("ships in contact", () => {
  it("don't twitch back and forth while they push on each other and steer", async () => {
    const w = await createTestWorld();
    const a = w.addPilot("a", 6000, 6000);
    const b = w.addPilot("b", 6000, 6150);
    for (const p of [a, b]) {
      p.invulnerableUntil = 1e12;
      for (const gx of [-1, 0, 1, 2]) for (const gy of [-1, 0, 1]) if (gx || gy) w.addModule(p.id, "armor", gx, gy);
    }
    // How often a ship's turn changes direction: steady steering does not, a shoved one does.
    const flips = { a: 0, b: 0 };
    const way = { a: 0, b: 0 };
    const was = { a: a.rotation, b: b.rotation };
    for (let t = 0; t < 360; t++) {
      // Each steers at a point that circles the other, straight through it.
      w.pushInput("a", b.x + Math.cos(t / 40) * 300, b.y + Math.sin(t / 40) * 300);
      w.pushInput("b", a.x + Math.cos(-t / 40) * 200, a.y + Math.sin(-t / 40) * 200);
      w.tick();
      for (const [k, p] of [["a", a], ["b", b]] as const) {
        const now = Math.sign(shortestAngleDelta(was[k], p.rotation));
        if (now && way[k] && now !== way[k]) flips[k]++;
        if (now) way[k] = now;
        was[k] = p.rotation;
      }
    }
    // It was 12 when a ship turned freely through its neighbor and was shoved back out.
    expect(flips.a + flips.b).toBeLessThanOrEqual(5);
  });

  it("don't swing around in one go after pressing on each other, steering hard from side to side", async () => {
    const lines: { kind: string; rows?: number[][] }[] = [];
    const w = await createTestWorld();
    w.ctx.probe = new ContactProbe(createTelemetry({ write: (line) => void lines.push(JSON.parse(line)) }), (id) => ({ name: id, hull: hullOf(w.ctx, id).modules }));
    const a = w.addPilot("a", 6000, 6000);
    const b = w.addPilot("b", 6000, 6260);
    for (const p of [a, b]) p.invulnerableUntil = 1e12;
    // A light ship that turns fast, and a far heavier one that sits still, like the derelict.
    for (const gx of [-1, 0, 1]) for (const gy of [-2, -1, 0, 1, 2]) if (gx || gy) w.addModule("a", "hull", gx, gy);
    for (let gx = -4; gx <= 4; gx++) for (let gy = -2; gy <= 2; gy++) if (gx || gy) w.addModule("b", "armor", gx, gy);
    for (let t = 0; t < 300; t++) {
      // Into it, with the aim thrown far to one side and then the other.
      const side = Math.floor(t / 7) % 2 ? 1 : -1;
      w.pushInput("a", b.x + side * 300, b.y);
      w.pushInput("b", b.x, b.y);
      w.tick();
      w.ctx.probe.endTick(w.ctx.tickIndex);
    }
    // The last five seconds, tick by tick: [tick, x, y, rotation, the rotation asked for, ...].
    expect(w.ctx.probe.mark("a", w.ctx.tickIndex)).toBe(1);
    const rows = lines.find((l) => l.kind === "contact-trace")!.rows!;
    let held = 0;
    let sudden = 0;
    let before = 0;
    rows.forEach((row, i) => {
      if (row[3] !== row[4]) held++;
      if (i === 0) return;
      const turn = Math.abs(shortestAngleDelta(rows[i - 1]![3]!, row[3]!));
      if (i > 1) sudden = Math.max(sudden, turn - before);
      before = turn;
    });
    expect(held).toBeGreaterThan(10);
    // Faster only bit by bit, as they part. A held turn used to be let go all at once: 0.46 more in one tick.
    expect(sudden).toBeLessThan(0.15);
  });

  it("don't stay inside each other when they turn", async () => {
    const w = await createTestWorld();
    const a = w.addPilot("a", 6000, 6000);
    const b = w.addPilot("b", 6000, 6070);
    for (const p of [a, b]) {
      p.invulnerableUntil = 1e12;
      for (const i of ARM) w.addModule(p.id, "armor", i, 0);
    }
    const cells = (p: typeof a) => [p, ...ARM.map((i) => cellToWorld(p, i, 0))];
    let overlapping = 0;
    for (let t = 0; t < 90; t++) {
      // Each turns its long arm across the other.
      w.pushInput("a", a.x, a.y + 500);
      w.pushInput("b", b.x, b.y - 500);
      w.tick();
      let deepest = 0;
      for (const p of cells(a)) {
        for (const q of cells(b)) deepest = Math.max(deepest, MODULE_CELL - Math.hypot(p.x - q.x, p.y - q.y));
      }
      if (deepest > 2) overlapping++;
    }
    // A long arm can swing over a cell within one tick, but is pushed out right away.
    expect(overlapping).toBeLessThanOrEqual(3);
  });
});

const BLOCK = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Health of a whole ship, modules included. */
function health(w: TestWorld, p: Player): number {
  let hp = p.hp;
  for (const m of w.state.modules.values()) if (m.ownerId === p.id) hp += m.hp;
  return hp;
}

async function facing(offset: number, ids: [string, string] = ["a", "b"]) {
  const w = await createTestWorld();
  const a = w.addPilot(ids[0], 5700, 6000);
  const b = w.addPilot(ids[1], 6300, 6000 + offset);
  b.rotation = Math.PI;
  for (const p of [a, b]) for (const [gx, gy] of BLOCK) w.addModule(p.id, "armor", gx, gy);
  const fly = (ticks: number, each?: () => void) => {
    for (let t = 0; t < ticks; t++) {
      w.pushInput(a.id, 12_000, 6000);
      w.pushInput(b.id, 0, 6000 + offset);
      w.tick();
      each?.();
    }
  };
  return { w, a, b, fly };
}

describe("ships crashing", () => {
  it("hurts both once, throws them apart, and then they only shove", async () => {
    const { w, a, b, fly } = await facing(0);
    const before = [health(w, a), health(w, b)];
    let apart = 0;
    fly(60, () => {
      if (a.crashCount > 0) apart = Math.max(apart, b.x - a.x);
    });
    expect(a.crashCount).toBe(1);
    expect(b.crashCount).toBe(1);
    expect(before[0]! - health(w, a)).toBeGreaterThan(30);
    expect(before[1]! - health(w, b)).toBeGreaterThan(30);
    expect(apart).toBeGreaterThan(3 * MODULE_CELL + 20); // they bounced
    const after = health(w, a);
    fly(120);
    expect(a.crashCount).toBe(1);
    expect(health(w, a)).toBe(after);
  });

  it("scraping past does no more than a crash would", async () => {
    // Used to cost each of these about 350: every cell that slid past another hit it.
    const { w, a, b, fly } = await facing(3 * MODULE_CELL - 3);
    const before = health(w, a);
    fly(120);
    expect(a.x).toBeGreaterThan(b.x); // got past
    expect(before - health(w, a)).toBeLessThan(70);
  });

  it("interlocked hulls rest instead of rattling", async () => {
    const { a, fly } = await facing(60);
    fly(90);
    let last = a.y;
    let moved = 0;
    fly(30, () => {
      moved = Math.max(moved, Math.abs(a.y - last));
      last = a.y;
    });
    expect(moved).toBeLessThan(0.7); // was 3 every tick
  });

  it("the lighter ship comes off worse", async () => {
    const w = await createTestWorld();
    const big = w.addPilot("a", 5700, 6000);
    const small = w.addPilot("b", 6100, 6000);
    for (const [gx, gy] of BLOCK) w.addModule("a", "armor", gx, gy);
    const before = [health(w, big), health(w, small)];
    for (let t = 0; t < 40; t++) {
      w.pushInput("a", 12_000, 6000);
      w.pushInput("b", 0, 6000);
      w.tick();
    }
    expect(before[1]! - health(w, small)).toBeGreaterThan(2 * (before[0]! - health(w, big)));
  });

  it("pirates bump each other without damage", async () => {
    const { w, a, fly } = await facing(0, ["pirate:1", "pirate:2"]);
    const before = health(w, a);
    fly(60);
    expect(a.crashCount).toBe(1);
    expect(health(w, a)).toBe(before);
  });

  it("an armored bow gives more than it takes", async () => {
    const w = await createTestWorld();
    const ram = w.addPilot("a", 5700, 6000);
    const soft = w.addPilot("b", 6300, 6000);
    soft.rotation = Math.PI;
    w.addModule("a", "armor", 1, 0);
    w.addModule("b", "hull", 1, 0);
    const before = [health(w, ram), health(w, soft)];
    for (let t = 0; t < 45; t++) {
      w.pushInput("a", 12_000, 6000);
      w.pushInput("b", soft.x, soft.y); // parked: head-on, its hull breaks and hides the rest
      w.tick();
    }
    const [took, dealt] = [before[0]! - health(w, ram), before[1]! - health(w, soft)];
    expect(took).toBeGreaterThan(5);
    // All of it, in fact: the hull it hit broke.
    expect(dealt).toBeGreaterThan(1.5 * took);
  });

  it("a saw on the bow takes nothing, and is no ram", async () => {
    const hits = async (bow: string) => {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 5700, 6000);
      const other = w.addPilot("b", 6300, 6000);
      other.rotation = Math.PI;
      const front = w.addModule("a", bow, 1, 0);
      front.facing = 1; // blade to the side: only the crash is of interest here
      w.addModule("b", "armor", 1, 0);
      const before = [health(w, ship), health(w, other)];
      for (let t = 0; t < 90; t++) {
        w.pushInput("a", 12_000, 6000);
        w.pushInput("b", other.x, other.y);
        w.tick();
        if (ship.crashCount > 0) break;
      }
      return { took: before[0]! - health(w, ship), dealt: before[1]! - health(w, other), front };
    };
    const hull = await hits("hull");
    const saw = await hits("saw");
    expect(hull.took).toBeGreaterThan(5);
    expect(saw.took).toBe(0);
    expect(saw.front.hp).toBe(saw.front.maxHp);
    expect(saw.dealt).toBeGreaterThan(0);
    expect(saw.dealt).toBeLessThan(hull.dealt * 0.7);
  });
});

describe("ships and rocks", () => {
  async function flyAt(rockY: number, ticks: number) {
    const w = await createTestWorld();
    const a = w.addPilot("a", 6000, 6000);
    for (const [gx, gy] of BLOCK) w.addModule("a", "armor", gx, gy);
    w.addRock(6400, rockY, 60);
    const before = health(w, a);
    for (let t = 0; t < ticks; t++) {
      w.pushInput("a", 12_000, 6000);
      w.tick();
    }
    return { a, lost: before - health(w, a) };
  }

  it("one knock for flying straight into one, however long it stays there", async () => {
    const { a, lost } = await flyAt(6001, 200);
    expect(a.crashCount).toBe(1);
    expect(lost).toBeGreaterThan(2);
    expect(lost).toBeLessThan(25);
  });

  it("says so when the knock is the end of a ship", async () => {
    const w = await createTestWorld();
    const a = w.addPilot("a", 6000, 6000);
    a.hp = 1;
    w.addRock(6400, 6001, 60);
    let told: unknown;
    for (let t = 0; t < 200 && !told; t++) {
      w.pushInput("a", 12_000, 6000);
      w.tick();
      told = w.ctx.pendingEvents.map((e) => e.event).find((e) => e.kind === "kill");
    }
    expect(told).toMatchObject({ victimId: "a", killerName: "", byRock: true });
    expect(w.ctx.rockDeaths.size).toBe(0);
  });

  it("nothing for sliding past", async () => {
    const { a, lost } = await flyAt(6000 + 60 + 1.5 * MODULE_CELL - 4, 150);
    expect(a.x).toBeGreaterThan(6500);
    expect(lost).toBe(0);
  });
});

describe("a ship with a sub core", () => {
  it("loses what hung on it, and dents what was beside it", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 6000, 6000);
    const inner = [w.addModule("a", "hull", 1, 0), w.addModule("a", "hull", 2, 0)];
    const core = w.addModule("a", "subcore", 3, 0);
    w.addModule("a", "hull", 4, 0);
    w.addModule("a", "armor", 5, 0);
    w.tick();
    expect(w.state.modules.size).toBe(5);
    core.hp = 0;
    w.tick();
    expect([...w.state.modules.values()]).toEqual(inner);
    expect(inner[0]!.hp).toBe(inner[0]!.maxHp);
    expect(inner[1]!.hp).toBeLessThan(inner[1]!.maxHp);
    expect(ship.hp).toBe(ship.maxHp);
    expect(w.state.wreckages.size).toBe(1);
  });
});

describe("captured cores", () => {
  async function killed(id: string, by?: string) {
    const w = await createTestWorld();
    const ship = w.addPlayer(id, 6000, 6000);
    ship.invested = CORE_DROP_WORTH;
    const me = w.addPlayer("a", 9000, 6000);
    if (by) w.ctx.lastAttackerByVictim.set(id, by);
    const sink = () => {
      ship.hp = 0;
      w.tick();
    };
    /** Fly over what is left of it. */
    const claim = () => {
      w.bodyRefs.get("a")!.body.setTranslation({ x: 6000, y: 6000 }, true);
      me.x = 6000;
      w.tick();
    };
    const wreck = () => [...w.state.wreckages.values()][0];
    return { w, ship, me, sink, claim, wreck };
  }

  it("leave their ore in the wreck, for whoever takes it", async () => {
    const { ship, me, sink, claim, wreck } = await killed("b", "a");
    ship.ruby = 40;
    ship.iron = 7;
    sink();
    expect([wreck()!.ruby, wreck()!.iron, ship.ruby]).toEqual([40, 7, 0]);
    claim();
    expect([me.jade, me.cobalt, me.ruby, me.iron]).toEqual([0, 0, 40, 7]);
  });

  it("are as big as all that is in them, ore as well as gold", async () => {
    const size = async (iron: number) => {
      const { ship, sink, wreck } = await killed("pirate:1", "a");
      ship.credits = 20;
      ship.iron = iron;
      sink();
      return [wreck()!.halfSize, wreck()!.credits] as const;
    };
    const [bare, gold] = await size(0);
    const [laden] = await size(60);
    expect(laden).toBeGreaterThan(bare);
    expect(laden).toBe(wreckageHalfSize(gold + 60));
  });

  it("come from pilots someone killed, not from crashes or ordinary pirates", async () => {
    for (const [id, by, core] of [["b", "a", true], ["b", undefined, false], ["pirate:1", "a", false]] as const) {
      const { sink, wreck } = await killed(id, by);
      sink();
      expect(wreck()?.core ?? false).toBe(core);
    }
  });

  it("don't come from a bare ship", async () => {
    const { ship, sink, wreck } = await killed("b", "a");
    ship.invested = CORE_DROP_WORTH - 1;
    sink();
    expect(wreck()?.core ?? false).toBe(false);
  });

  it("go to whoever claims the wreck, one at a time", async () => {
    const { me, ship, sink, claim, wreck } = await killed("b", "a");
    ship.credits = 40;
    me.hasCore = true;
    sink();
    claim();
    expect(me.credits).toBe(40);
    expect(wreck()?.core).toBe(true); // no room for a second
    me.hasCore = false;
    claim();
    expect(me.hasCore).toBe(true);
    expect(wreck()).toBeUndefined();
  });

  it("are dropped again by a ship that had one aboard", async () => {
    const { ship, sink, wreck } = await killed("pirate:1");
    ship.hasCore = true;
    sink();
    expect(wreck()?.core).toBe(true);
    expect(ship.hasCore).toBe(false);
  });

  it("heal the ship by a set amount, and are kept when nothing is hurt", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 6000, 6000);
    const armor = w.addModule("a", "armor", 1, 0);
    w.tick();
    expect(useCore(w.state, w.ctx, "a")).toBe(false);
    ship.hasCore = true;
    expect(useCore(w.state, w.ctx, "a")).toBe(false);
    expect(ship.hasCore).toBe(true);
    ship.hp = 20;
    armor.hp = 5;
    expect(useCore(w.state, w.ctx, "a")).toBe(true);
    expect([ship.hp, armor.hp, ship.hasCore]).toEqual([ship.maxHp, armor.maxHp, false]);

    // A big ship gets the same amount, shared out.
    const rest = [2, 3].map((x) => w.addModule("a", "armor", x, 0));
    for (const y of [1, -1, 2, -2]) rest.push(w.addModule("a", "armor", 0, y));
    w.tick();
    ship.hasCore = true;
    for (const m of rest) m.hp = 40;
    useCore(w.state, w.ctx, "a");
    expect(rest.reduce((sum, m) => sum + m.hp - 40, 0)).toBeCloseTo(CORE_HEAL, -1);
  });
});

describe("core types", () => {
  /** A ship with a sub core of this type and level at 2,0. */
  /** Long enough for a level that is on its way to come. */
  const research = (w: TestWorld) => {
    for (let i = 0; i <= CORE_RESEARCH_SECONDS * TICK_RATE_HZ; i++) w.tick();
  };

  async function withCore(type: CoreType, level: number) {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 6000, 6000);
    w.addModule("a", "hull", 1, 0);
    const core = w.addModule("a", "subcore", 2, 0);
    Object.assign(core, { core: type, level });
    w.tick();
    return { w, ship, core };
  }

  it("give more with each level, up to the last, and need a broken core for it", async () => {
    for (const type of CORE_TYPES) {
      const { w, ship, core } = await withCore(type, 1);
      const seen = [coreBonus([core], type)];
      expect(upgradeCore(w.state, "a", core.id)).toBe(false);
      addOre(ship, coreOre(type)!, 1000);
      expect(upgradeCore(w.state, "a", core.id)).toBe(false);
      for (let i = 0; i < 3; i++) {
        ship.hasCore = true;
        upgradeCore(w.state, "a", core.id);
        research(w);
        seen.push(coreBonus([core], type));
      }
      expect(core.level).toBe(3);
      expect(ship.hasCore).toBe(true); // the one too many is kept
      expect(ship[coreOre(type)!]).toBe(1000 - 2 * CORE_ORE_AMOUNT);
      expect(seen[1]).toBeGreaterThan(seen[0]!);
      expect(seen[2]).toBeGreaterThan(seen[1]!);
      expect(seen[3]).toBe(seen[2]);
    }
  });

  it("take their own ore for each level, and keep the broken core without it", async () => {
    const { w, ship, core } = await withCore("fury", 1);
    ship.hasCore = true;
    ship.iron = 5000;
    ship.ruby = CORE_ORE_AMOUNT - 1;
    expect(upgradeCore(w.state, "a", core.id)).toBe(false);
    expect(ship.hasCore).toBe(true);
    expect(core.level).toBe(1);
    ship.ruby = CORE_ORE_AMOUNT;
    expect(upgradeCore(w.state, "a", core.id)).toBe(true);
    expect([ship.ruby, ship.iron, ship.hasCore, core.level]).toEqual([0, 5000, false, 1]);
    // The ore it took is part of what it is worth while the level is on its way.
    expect(moduleOre(core)).toEqual({ ore: "ruby", amount: CORE_ORE_AMOUNT * 2 });
    research(w);
    expect([core.level, core.maxHp]).toEqual([2, MODULE_KIND_META.subcore!.hp + CORE_LEVEL_HP]);
    expect(moduleOre(core)).toEqual({ ore: "ruby", amount: CORE_ORE_AMOUNT * 2 });
  });

  it("cover modules farther out with each level", async () => {
    const { w, ship, core } = await withCore("bastion", 1);
    const far = { gx: 5, gy: 0 }; // 3 from the core at 2,0
    expect(coreBonus([core], "bastion", far)).toBe(0);
    ship.hasCore = true;
    ship.cobalt = CORE_ORE_AMOUNT;
    expect(upgradeCore(w.state, "a", core.id)).toBe(true);
    research(w);
    expect(coreBonus([core], "bastion", far)).toBeGreaterThan(0);
    // And it holds what is built out there.
    for (let gx = 3; gx <= 5; gx++) w.addModule("a", "hull", gx, 0);
    w.tick();
    expect(w.state.modules.size).toBe(5);
  });

  it("do nothing until built, and start at level 1", async () => {
    const { w, core } = await withCore("fury", 0);
    core.completesAt = w.state.serverTime + 100;
    expect(coreBonus([core], "fury")).toBe(0);
    for (let i = 0; i < 6; i++) w.tick();
    expect(core.level).toBe(1);
  });

  it("don't add up, and only reach their own circle", async () => {
    const at = (gx: number, level: number) => ({ gx, gy: 0, core: "bastion", level });
    expect(coreBonus([at(0, 1), at(1, 3), at(2, 1)], "bastion", { gx: 1, gy: 0 })).toBe(coreBonus([at(1, 3)], "bastion"));
    expect(coreBonus([at(0, 1)], "bastion", { gx: 3, gy: 0 })).toBe(0);
    expect(coreBonus([at(0, 3)], "fury", { gx: 0, gy: 0 })).toBe(0);
  });

  it("Bastion takes a share of the damage near it", async () => {
    const lost = async (level: number) => {
      const { w } = await withCore("bastion", level);
      const armor = w.addModule("a", "armor", 3, 0);
      w.addPlayer("b", 6300, 6000);
      w.addModule("b", "turret", -1, 0);
      for (let i = 0; i < 60; i++) w.tick();
      return armor.maxHp - armor.hp;
    };
    const [bare, third] = await Promise.all([lost(0), lost(3)]);
    expect(bare).toBeGreaterThan(0);
    expect(third).toBeCloseTo(bare! * 0.8, 1);
  });

  it("Fury makes the guns near it fire more often", async () => {
    const shots = async (level: number) => {
      const { w } = await withCore("fury", level);
      const gun = w.addModule("a", "turret", 3, 0);
      const foe = w.addPlayer("b", 6350, 6000);
      for (let i = 0; i < 600; i++) {
        foe.hp = foe.maxHp;
        w.tick();
      }
      return gun.fireCount;
    };
    const [plain, third] = await Promise.all([shots(0), shots(3)]);
    expect(third! / plain!).toBeGreaterThan(1.1);
    expect(third! / plain!).toBeLessThan(1.25);
  });

  it("Rift makes the whole ship lighter", async () => {
    const { w, core } = await withCore("rift", 3);
    for (const y of [1, -1]) w.addModule("a", "armor", 0, y);
    for (const x of [-2, -3]) w.addModule("a", "armor", x, 0);
    w.addModule("a", "engine", -1, 0);
    const built = [...w.state.modules.values()];
    const mass = built.reduce((sum, m) => sum + MODULE_KIND_META[m.kind]!.weight, 0);
    const light = (m: number) => Math.max(0, 1 - m / LIGHT_MASS) * LIGHTEST_WEIGHT;
    expect(hullWeight(built)).toBeCloseTo((mass * 0.65 - ENGINE_CARRIES) * OVERLOAD_WEIGHT + light(mass * 0.65));
    core.level = 0;
    expect(hullWeight(built)).toBeCloseTo((mass - ENGINE_CARRIES) * OVERLOAD_WEIGHT + light(mass));
  });

  it("Harvest gets more out of the same rock", async () => {
    const mined = async (level: number) => {
      const { w } = await withCore("harvest", level);
      const rock = w.addRock(6000, 6200, 60, 50);
      const before = rock.minerals;
      const miner = w.addUnit("a", "miner", 6000, 6200 - 60 - UNIT_KIND_META.miner!.contactRadius);
      for (let i = 0; i < 300; i++) w.tick();
      expect(miner.hp).toBeGreaterThan(0);
      return (w.state.players.get("a")!.credits + (w.ctx.creditAccrual.get("a") ?? 0)) / (before - rock.minerals - miner.hold);
    };
    const [plain, third] = await Promise.all([mined(0), mined(3)]);
    expect(third! / plain!).toBeCloseTo(1.5, 1);
  });

  it("leave a broken core when an upgraded one is destroyed", async () => {
    for (const [level, drops] of [[1, false], [2, true]] as const) {
      const { w, ship, core } = await withCore("fury", level);
      core.hp = 0;
      w.tick();
      expect([...w.state.wreckages.values()].some((x) => x.core)).toBe(drops);
      expect(ship.hp).toBeGreaterThan(0);
    }
  });
});
