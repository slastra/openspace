import { describe, expect, it } from "vitest";
import {
  type GameEvent,
  MODULE_KIND_META,
  type Player,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  cellProblem,
  looseModules,
  hullRadius,
  hullWeight,
  LIMP_WEIGHT,
  isPirate,
} from "@openspace/shared";
import { AMBUSHER, BOSS_CORE_HP, BOSS_DRONES, NAMED_BOSSES, PIRATE_STYLES, WARDEN, counterTo, designPirate, drawnDesign } from "./pirate-designs.js";
import { type PirateCareer, Pirates } from "./pirates.js";
import { setModuleLevel } from "./building.js";
import { hullOf } from "./context.js";
import { damage, WARD_LETS } from "./damage.js";
import { armStrike } from "./strikes.js";
import { bossToughness } from "./threat.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";
import { nearestPart } from "./wreckage.js";
import { provoke } from "./grudges.js";

function hire(w: TestWorld, random = Math.random) {
  const heard: { to: string; event: GameEvent }[] = [];
  const careers: PirateCareer[] = [];
  const pirates = new Pirates(
    {
      state: w.state,
      hullOf: (id) => hullOf(w.ctx, id),
      addShip: (id, name, _color, at) => Object.assign(w.addPlayer(id, at.x, at.y), { name }) as Player,
      removeShip: (id) => void w.state.players.delete(id),
      addModule: (ship, kind, gx, gy, level) => setModuleLevel(w.addModule(ship.id, kind, gx, gy), level ?? 1),
      addDrone: (ship, kind) => void w.addUnit(ship.id, kind, ship.x, ship.y),
      queueOf: (id) => w.inputQueues.get(id),
      freeSlots: () => 10,
      stowCores: (id, count) => void w.ctx.extraCores.set(id, count),
      derelict: () => null,
      nearestPart: (shipId, to) => nearestPart(w.state, w.ctx, shipId, to),
      tell: (to, event) => heard.push({ to, event }),
      wanted: () => null,
      provoke: (pirateId, pilotId) => provoke(w.state, w.ctx, pirateId, pilotId),
      ram: () => {},
      rocksNear: (x, y, radius, each) => w.ctx.grids.asteroids.forEachInRadius(x, y, radius, each),
      strike: (strike) => armStrike(w.state, w.ctx, strike),
      ended: (career) => void careers.push(career),
    },
    random,
  );
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 30; i++) {
      pirates.update();
      w.tick();
      each?.();
    }
  };
  const roaming = () => [...w.state.players.values()].filter((p) => isPirate(p.id) && p.hp > 0);
  return { pirates, heard, run, roaming, careers };
}

/** A pilot with a ship worth fighting for, who doesn't die of it. */
function veteran(w: TestWorld, id: string, x: number, y: number) {
  const p = w.addPilot(id, x, y);
  for (const [gx, gy] of [[1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0]] as const) {
    const m = w.addModule(id, "subcore", gx, gy);
    m.hp = m.maxHp = 60_000;
  }
  p.hp = p.maxHp = 60_000;
  return p;
}

