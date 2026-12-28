import { describe, expect, it } from "vitest";
import {
  DERELICT_CORE_MINERALS,
  DERELICT_PARTS,
  DERELICT_WORTH,
  type DerelictEvent,
  CREDITS_PER_ASTEROID_HP,
  type Player,
  SALVAGE_RADIUS,
  derelictMinerals,
  severedModules,
} from "@openspace/shared";
import { DERELICT_RADIUS, Derelict } from "./derelict.js";
import { removeModule } from "./building.js";
import { hullOf } from "./context.js";
import { createTestWorld } from "./testWorld.js";
import { dropWreckage } from "./wreckage.js";

async function setUp() {
  const w = await createTestWorld();
  const heard: DerelictEvent[] = [];
  const derelict = new Derelict({
    state: w.state,
    takeLostParts: () => w.ctx.lostParts.splice(0),
    isClear: () => true,
    addDerelict: (id, x, y) => w.addDerelict(id, x, y),
    removeModules: (id) => {
      for (const m of [...w.state.modules.values()]) {
        if (m.ownerId === id) removeModule(w.state, m, w.bodyRefs, w.phys, w.ctx);
      }
    },
    removeShip: (id) => void w.state.players.delete(id),
    addSalvage: (x, y, minerals) =>
      Object.assign(w.addAsteroid(x, y, SALVAGE_RADIUS, minerals / CREDITS_PER_ASTEROID_HP), { salvage: true }),
    dropCore: (s) => void dropWreckage(w.state, w.ctx, s, s.x, s.y, 0, 0, true),
    announce: (e) => void heard.push(e),
  });
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 30; i++) {
      derelict.update();
      w.tick();
    }
  };
  const partsOf = (ship: Player) => [...w.state.modules.values()].filter((m) => m.ownerId === ship.id);
  const salvage = () => {
    let sum = 0;
    for (const a of w.state.asteroids.values()) if (a.salvage) sum += a.hp * CREDITS_PER_ASTEROID_HP;
    return sum;
  };
  return { w, derelict, heard, run, partsOf, salvage };
}