describe("the threat level", () => {
  it("goes up with every boss sunk, and down with a real ship lost", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    expect(w.state.threat).toBe(1);
    for (let level = 2; level <= 5; level++) {
      const boss = w.state.players.get(pirates.spawnBoss({ x: 26_000, y: 20_000 })!)!;
      run(0.1);
      boss.hp = 0;
      run(0.1);
      expect(w.state.threat).toBe(level);
    }
    expect(heard.filter((h) => h.event.kind === "threat")).toHaveLength(4);
    run(1.5);
    me.hp = 0;
    run(1);
    // Once, however long they stay dead.
    expect(w.state.threat).toBe(3);
  });

  it("isn't touched by a bare core dying, and starts over once everybody left", async () => {
    const w = await createTestWorld();
    const { run } = hire(w);
    const me = w.addPilot("a", 20_000, 20_000);
    w.state.threat = 7;
    run(1.5);
    me.hp = 0;
    run(1);
    expect(w.state.threat).toBe(7);
    w.state.players.delete("a");
    run(0.1);
    expect(w.state.threat).toBe(1);
  });

  it("brings packs that hunt a pilot down unprovoked, but only from level 3 and never a beginner", async () => {
    for (const [level, big, hunted] of [[1, true, false], [3, true, true], [6, false, false]] as const) {
      const w = await createTestWorld();
      const { heard, run, roaming } = hire(w);
      if (big) veteran(w, "a", 20_000, 20_000);
      else w.addPilot("a", 20_000, 20_000);
      w.state.threat = level;
      run(24);
      const raids = heard.filter((h) => h.event.kind === "hunted" && h.event.pack > 1);
      expect(raids.length > 0, `level ${level}`).toBe(hunted);
      if (hunted) {
        expect(roaming().filter((p) => p.alliance && p.foes === "a").length).toBeGreaterThan(1);
      } else expect(roaming().every((p) => p.foes === "")).toBe(true);
    }
  });
});

describe("a pack", () => {
  it("stands up for each of its own", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    veteran(w, "a", 20_000, 20_000);
    const ids = [0, 600].map((dy) => pirates.spawn(90, PIRATE_STYLES[0]!, { x: 21_200, y: 20_000 + dy })!);
    pirates.band(ids, null);
    run(1);
    expect(ids.map((id) => w.state.players.get(id)!.foes)).toEqual(["", ""]);
    provoke(w.state, w.ctx, ids[0]!, "a");
    run(1);
    expect(ids.map((id) => w.state.players.get(id)!.foes)).toEqual(["a", "a"]);
  });

  it("is shielded by its Warden for as long as that lives and is near", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    veteran(w, "a", 30_000, 30_000);
    const mate = pirates.spawn(90, PIRATE_STYLES[0]!, { x: 25_000, y: 25_000 })!;
    const warden = pirates.spawn(90, WARDEN, { x: 25_500, y: 25_000 })!;
    pirates.band([mate, warden], null);
    run(1);
    const ship = w.state.players.get(mate)!;
    expect(ship.name).not.toBe("Warden");
    expect(ship.ward).toBe(warden);
    expect(w.state.players.get(warden)!.ward).toBe("");
    const before = ship.hp;
    damage(ship, 20, undefined, w.ctx, w.state);
    expect(before - ship.hp).toBeCloseTo(20 * WARD_LETS, 0);
    w.state.players.get(warden)!.hp = 0;
    run(1);
    expect(ship.ward).toBe("");
  });
});

describe("a Warden", () => {
  it("stays behind those it shields, and rams only once they are gone", async () => {
    // Pirates circle, so what counts is where they are most of the time, and
    // over a few fights.
    const fights = 4;
    const ticks = 240;
    let behind = 0;
    let shielded = 0;
    for (let i = 0; i < fights; i++) {
      const w = await createTestWorld();
      const { pirates, heard, run } = hire(w);
      const me = veteran(w, "a", 20_000, 20_000);
      const mate = pirates.spawn(200, PIRATE_STYLES[0]!, { x: 20_900, y: 20_000 })!;
      const warden = pirates.spawn(120, WARDEN, { x: 20_900, y: 20_600 })!;
      pirates.band([mate, warden], null);
      const [a, b] = [w.state.players.get(mate)!, w.state.players.get(warden)!];
      // Neither dies of what they lose along the way.
      for (const p of [a, b]) p.hp = p.maxHp = 50_000;
      run(0.5);
      provoke(w.state, w.ctx, mate, "a");
      run(4);
      run(ticks / 30, () => {
        behind += Math.hypot(b.x - me.x, b.y - me.y) - Math.hypot(a.x - me.x, a.y - me.y);
        if (a.ward === warden) shielded++;
      });
      const rammed = () => heard.some((h) => h.event.kind === "hunted" && h.event.name === "Warden" && h.event.ramming);
      expect(rammed()).toBe(false);
      a.hp = 0;
      for (const u of [...w.state.units.values()]) if (u.ownerId === warden) w.state.units.delete(u.id);
      run(2);
      expect(rammed()).toBe(true);
    }
    expect(behind / (ticks * fights)).toBeGreaterThan(50);
    expect(shielded / (ticks * fights)).toBeGreaterThan(0.6);
  });
});

describe("an Ambusher", () => {
  it("jumps onto its prey from much farther than other pirates do", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    const id = pirates.spawn(160, AMBUSHER, { x: 22_300, y: 20_000 })!;
    const it = w.state.players.get(id)!;
    provoke(w.state, w.ctx, id, "a");
    let far = 0;
    let last = it.x;
    run(6, () => {
      far = Math.max(far, Math.abs(it.x - last));
      last = it.x;
    });
    expect(far).toBeGreaterThan(1200);
    expect(Math.hypot(it.x - me.x, it.y - me.y)).toBeLessThan(700);
  });
});

describe("pirates with more to spend", () => {
  it("still build ships that hold together", () => {
    for (const style of [...PIRATE_STYLES, AMBUSHER, WARDEN]) {
      for (const budget of [60, 200, 600, 1100]) {
        const { modules, drones } = designPirate(style, budget);
        const built: typeof modules = [];
        for (const m of modules) {
          expect(cellProblem(built, m.gx, m.gy)).toBeNull();
          built.push(m);
        }
        const supply = modules.reduce((s, m) => s + MODULE_KIND_META[m.kind]!.supplyContribution, STARTING_SUPPLY_CAP);
        expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply);
      }
    }
  });
});

describe("the named bosses", () => {
  it.each(NAMED_BOSSES.map((b) => [b.name, b] as const))("%s holds together, flies, and can field its drones", (_name, boss) => {
    const { modules, drones } = drawnDesign(boss, boss.cores);
    expect(looseModules(modules)).toEqual([]);
    expect(new Set(modules.map((m) => `${m.gx},${m.gy}`)).size).toBe(modules.length);
    for (const m of modules) expect(m.gx === 0 && m.gy === 0).toBe(false);
    expect(hullWeight(modules)).toBeLessThan(LIMP_WEIGHT);
    expect(hullRadius(modules)).toBeLessThan(420);
    const supply = modules.reduce((s, m) => s + MODULE_KIND_META[m.kind]!.supplyContribution, STARTING_SUPPLY_CAP);
    expect(drones.reduce((s, k) => s + UNIT_KIND_META[k]!.supplyCost, 0)).toBeLessThanOrEqual(supply * BOSS_DRONES);
  });

  it("come every third level, each in turn, and tougher the higher it is", async () => {
    for (const [level, name] of [[3, "Sunlance"], [6, "Hailmaker"], [9, "Broodmother"], [12, "Sunlance"], [4, "Dreadnought"]] as const) {
      const w = await createTestWorld();
      const { heard, run } = hire(w);
      w.addPilot("a", 20_000, 20_000);
      w.state.threat = level;
      run(100);
      const news = heard.map((h) => h.event).find((e) => e.kind === "boss" && e.arrived);
      if (news?.kind !== "boss") throw new Error(`no boss at level ${level}`);
      expect(news.name.startsWith(name), news.name).toBe(true);
      expect(news.named).toBe(name !== "Dreadnought");
      const spec = NAMED_BOSSES.find((b) => b.name === name);
      const ship = [...w.state.players.values()].find((p) => p.name === news.name)!;
      if (spec) expect(ship.maxHp).toBe(Math.round(spec.hp * BOSS_CORE_HP * bossToughness(level)));
    }
  });

  it("each use blows of their own on whoever attacks them", async () => {
    for (const boss of NAMED_BOSSES) {
      const w = await createTestWorld();
      const { pirates, run } = hire(w);
      veteran(w, "a", 20_000, 20_000);
      const id = pirates.spawnBoss({ x: 21_000, y: 20_000 }, boss)!;
      const before = w.state.players.get(id)!.ownedUnitCount;
      const strikes = new Set<string>();
      run(3);
      expect(w.ctx.strikes).toEqual([]);
      provoke(w.state, w.ctx, id, "a");
      // By how many it grew in one tick: a fight takes drones off it as well.
      let hatched = 0;
      let had = before;
      run(16, () => {
        for (const s of w.ctx.strikes) strikes.add(s.shape);
        const has = w.state.players.get(id)!.ownedUnitCount;
        hatched = Math.max(hatched, has - had);
        had = has;
      });
      const expected = { Sunlance: ["beam"], Hailmaker: ["blast"], Broodmother: ["blast", "beam"] }[boss.name];
      expect([...strikes], boss.name).toEqual(expected);
      expect(hatched > 5).toBe(boss.name === "Broodmother");
    }
  });
});