describe("the derelict", () => {
  it("hangs together, and is massive", () => {
    expect(severedModules(DERELICT_PARTS)).toEqual([]);
    expect(DERELICT_PARTS.length).toBeGreaterThan(150);
  });

  it("turns up away from everyone, once there are pilots, and stays until its core is broken", async () => {
    const { w, derelict, heard, run } = await setUp();
    run(80);
    expect(derelict.ship).toBeNull();
    const pilots = [w.addPlayer("a", 6000, 6000), w.addPlayer("b", 9000, 6000)];
    run(77);
    const at = derelict.ship!;
    for (const p of pilots) expect(Math.hypot(p.x - at.x, p.y - at.y)).toBeGreaterThan(1600);
    expect(heard[0]).toMatchObject({ phase: "here", fresh: true, left: DERELICT_WORTH });
    run(900);
    expect(derelict.ship).toBe(at);
    expect(heard.at(-1)).toMatchObject({ phase: "here", left: DERELICT_WORTH });
    at.hp = 0;
    run(3);
    expect(derelict.ship).toBeNull();
    expect(w.state.players.has(at.id)).toBe(false);
    run(100);
    expect(derelict.ship!.id).not.toBe(at.id); // and then another comes
  });

  it("is only shot at on orders, and then all the way through", async () => {
    const { w, derelict, run, partsOf, salvage } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPlayer("a", 6000, 6000 + DERELICT_RADIUS - 60);
    for (const x of [-1, 1, 2]) w.addModule("a", "turret", x, 0);
    run(4);
    expect(partsOf(wreck).every((m) => m.hp === m.maxHp)).toBe(true);
    const first = partsOf(wreck).sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y))[0]!;
    me.focusTargetId = first.id;
    run(25);
    expect(partsOf(wreck).length).toBeLessThan(DERELICT_PARTS.length - 4);
    expect(w.state.modules.get(me.focusTargetId)?.ownerId).toBe(wreck.id); // on to the next by itself
    expect(salvage()).toBeGreaterThan(0);
    expect(me.credits).toBe(0); // shooting alone pays nothing
    expect([...w.state.wreckages.values()]).toEqual([]);
  });

  it("is cut by a saw held against it, with no orders", async () => {
    const { w, derelict, run, partsOf } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const outer = partsOf(wreck).sort((p, q) => p.x - q.x)[0]!;
    w.addPlayer("a", outer.x - 72, outer.y);
    w.addModule("a", "saw", 1, 0);
    run(6);
    expect(w.state.modules.has(outer.id)).toBe(false);
  });

  it("is left alone by a saw that has an enemy in its blade", async () => {
    const { w, derelict, run, partsOf } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const outer = partsOf(wreck).sort((p, q) => p.x - q.x)[0]!;
    w.addPlayer("a", outer.x - 72, outer.y);
    w.addModule("a", "saw", 1, 0);
    const foe = w.addPlayer("b", outer.x - 22, outer.y - 30);
    foe.invulnerableUntil = 0;
    run(0.5);
    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(outer.hp).toBe(outer.maxHp);
  });

  it("doesn't break the saw that is flown into it, which cuts its way in", async () => {
    const { w, derelict, partsOf } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPlayer("a", 6000 - DERELICT_RADIUS - 300, 6000);
    w.addModule("a", "engine", -1, 0);
    const saw = w.addModule("a", "saw", 1, 0);
    for (let i = 0; i < 12 * 30; i++) {
      w.pushInput("a", 6000, 6000);
      derelict.update();
      w.tick();
    }
    expect(saw.hp).toBe(saw.maxHp);
    expect(partsOf(wreck).length).toBeLessThan(DERELICT_PARTS.length - 4);
    expect(me.x).toBeGreaterThan(6000 - DERELICT_RADIUS); // inside where its hull was
  });

  it("gives up every mineral it had, as salvage", async () => {
    const { w, derelict, heard, run, partsOf, salvage } = await setUp();
    w.addPlayer("a", 9000, 6000);
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    for (const m of partsOf(wreck).slice(0, 60)) m.hp = 0;
    run(1);
    expect(salvage()).toBeGreaterThan(60);
    wreck.hp = 0;
    run(1);
    expect(salvage()).toBeCloseTo(DERELICT_WORTH, 3);
    expect(heard.at(-1)).toMatchObject({ phase: "over" });
    expect(DERELICT_WORTH).toBe(
      DERELICT_PARTS.reduce((sum, p) => sum + derelictMinerals(p.kind), DERELICT_CORE_MINERALS),
    );
    expect(w.ctx.killsByPlayer.size).toBe(0);
    run(160);
    expect(w.state.asteroids.size).toBe(0); // nobody came for it
  });

  it("leaves a broken core for whoever flies to it", async () => {
    const { w, derelict, run } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPilot("a", 6000, 6000 + DERELICT_RADIUS + 200);
    wreck.hp = 0;
    run(3);
    expect([...w.state.wreckages.values()].map((d) => [d.core, d.credits])).toEqual([[true, 0]]);
    expect(me.hasCore).toBe(false);
    for (let i = 0; i < 30 * 12 && !me.hasCore; i++) {
      w.pushInput("a", 6000, 6000);
      run(1 / 30);
    }
    expect(me.hasCore).toBe(true);
    expect(w.state.wreckages.size).toBe(0);
  });

  it("yields to miners only", async () => {
    const { w, derelict, run, salvage } = await setUp();
    derelict.appear({ x: 9000, y: 9000 });
    const me = w.addPilot("a", 6000, 6000);
    const chunk = Object.assign(w.addAsteroid(6000, 6000 + 16 + SALVAGE_RADIUS + 1, SALVAGE_RADIUS, 120), { salvage: true });
    run(3);
    expect(chunk.hp).toBe(120);
    for (let i = 0; i < 3; i++) w.addUnit("a", "miner", 6000 + i * 20, 5950);
    run(15);
    expect(salvage()).toBe(0);
    expect(w.ctx.creditAccrual.get(me.id)).toBeCloseTo(10, 3);
  });

  it("lets drones over it, and rammers go off against it", async () => {
    const { w, derelict, run, partsOf } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPilot("a", 6000, 6000 + DERELICT_RADIUS);
    const chunk = Object.assign(w.addAsteroid(6000, 5700, SALVAGE_RADIUS, 120), { salvage: true });
    w.addUnit("a", "miner", 6000, 6000 + DERELICT_RADIUS - 60);
    me.focusTargetId = chunk.id;
    run(12);
    expect(chunk.hp).toBe(0);
    expect(w.ctx.creditAccrual.get("a")).toBeCloseTo(10, 3);
    me.focusTargetId = partsOf(wreck)[0]!.id;
    w.addUnit("a", "rammer", 6000, 6000 + DERELICT_RADIUS - 60);
    run(5);
    expect([...w.state.units.values()].some((u) => u.kind === "rammer")).toBe(false);
    expect(partsOf(wreck).some((m) => m.hp < m.maxHp) || partsOf(wreck).length < DERELICT_PARTS.length).toBe(true);
  });

  it("takes no wrecks, and no credit for who dies against it", async () => {
    const { w, derelict, run } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPilot("a", 6000, 6700);
    w.addPlayer("b", 9000, 9000);
    me.credits = 500;
    me.hp = 2;
    w.ctx.lastAttackerByVictim.set("a", "b");
    for (let i = 0; i < 120 && me.hp > 0; i++) {
      w.pushInput("a", 6000, 5000);
      run(1 / 30);
      if (me.hp > 2) me.hp = 2;
    }
    run(1);
    expect(me.hp).toBe(0);
    expect([...w.state.wreckages.values()][0]!.credits).toBeGreaterThanOrEqual(500);
    expect([wreck.credits, wreck.hasCore]).toEqual([0, false]);
    expect([...w.ctx.killsByPlayer.keys()]).toEqual(["b"]);
  });

  it("can wait while there is an enemy about", async () => {
    const { w, derelict, run, partsOf } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPlayer("a", 6000, 6000 + DERELICT_RADIUS - 60);
    for (const x of [-1, 1]) w.addModule("a", "turret", x, 0);
    me.focusTargetId = partsOf(wreck).sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y))[0]!.id;
    const foe = w.addPlayer("b", 6000, me.y + 250);
    foe.hp = foe.maxHp = 1000;
    run(3);
    expect(foe.hp).toBeLessThan(1000);
    expect(partsOf(wreck).every((m) => m.hp === m.maxHp)).toBe(true);
    foe.x = 20000;
    w.bodyRefs.get("b")!.body.setTranslation({ x: 20000, y: 6000 }, true);
    run(3);
    expect(partsOf(wreck).some((m) => m.hp < m.maxHp)).toBe(true);
  });

  it("doesn't budge when a ship flies into it", async () => {
    const { w, derelict, run } = await setUp();
    const wreck = derelict.appear({ x: 6000, y: 6000 });
    const me = w.addPilot("a", 6000, 6700);
    const from = { x: wreck.x, y: wreck.y };
    for (let i = 0; i < 90; i++) {
      w.pushInput("a", 6000, 5000);
      run(1 / 30);
    }
    expect({ x: wreck.x, y: wreck.y }).toEqual(from);
    const { x, y } = w.bodyRefs.get(wreck.id)!.body.translation();
    expect([x, y]).toEqual([from.x, from.y]);
    const nearest = Math.min(...hullOf(w.ctx, wreck.id).modules.map((m) => Math.hypot(m.x - me.x, m.y - me.y)));
    expect(nearest).toBeGreaterThan(28);
  });
});