describe("the Broodmother", () => {
  it("sets every pirate around on whoever attacks it, and no other boss does", async () => {
    for (const boss of NAMED_BOSSES) {
      const w = await createTestWorld();
      const { pirates, heard, run } = hire(w);
      veteran(w, "a", 20_000, 20_000);
      veteran(w, "b", 20_000, 21_000);
      const id = pirates.spawnBoss({ x: 21_000, y: 20_000 }, boss)!;
      const close = [pirates.spawn(60, PIRATE_STYLES[0]!, { x: 21_000, y: 22_000 })!, pirates.spawn(60, PIRATE_STYLES[1]!, { x: 23_000, y: 20_000 })!];
      const far = pirates.spawn(60, PIRATE_STYLES[0]!, { x: 27_000, y: 20_000 })!;
      const foes = (ship: string) => w.state.players.get(ship)!.foes;
      run(1);
      expect([...close, far].map(foes)).toEqual(["", "", ""]);
      provoke(w.state, w.ctx, id, "a");
      run(1);
      const calls = boss.name === "Broodmother";
      expect(close.map(foes), boss.name).toEqual(calls ? ["a", "a"] : ["", ""]);
      expect(foes(far)).toBe("");
      run(1);
      // Said once, and not again by each of them.
      const news = heard.filter((h) => h.event.kind === "hunted" && h.event.name !== boss.name);
      expect(news).toEqual([]);
      const said = heard.filter((h) => h.event.kind === "hunted" && h.event.called);
      expect(said.map((h) => h.to)).toEqual(calls ? ["a"] : []);
    }
  });
});

describe("a named boss that is half destroyed", () => {
  it("says so once, and strikes sooner", async () => {
    for (const boss of NAMED_BOSSES) {
      const w = await createTestWorld();
      const { pirates, heard, run } = hire(w);
      veteran(w, "a", 20_000, 20_000);
      const id = pirates.spawnBoss({ x: 21_000, y: 20_000 }, boss)!;
      const ship = w.state.players.get(id)!;
      let seq = 0;
      const volleys = (seconds: number) => {
        let count = 0;
        let had = w.ctx.strikes.length;
        const together = new Set<string>();
        run(seconds, () => {
          // It holds its place: one that never steers drifts off when bumped.
          w.inputQueues.get("a")!.push({ seq: ++seq, targetX: 20_000, targetY: 20_000, charge: false, jump: false, weight: hullOf(w.ctx, "a").weight });
          if (w.ctx.strikes.length > had) {
            count++;
            together.add([...new Set(w.ctx.strikes.map((s) => s.shape))].sort().join("+"));
          }
          had = w.ctx.strikes.length;
        });
        return { count, together };
      };
      provoke(w.state, w.ctx, id, "a");
      const calm = volleys(24);
      expect(heard.filter((h) => h.event.kind === "fury")).toEqual([]);
      ship.maxHp = 1_000_000;
      ship.hp = 400_000;
      provoke(w.state, w.ctx, id, "a");
      const furious = volleys(24);
      expect(heard.filter((h) => h.event.kind === "fury").map((h) => h.to)).toEqual(["a"]);
      expect(furious.count, boss.name).toBeGreaterThan(calm.count);
      expect(furious.together.has("beam+blast")).toBe(boss.name === "Broodmother");
      expect(calm.together.has("beam+blast")).toBe(false);
    }
  });
});

describe("a strike", () => {
  async function scene() {
    const w = await createTestWorld();
    const boss = w.addPlayer("pirate:1", 20_000, 20_000);
    const me = w.addPilot("a", 20_800, 20_000);
    const other = w.addPilot("b", 20_800, 20_010 + 400);
    provoke(w.state, w.ctx, boss.id, "a");
    w.tick();
    return { w, boss, me, other };
  }
  const beam = { ownerId: "pirate:1", shape: "beam", x: 20_000, y: 20_000, radius: 40, angle: 0, length: 1500, damage: 100 } as const;

  it("lands on what its beam crosses when its time comes, and not before", async () => {
    const { w, me, other } = await scene();
    armStrike(w.state, w.ctx, { ...beam, at: w.state.serverTime + 1000 });
    for (let i = 0; i < 25; i++) w.tick();
    expect(me.hp).toBe(me.maxHp);
    for (let i = 0; i < 10; i++) w.tick();
    expect(me.hp).toBeCloseTo(me.maxHp * 0.7, 0);
    expect(other.hp).toBe(other.maxHp);
  });

  it("spares whoever got out of the ring", async () => {
    const { w, me } = await scene();
    armStrike(w.state, w.ctx, { ...beam, shape: "blast", x: 20_800, y: 20_300, radius: 150, at: w.state.serverTime + 100 });
    for (let i = 0; i < 10; i++) w.tick();
    expect(me.hp).toBe(me.maxHp);
  });

  it("never comes once its boss is gone", async () => {
    const { w, me, boss } = await scene();
    armStrike(w.state, w.ctx, { ...beam, at: w.state.serverTime + 300 });
    boss.hp = 0;
    for (let i = 0; i < 15; i++) w.tick();
    expect(me.hp).toBe(me.maxHp);
  });
});

describe("a Scout", () => {
  const phases = (heard: { event: GameEvent }[]) => heard.flatMap((h) => (h.event.kind === "scout" ? [h.event.phase] : []));

  it("looks a ship over, gets away, and has the next pack built to beat it", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run, roaming, careers } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    w.state.threat = 4;
    const id = pirates.scout(me, { x: 21_900, y: 20_000 })!;
    let nearest = Infinity;
    for (let i = 0; i < 60 && !phases(heard).includes("away"); i++) {
      run(1);
      const ship = w.state.players.get(id);
      if (ship) nearest = Math.min(nearest, Math.hypot(ship.x - me.x, ship.y - me.y));
    }
    expect(phases(heard)).toEqual(["here", "away"]);
    // It came to look, and not to touch.
    expect(nearest).toBeGreaterThan(250);
    expect(nearest).toBeLessThan(900);
    expect(w.state.players.has(id)).toBe(false);
    expect(careers.find((c) => c.id === id)).toMatchObject({ style: "scout", sunk: false, fought: 0 });

    // Those that came meanwhile fill the sky: a new pack needs room.
    for (const p of roaming()) p.hp = 0;
    for (let i = 0; i < 60 && !heard.some((h) => h.event.kind === "hunted" && h.event.scouted); i++) run(1);
    expect(heard.some((h) => h.event.kind === "hunted" && h.event.scouted && h.event.pack > 1)).toBe(true);
    // The pack it was for is the last to have come.
    const pack = roaming().at(-1)!.alliance;
    const leader = roaming().find((p) => p.alliance === pack)!;
    // No drones to speak of, so drones are what they bring.
    expect([...w.state.modules.values()].some((m) => m.ownerId === leader.id && m.kind === "bay")).toBe(true);
  });

  it("keeps looking while it is shot at, and tells nobody once it is sunk", async () => {
    const w = await createTestWorld();
    const { pirates, heard, run, careers } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    w.state.threat = 4;
    const id = pirates.scout(me, { x: 21_000, y: 20_000 })!;
    for (let i = 0; i < 20 && phases(heard).length === 0; i++) run(0.5);
    const ship = w.state.players.get(id)!;
    provoke(w.state, w.ctx, id, "a");
    run(6);
    expect(Math.hypot(ship.x - me.x, ship.y - me.y)).toBeLessThan(900);
    ship.hp = 0;
    run(0.5);
    expect(phases(heard)).toEqual(["here", "sunk"]);
    expect(careers.filter((c) => c.id === id)).toMatchObject([{ sunk: true }]);
    expect(heard.some((h) => h.event.kind === "hunted")).toBe(false);
  });

  it("isn't sent for a beginner, nor before level 4", async () => {
    for (const [level, big, comes] of [[3, true, false], [4, false, false], [4, true, true]] as const) {
      const w = await createTestWorld();
      const { run, roaming } = hire(w);
      if (big) veteran(w, "a", 20_000, 20_000);
      else w.addPilot("a", 20_000, 20_000);
      w.state.threat = level;
      run(17);
      expect(roaming().some((p) => p.name === "Scout"), `level ${level}`).toBe(comes);
    }
  });

  it("asks for saws against a swarm and for drones against guns", () => {
    expect(counterTo(80, 100).modules).toContain("saw");
    expect(counterTo(5, 100).modules).toContain("bay");
  });
});

describe("how a pirate brings its guns to bear", () => {
  it("has its turrets on the side it keeps toward its prey", async () => {
    for (const budget of [180, 300, 660]) {
      const turrets = designPirate(PIRATE_STYLES[0]!, budget).modules.filter((m) => m.kind === "turret");
      expect(turrets.filter((m) => m.gy > 0).length, `budget ${budget}`).toBeGreaterThan(turrets.length / 2);
    }
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    const id = pirates.spawn(200, PIRATE_STYLES[0]!, { x: 20_600, y: 20_000 })!;
    provoke(w.state, w.ctx, id, "a");
    let starboard = 0;
    run(3);
    run(12, () => {
      const p = w.state.players.get(id)!;
      me.x = 20_000;
      const bearing = Math.atan2(me.y - p.y, me.x - p.x) - p.rotation;
      if (Math.sin(bearing) > 0) starboard++;
    });
    expect(starboard / 360).toBeGreaterThan(0.7);
  });

  it("holds its bow on its prey within reach of its cannons", async () => {
    const w = await createTestWorld();
    const { pirates, run } = hire(w);
    const me = veteran(w, "a", 20_000, 20_000);
    const id = pirates.spawn(120, PIRATE_STYLES[3]!, { x: 21_000, y: 20_000 })!;
    provoke(w.state, w.ctx, id, "a");
    let aimed = 0;
    run(15, () => {
      const p = w.state.players.get(id)!;
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      const off = Math.cos(Math.atan2(me.y - p.y, me.x - p.x) - p.rotation);
      if (d < 640 && off > Math.cos(0.3)) aimed++;
    });
    // A run straight through would give it about a second.
    expect(aimed / 30).toBeGreaterThan(4);
  });
});

describe("a pack's arrival", () => {
  it("builds no more than one ship a tick, and sets off together", async () => {
    const w = await createTestWorld();
    const { run, roaming } = hire(w);
    veteran(w, "a", 20_000, 20_000);
    w.state.threat = 9;
    let had = 0;
    let most = 0;
    // A Scout comes first, and packs after it.
    run(35, () => {
      const now = roaming().length;
      most = Math.max(most, now - had);
      had = now;
    });
    expect(most).toBe(1);
    const banded = roaming().filter((p) => p.alliance);
    expect(banded.some((p) => banded.filter((q) => q.alliance === p.alliance).length > 1)).toBe(true);
  });
});
