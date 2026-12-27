import { WRECK_EDGE_MARGIN } from "./wreckage.js";
import { turnGun } from "./simulation.js";
import { hullWeight } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import {
  firstCellHit,
  PLAYER_SPEED,
  Projectile,
  BURST_SHARE,
  MODULE_BUILD_START_HP_FRAC,
  MODULE_KIND_META,
  PLAYER_CONTACT_RADIUS,
  TICK_DT,
  TICK_MS,
  UNIT_KIND_META,
  WORLD_WIDTH,
  asteroidRadius,
  hullDragFactor,
  LIGHTEST_WEIGHT,
  turnClear,
  stepPlayer,
  worldToCell,
} from "@openspace/shared";
import { provoke } from "./grudges.js";
import { createTestWorld } from "./testWorld.js";

/** One tick of travel for a pilot who just joined: a core and an engine. */
const STEP = PLAYER_SPEED * hullDragFactor(hullWeight([{ kind: "engine" }])) * TICK_DT;

describe("physics", () => {
  it("moves the server ship exactly as fast as stepPlayer predicts", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    for (let i = 0; i < 60; i++) {
      w.pushInput("a", 9000, 3000);
      w.tick();
    }
    expect(p.x - 3000).toBeCloseTo(60 * STEP, 1);
  });

  it("lets a ship's own drones through its hull but blocks an enemy's", async () => {
    const w = await createTestWorld();
    w.addPilot("a", 3000, 3000);
    w.addPilot("b", 9000, 9000);
    for (let gx = 1; gx <= 4; gx++) w.addModule("a", "armor", gx, 0);
    const own = w.addUnit("a", "laser", 3090, 2960);
    const enemy = w.addUnit("b", "laser", 3090, 2940);
    for (const u of [own, enemy]) {
      const body = w.bodyRefs.get(u.id)!.body;
      for (let i = 0; i < 20; i++) {
        body.setLinvel({ x: 0, y: 150 }, true);
        w.phys.world.step(w.phys.eventQueue);
      }
    }
    expect(w.bodyRefs.get(own.id)!.body.translation().y).toBeGreaterThan(3030);
    expect(w.bodyRefs.get(enemy.id)!.body.translation().y).toBeLessThan(3000);
  });
});

/** A heavy, lopsided ship: an arm off the bow and a block on one side. */
const LOPSIDED = [
  ["hull", 1, 0], ["armor", 2, 0], ["armor", 3, 0], ["turret", 3, 1],
  ["hull", 0, 1], ["bay", 0, 2], ["armor", -1, 1], ["armor", -1, 2], ["medbay", 1, 2],
] as const;

describe("hull flight", () => {
  /** Fly the server ship and a client-style predictor through the same
   *  inputs, reconciling the predictor every tick as a client does. Returns
   *  the largest correction to position and heading. */
  async function fly(target: (i: number) => [number, number], ticks: number, rocks: [number, number, number][] = []) {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    ship.invulnerableUntil = 1e12; // this is about motion, not impact damage
    const cells = LOPSIDED.map(([kind, gx, gy]) => w.addModule("a", kind, gx, gy));
    const obstacles = rocks.map(([x, y, radius]) => {
      w.addAsteroid(x, y, radius, 60_000);
      return { x, y, radius };
    });
    let pos = 0;
    let turn = 0;
    let last = { x: ship.x, y: ship.y, rotation: ship.rotation };
    for (let i = 0; i < ticks; i++) {
      const input = w.pushInput("a", ...target(i));
      const next = stepPlayer(last, input, TICK_DT);
      Object.assign(next, turnClear(next, last.rotation, next.rotation, cells, obstacles));
      w.tick();
      pos = Math.max(pos, Math.hypot(ship.x - next.x, ship.y - next.y));
      turn = Math.max(turn, Math.abs(ship.rotation - next.rotation));
      last = { x: ship.x, y: ship.y, rotation: ship.rotation };
    }
    return { w, ship, cells, pos, turn };
  }

  it("matches prediction for a lopsided hull in open space", async () => {
    const { ship, pos, turn } = await fly((i) => (i < 60 ? [9000, 3000] : [3000, -3000]), 150);
    expect(pos).toBeLessThan(0.01);
    expect(turn).toBeLessThan(1e-3); // the wire's 16-bit angle
    expect(ship.rotation).toBeLessThan(-1); // it did turn
  });

  it("matches prediction while scraping and turning against a rock", async () => {
    // Fly into a giant, then sweep the arm across its face and back.
    const target = (i: number): [number, number] =>
      i < 60 ? [3500, 3040] : i < 120 ? [3500, 2200] : [3500, 3900];
    const { w, ship, cells, pos } = await fly(target, 240, [[3420, 3000, 252]]);
    expect(pos).toBeLessThan(0.05);
    for (const m of cells) {
      expect(Math.hypot(m.x - 3420, m.y - 3000)).toBeGreaterThan(252 + 16 - 1);
    }
    expect(w.state.players.get("a")).toBe(ship);
  });

  it("takes impact damage once from a rock it rests against", async () => {
    const w = await createTestWorld();
    w.addPilot("a", 3000, 3000);
    const m = w.addModule("a", "armor", 1, 0);
    w.addAsteroid(3200, 3000, 100, 60_000);
    for (let i = 0; i < 90; i++) {
      w.pushInput("a", 9000, 3000);
      w.tick();
    }
    expect(m.hp).toBeLessThan(m.maxHp);
    expect(m.hp).toBeGreaterThan(m.maxHp - 25);
  });

  it("carries modules at their cells and slows with their weight", async () => {
    const { ship, cells } = await fly(() => [9000, 4000], 40);
    for (const m of cells) expect(worldToCell(ship, m.x, m.y)).toEqual({ gx: m.gx, gy: m.gy });
    const w = await createTestWorld();
    const bare = w.addPilot("a", 3000, 3000);
    for (let i = 0; i < 40; i++) {
      w.pushInput("a", 9000, 4000);
      w.tick();
    }
    expect(ship.x).toBeLessThan(bare.x - 50);
  });

  it("losing a module leaves the ship flying", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    const m = w.addModule("a", "turret", 1, 0);
    m.hp = 0;
    w.tick();
    expect(w.state.modules.size).toBe(1);
    expect(w.bodyRefs.has(m.id)).toBe(false);
    for (let i = 0; i < 10; i++) {
      w.pushInput("a", 9000, 3000);
      w.tick();
    }
    expect(ship.x).toBeGreaterThan(3050);
  });

  it("the world edge takes only the module that touches it", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", WORLD_WIDTH - 60, 3000);
    const near = w.addModule("a", "hull", -1, 0);
    const tip = w.addModule("a", "hull", 1, 0);
    // Stop with the arm over the edge but the core well short of it.
    for (let i = 0; i < 30 && w.state.modules.has(tip.id); i++) {
      w.pushInput("a", WORLD_WIDTH + 20, 3000);
      w.tick();
    }
    expect(w.state.modules.has(tip.id)).toBe(false);
    expect(w.state.modules.has(near.id)).toBe(true);
    expect(ship.hp).toBeGreaterThan(0);
  });

  it("leaves the wreck of a ship that flew into the edge where it can be fetched", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", WORLD_WIDTH - 60, 3000);
    for (let i = 0; i < 60 && ship.hp > 0; i++) {
      w.pushInput("a", WORLD_WIDTH + 200, 3000);
      w.tick();
    }
    expect(ship.hp).toBe(0);
    expect(w.ctx.pendingEvents.find((e) => e.event.kind === "kill")?.event).toMatchObject({ killerId: "", byEdge: true });
    const [wreck] = [...w.state.wreckages.values()];
    expect(wreck!.x).toBe(WORLD_WIDTH - WRECK_EDGE_MARGIN);
    expect(wreck!.y).toBeCloseTo(3000, -1);
  });
});

describe("player input consumption", () => {
  it("moves one step per input and acks one input per tick", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    w.pushInput("a", 9000, 3000);
    w.pushInput("a", 9000, 3000);
    w.tick();
    expect(p.lastProcessedInputSeq).toBe(1);
    w.tick();
    expect(p.lastProcessedInputSeq).toBe(2);
    expect(p.x - 3000).toBeCloseTo(2 * STEP, 1);
  });

  it("coasts through a starved tick and repays the step later", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    w.pushInput("a", 9000, 3000);
    w.tick(); // input 1
    w.tick(); // starved: coast on input 1, owe a step
    expect(p.coastedSteps).toBe(1);
    expect(p.lastProcessedInputSeq).toBe(1);
    w.pushInput("a", 9000, 3000);
    w.pushInput("a", 9000, 3000);
    w.tick(); // input 2 repays the coast unsimulated, input 3 moves
    expect(p.lastProcessedInputSeq).toBe(3);
    expect(p.coastedSteps).toBe(0);
    // Three inputs, three steps: identical to what the client predicted.
    expect(p.x - 3000).toBeCloseTo(3 * STEP, 1);
  });

  it("drops a stale backlog instead of replaying it", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    for (let i = 0; i < 10; i++) w.pushInput("a", 9000, 3000);
    w.tick();
    // 10 queued, backlog cap 3: seq 1..7 are acked unsimulated, 8 applies.
    expect(p.lastProcessedInputSeq).toBe(8);
    expect(w.inputQueues.get("a")!.length).toBe(2);
  });
});

describe("hull weight rides on the input", () => {
  it("floors a claimed weight at the ship's recent hull weight", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    for (let gx = 1; gx <= 4; gx++) for (const gy of [0, 1]) w.addModule("a", "armor", gx, gy);
    w.pushInput("a", 9000, 3000, { weight: LIGHTEST_WEIGHT }); // lying: "bare core"
    w.tick();
    const weight = hullWeight([...w.state.modules.values()]);
    expect(weight).toBeGreaterThan(0);
    expect(p.x - 3000).toBeCloseTo(PLAYER_SPEED * TICK_DT * hullDragFactor(weight), 3);
  });

  it("matches the client's prediction while modules are being shot off", async () => {
    const w = await createTestWorld();
    const p = w.addPilot("a", 3000, 3000);
    const mods = [1, 2, 3, 4].map((gx) => w.addModule("a", "armor", gx, 0));
    let predicted = { x: p.x, y: p.y, rotation: 0 };
    // The client stamps the weight from its latest snapshot, a few ticks old.
    const weights: number[] = [];
    for (let i = 0; i < 80; i++) {
      weights.push(hullWeight([...w.state.modules.values()]));
      const stale = weights[Math.max(0, weights.length - 4)]!;
      const input = w.pushInput("a", 9000, 3000, { weight: stale });
      predicted = stepPlayer(predicted, input, TICK_DT);
      if (i % 20 === 19) mods.pop()!.hp = 0;
      w.tick();
    }
    expect(w.state.modules.size).toBe(1);
    // Rapier stores positions as float32, hence 1 decimal (0.05u).
    expect(p.x).toBeCloseTo(predicted.x, 1);
  });
});

describe("grid-indexed passes", () => {
  it("projectiles hit the first enemy they overlap", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 6000, 6000);
    const target = w.addUnit("b", "gunner", 4000, 4000);
    const hpBefore = target.hp;
    const p = new Projectile();
    p.id = "shot";
    p.ownerId = "a";
    p.team = "a";
    p.x = 3990;
    p.y = 4000;
    p.vx = 300;
    p.vy = 0;
    p.damage = 5;
    p.expiresAt = 1e12;
    w.state.projectiles.set(p.id, p);
    w.tick();
    expect(w.state.projectiles.has("shot")).toBe(false);
    expect(target.hp + target.shield).toBeLessThan(hpBefore);
  });

  it("a dying rammer damages enemies inside its blast radius only", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 6000, 6000);
    const rammer = w.addUnit("a", "rammer", 4000, 4000);
    const radius = UNIT_KIND_META.rammer!.explodeRadius!;
    const near = w.addUnit("b", "gunner", 4000 + radius * 0.5, 4000);
    const far = w.addUnit("b", "gunner", 4000 + radius * 2, 4000);
    const nearBefore = near.hp;
    const farBefore = far.hp;
    rammer.hp = 0;
    w.tick();
    expect(near.hp).toBeLessThan(nearBefore);
    expect(far.hp).toBe(farBefore);
  });
});

describe("formation", () => {
  /** The kinds that hold formation while there is no one to fight. */
  const ESCORTS = ["laser", "shielder"];

  /** Max |second difference| of each unit's ship-relative position over
   *  `ticks` ticks: zero when the swarm moves rigidly with the ship. */
  function measureJerk(
    w: Awaited<ReturnType<typeof createTestWorld>>,
    shipId: string,
    ticks: number,
    input: () => void,
  ): number {
    const ship = w.state.players.get(shipId)!;
    const hist = new Map<string, { x: number; y: number }[]>();
    for (let k = 0; k < ticks; k++) {
      input();
      w.tick();
      for (const u of w.state.units.values()) {
        let h = hist.get(u.id);
        if (!h) hist.set(u.id, (h = []));
        h.push({ x: u.x - ship.x, y: u.y - ship.y });
      }
    }
    let max = 0;
    for (const h of hist.values()) {
      for (let i = 2; i < h.length; i++) {
        const ax = h[i]!.x - 2 * h[i - 1]!.x + h[i - 2]!.x;
        const ay = h[i]!.y - 2 * h[i - 1]!.y + h[i - 2]!.y;
        max = Math.max(max, Math.hypot(ax, ay));
      }
    }
    return max;
  }

  it("holds a large swarm rigid around a cruising, turning ship", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    w.holdEscorts("a");
    for (let i = 0; i < 200; i++) w.addUnit("a", ESCORTS[i % ESCORTS.length]!, 3000 + (i % 20) * 10, 2800 + i);
    let k = 0;
    const steer = () => {
      const ang = Math.sin(k++ / 40) * 1.2;
      w.pushInput("a", ship.x + Math.cos(ang) * 1000, ship.y + Math.sin(ang) * 1000);
    };
    measureJerk(w, "a", 150, steer); // settle
    expect(measureJerk(w, "a", 150, steer)).toBeLessThan(0.05);
  });

  it("spins smoothly around a parked ship", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addModule("a", "armor", 1, 0);
    w.holdEscorts("a");
    for (let i = 0; i < 160; i++) w.addUnit("a", ESCORTS[i % ESCORTS.length]!, 3000, 3150);
    measureJerk(w, "a", 200, () => {}); // settle
    expect(measureJerk(w, "a", 150, () => {})).toBeLessThan(0.05);
  });

  it("a spawn moves at most one existing unit per formation tier", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.holdEscorts("a");
    for (let i = 0; i < 60; i++) w.addUnit("a", ESCORTS[i % ESCORTS.length]!, 3000, 3000);
    for (let i = 0; i < 200; i++) w.tick();
    const before = new Map(w.ctx.formations.get("a")!.slotOf);
    w.addUnit("a", "shielder", 3000, 3000); // innermost tier: shifts every band
    w.addUnit("a", "laser", 3000, 3000); // outermost tier here
    w.tick();
    const after = w.ctx.formations.get("a")!.slotOf;
    let moved = 0;
    for (const [id, slot] of before) if (after.get(id) !== slot) moved++;
    expect(moved).toBeLessThanOrEqual(4);
  });

  it("keeps a swarm off the world edge while the ship flies up to it", async () => {
    // The world boundary kills on contact. Slots past the edge are clamped
    // inside it, so their units must stop there rather than ride the ship's
    // velocity on into the wall.
    const w = await createTestWorld();
    const ship = w.addPlayer("a", WORLD_WIDTH - 1500, 6000);
    w.holdEscorts("a");
    for (let i = 0; i < 150; i++) w.addUnit("a", ESCORTS[i % ESCORTS.length]!, WORLD_WIDTH - 1500, 6000);
    for (let i = 0; i < 150; i++) w.tick(); // settle into formation
    let reach = 0;
    for (let i = 0; i < 240; i++) {
      w.pushInput("a", WORLD_WIDTH - 60, ship.y); // cruise in, park by the edge
      w.tick();
      for (const u of w.state.units.values()) {
        reach = Math.max(reach, u.x + UNIT_KIND_META[u.kind]!.contactRadius);
      }
    }
    expect(reach).toBeLessThan(WORLD_WIDTH);
  });

  it("flows around asteroids instead of grinding through them", async () => {
    for (const rocks of [[{ x: 3200, y: 3372, r: 252 }], [{ x: 2900, y: 2780, r: 50 }, { x: 3400, y: 3240, r: 32 }]]) {
      const w = await createTestWorld();
      const ship = w.addPlayer("a", 2000, 3000);
      w.holdEscorts("a");
      // Lasers never engage rocks, and nothing here heals them.
      w.holdEscorts("a");
    for (let i = 0; i < 150; i++) w.addUnit("a", "laser", 2000, 3000);
      for (const k of rocks) w.addAsteroid(k.x, k.y, k.r);
      for (let i = 0; i < 90; i++) w.tick();
      const hp = () => [...w.state.units.values()].reduce((sum, u) => sum + u.hp, 0);
      const before = hp();
      for (let i = 0; i < 300; i++) {
        // The weight of a hull with the bays a fleet this size needs.
        w.pushInput("a", ship.x + 1000, 3000, { weight: 25 * MODULE_KIND_META.bay!.weight });
        w.tick();
      }
      expect(w.state.units.size).toBe(150);
      // Was 800-1000 HP lost (and 21 dead lasers on the giant).
      expect(hp()).toBe(before);
    }
  });

  it("orphans regroup around their wreckage", async () => {
    const w = await createTestWorld();
    const owner = w.addPlayer("a", 3000, 3000);
    for (let i = 0; i < 30; i++) w.addUnit("a", ESCORTS[i % ESCORTS.length]!, 3000, 3000);
    for (let i = 0; i < 60; i++) w.tick();
    owner.hp = 0;
    w.tick(); // death: wreckage spawned, units orphaned
    const wreck = [...w.state.wreckages.values()][0]!;
    for (let i = 0; i < 120; i++) w.tick();
    for (const u of w.state.units.values()) {
      expect(u.wreckageId).toBe(wreck.id);
      const r = Math.hypot(u.x - wreck.x, u.y - wreck.y);
      expect(r).toBeGreaterThan(140);
      expect(r).toBeLessThan(260);
    }
  });
});

describe("ship mining", () => {
  it("mines any asteroid in reach, including the giant tier", async () => {
    for (const radius of [14, 252]) {
      const w = await createTestWorld();
      w.addPlayer("a", 3000, 3000);
      const rock = w.addAsteroid(3000 + PLAYER_CONTACT_RADIUS + radius + 2, 3000, radius, 100);
      for (let i = 0; i < 30; i++) w.tick();
      expect(rock.hp).toBeLessThan(100);
      expect(w.ctx.creditAccrual.get("a") ?? 0).toBeGreaterThan(0);
    }
  });

  it("shrinks a mined asteroid's collider with its hp", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    const rock = w.addAsteroid(3000 + PLAYER_CONTACT_RADIUS + 50 + 2, 3000, 50, 100);
    const collider = w.phys.world.getCollider(w.bodyRefs.get(rock.id)!.colliderHandle);
    expect(collider.radius()).toBe(50);
    for (let i = 0; i < 60; i++) w.tick();
    expect(rock.hp).toBeLessThan(100);
    // The schema keeps the full radius; the collider follows the derived one.
    expect(rock.radius).toBe(50);
    expect(collider.radius()).toBeLessThan(49.5);
    expect(collider.radius()).toBeCloseTo(asteroidRadius(50, rock.hp, 100), 0);
  });

  it("lets miners follow a shrinking rock in until it is gone", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    for (let i = 0; i < 4; i++) w.addUnit("a", "miner", 3000 + i * 20, 3040);
    const rock = w.addAsteroid(3160, 3000, 50, 160);
    let ticks = 0;
    while (w.state.asteroids.has(rock.id) && ticks < 30 * 90) {
      w.tick();
      ticks++;
    }
    expect(w.state.asteroids.has(rock.id)).toBe(false);
  });
});

describe("bookkeeping", () => {
  it("forgets per-unit side tables when units die", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    const units = Array.from({ length: 20 }, () => w.addUnit("a", "gunner", 3000, 3000));
    w.tick();
    for (const u of units) u.hp = 0;
    w.tick();
    expect(w.state.units.size).toBe(0);
    for (const u of units) {
      expect(w.ctx.unitCooldownById.has(u.id)).toBe(false);
    }
  });

  it("renumbers claimed units into the claimer's slot sequence", async () => {
    const w = await createTestWorld();
    const dead = w.addPlayer("a", 3000, 3000);
    const claimer = w.addPlayer("b", 5000, 5000);
    for (let i = 0; i < 5; i++) w.addUnit("a", "gunner", 3000, 3000);
    for (let i = 0; i < 5; i++) w.addUnit("b", "gunner", 5000, 5000);
    w.tick();
    dead.hp = 0;
    w.tick(); // wreckage spawns, a's units orphaned
    const wreck = [...w.state.wreckages.values()][0]!;
    w.bodyRefs.get("b")!.body.setTranslation({ x: wreck.x, y: wreck.y }, true);
    claimer.x = wreck.x;
    claimer.y = wreck.y;
    w.tick(); // claim
    const mine = [...w.state.units.values()].filter((u) => u.ownerId === "b");
    expect(mine.length).toBe(10);
    expect(new Set(mine.map((u) => u.slotIndex)).size).toBe(10);
  });

  it("reports every death once, even with only a core to drop, and credits the killer", async () => {
    const w = await createTestWorld();
    const victim = w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 5000, 5000);
    victim.credits = 0;
    victim.invested = 100;
    w.tick();
    w.ctx.lastAttackerByVictim.set("a", "b");
    victim.hp = 0;
    w.tick();
    const kills = () => w.ctx.pendingEvents.filter((e) => e.event.kind === "kill");
    expect(kills()).toHaveLength(1);
    expect(kills()[0]!.event).toMatchObject({ kind: "kill", victimId: "a", killerId: "b" });
    expect([...w.state.wreckages.values()].map((x) => [x.credits, x.core])).toEqual([[0, true]]);
    expect(w.ctx.killsByPlayer.get("b")).toBe(1);
    w.tick(); // still dead: no second event
    expect(kills()).toHaveLength(0);
    expect(w.ctx.killsByPlayer.get("b")).toBe(1);
  });
});

describe("construction", () => {
  /** A module placed now, with its kind's full build time ahead of it. */
  async function placed(kind: string) {
    const w = await createTestWorld();
    const owner = w.addPlayer("a", 4000, 4000);
    const s = w.addModule("a", kind, 1, 0);
    const meta = MODULE_KIND_META[kind]!;
    s.hp = meta.hp * MODULE_BUILD_START_HP_FRAC;
    s.completesAt = w.state.serverTime + meta.buildSeconds * 1000;
    return { w, owner, s, meta, buildTicks: Math.ceil((meta.buildSeconds * 1000) / TICK_MS) };
  }

  it("grows HP over the build time and only then adds supply", async () => {
    const { w, owner, s, meta, buildTicks } = await placed("hull");
    const cap = owner.supplyCap;
    for (let i = 0; i < buildTicks - 2; i++) w.tick();
    expect(s.completesAt).toBeGreaterThan(0);
    expect(owner.supplyCap).toBe(cap);
    expect(s.hp).toBeGreaterThan(meta.hp * 0.9);
    for (let i = 0; i < 3; i++) w.tick();
    expect(s.completesAt).toBe(0);
    expect(s.hp).toBeCloseTo(meta.hp, 0);
    expect(owner.supplyCap).toBe(cap + meta.supplyContribution);
  });

  it("an unfinished turret holds fire", async () => {
    const { w, s, buildTicks } = await placed("turret");
    w.addPlayer("b", 4250, 4000);
    for (let i = 0; i < 10; i++) w.tick();
    expect(s.fireCount).toBe(0);
    for (let i = 0; i < buildTicks; i++) w.tick();
    expect(s.fireCount).toBeGreaterThan(0);
  });

  it("pays the destroyer the kind's bounty, scaled by build progress", async () => {
    const { w, s, meta, buildTicks } = await placed("turret");
    const raider = w.addPlayer("b", 9000, 9000);
    raider.credits = 0;
    for (let i = 0; i < buildTicks / 2; i++) w.tick();
    w.ctx.lastAttackerByVictim.set(s.id, "b");
    s.hp = 0;
    w.tick();
    expect(w.state.modules.has(s.id)).toBe(false);
    expect(raider.credits).toBeGreaterThan(meta.killBounty * 0.4);
    expect(raider.credits).toBeLessThan(meta.killBounty * 0.6);
    const ev = w.ctx.pendingEvents.find((e) => e.event.kind === "module-kill");
    expect(ev).toMatchObject({ targetSessionId: "b", event: { reward: raider.credits } });
  });
});

describe("hull combat", () => {
  /** A ship at 3000,3000 facing +x with armor in front of its core. */
  async function armored() {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    const raider = w.addPlayer("b", 3000, 3600); // its drones stay in control range
    const link = w.addModule("a", "hull", 1, 0);
    const armor = w.addModule("a", "armor", 2, 0);
    return { w, ship, raider, link, armor };
  }

  /** Tick with a drone pinned where it is, so it can't fly round the armor. */
  function tickPinned(w: Awaited<ReturnType<typeof createTestWorld>>, u: { id: string; x: number; y: number }, ticks: number) {
    const at = { x: u.x, y: u.y };
    for (let i = 0; i < ticks; i++) {
      w.bodyRefs.get(u.id)!.body.setTranslation(at, true);
      w.tick();
    }
  }

  it("armor stops a laser aimed at the core", async () => {
    const { w, ship, raider, armor, link } = await armored();
    const drone = w.addUnit("b", "laser", 3300, 3000);
    raider.focusTargetId = "a";
    tickPinned(w, drone, 90);
    expect(ship.hp).toBe(ship.maxHp);
    expect(link.hp).toBe(link.maxHp);
    expect(armor.hp).toBeLessThan(armor.maxHp);
  });

  it("the core is open from an uncovered side", async () => {
    const { w, ship, raider, armor } = await armored();
    const drone = w.addUnit("b", "laser", 2700, 3000);
    raider.focusTargetId = "a";
    tickPinned(w, drone, 90);
    expect(ship.hp).toBeLessThan(ship.maxHp);
    expect(armor.hp).toBe(armor.maxHp);
  });

  it("a turret holds fire rather than shoot through its own ship", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    const foe = w.addPlayer("b", 3200, 3000);
    const turret = w.addModule("a", "turret", 1, 0);
    w.addModule("a", "armor", 2, 0);
    for (let i = 0; i < 60; i++) w.tick();
    expect(turret.fireCount).toBe(0);
    expect(foe.hp).toBe(foe.maxHp);
    // Something else it can see gets shot instead.
    const other = w.addPlayer("c", 2700, 3000);
    for (let i = 0; i < 60; i++) w.tick();
    expect(turret.fireCount).toBeGreaterThan(0);
    expect(other.hp).toBeLessThan(other.maxHp);
    expect(foe.hp).toBe(foe.maxHp);
  });

  it("an idle turret is on its target within three ticks, and stays on it", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    const turrets = [w.addModule("a", "turret", 1, 0), w.addModule("a", "turret", 1, 1), w.addModule("a", "turret", 1, -1)];
    w.tick();
    expect(turrets.map((t) => t.targetId)).toEqual(["", "", ""]);
    const foe = w.addPlayer("b", 3300, 3000);
    foe.invulnerableUntil = 0;
    // They look around in turns, not all on the same tick.
    w.tick();
    expect(turrets.filter((t) => t.targetId === "b").length).toBeLessThan(3);
    w.tick();
    w.tick();
    expect(turrets.map((t) => t.targetId)).toEqual(["b", "b", "b"]);
    for (let i = 0; i < 6; i++) {
      w.tick();
      expect(turrets.map((t) => t.targetId)).toEqual(["b", "b", "b"]);
    }
  });

  it("a turret's shot bursts among drones, and leaves its own and far ones alone", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 6000, 3000);
    const turret = w.addModule("a", "turret", 1, 0);
    const at = (id: string, x: number, y: number) => {
      const u = w.addUnit(id, "miner", x, y);
      return { u, x, y };
    };
    const hit = at("b", 3200, 3000);
    const near = at("b", 3260, 3000);
    const far = at("b", 3370, 3000);
    const own = at("a", 3230, 3050);
    for (let i = 0; i < 60 && turret.fireCount === 0; i++) {
      for (const { u, x, y } of [hit, near, far, own]) {
        w.bodyRefs.get(u.id)!.body.setTranslation({ x, y }, true);
        u.x = x;
        u.y = y;
      }
      w.tick();
    }
    expect(turret.fireCount).toBe(1);
    const dmg = MODULE_KIND_META["turret"]!.abilityDamage!;
    expect(hit.u.maxHp - hit.u.hp).toBeCloseTo(dmg);
    expect(near.u.maxHp - near.u.hp).toBeCloseTo(dmg * BURST_SHARE);
    expect(far.u.hp).toBe(far.u.maxHp);
    expect(own.u.hp).toBe(own.u.maxHp);
  });

  it("a cannon needs the cells in front of it clear", async () => {
    for (const walled of [false, true]) {
      const w = await createTestWorld();
      w.addPlayer("a", 3000, 3000);
      w.addPlayer("b", 3300, 3000);
      const cannon = w.addModule("a", "cannon", 1, 0);
      if (walled) w.addModule("a", "armor", 2, 0);
      for (let i = 0; i < 60; i++) w.tick();
      expect(cannon.fireCount > 0).toBe(!walled);
    }
  });

  it("a turret fires over the rest of its ship", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    const foe = w.addPlayer("b", 3250, 3000);
    const turret = w.addModule("a", "turret", -1, 0); // the core is between them
    w.addModule("a", "hull", 1, 0);
    for (let i = 0; i < 60; i++) w.tick();
    expect(turret.fireCount).toBeGreaterThan(0);
    expect(foe.hp).toBeLessThan(foe.maxHp);
  });

  it("notices when the hull in front of a turret becomes armor", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 3250, 3000);
    const turret = w.addModule("a", "turret", 1, 0);
    const front = w.addModule("a", "hull", 2, 0);
    for (let i = 0; i < 60; i++) w.tick();
    const fired = turret.fireCount;
    expect(fired).toBeGreaterThan(0);
    front.kind = "armor";
    for (let i = 0; i < 60; i++) w.tick();
    expect(turret.fireCount).toBeLessThanOrEqual(fired + 1);
  });

  it("a cannon fires from the side it is turned to, once it has loaded again", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 3000, 3300); // to starboard
    const cannon = w.addModule("a", "cannon", 1, 0);
    for (let i = 0; i < 60; i++) w.tick();
    expect(cannon.fireCount).toBe(0);
    for (const bad of [4, -1, 0.5, Number.NaN]) expect(turnGun(w.state, w.ctx, "a", cannon.id, bad)).toBe(false);
    expect(turnGun(w.state, w.ctx, "b", cannon.id, 1)).toBe(false);
    expect(turnGun(w.state, w.ctx, "a", cannon.id, 1)).toBe(true);
    for (let i = 0; i < 45; i++) w.tick();
    expect(cannon.fireCount).toBe(0);
    for (let i = 0; i < 30; i++) w.tick();
    expect(cannon.fireCount).toBeGreaterThan(0);
  });

  it("a laser drone waits until its own ship is out of the way", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    const foe = w.addPlayer("b", 3300, 3000);
    foe.invulnerableUntil = 1e12;
    w.holdEscorts("a");
    const laser = w.addUnit("a", "laser", 2900, 3000);
    let fired = 0;
    for (let i = 0; i < 300; i++) {
      w.tick();
      if (laser.fireCount === fired) continue;
      fired = laser.fireCount;
      expect(firstCellHit(ship, [], laser, foe)).toBeNull();
    }
    expect(fired).toBeGreaterThan(0);
  });

  it("heals slowly while under fire, and as usual afterward", async () => {
    const w = await createTestWorld();
    const me = w.addPlayer("a", 3000, 3000);
    w.addModule("a", "medbay", 1, 0);
    const foe = w.addPlayer("b", 3200, 3000);
    w.addModule("b", "turret", -1, 0);
    /** Health the core gains in half a second. */
    const gain = () => {
      me.hp = 50;
      const before = me.hp;
      for (let i = 0; i < 15; i++) w.tick();
      return me.hp - before;
    };
    for (let i = 0; i < 60; i++) w.tick();
    w.bodyRefs.get("b")!.body.setTranslation({ x: 9000, y: 9000 }, true);
    foe.x = foe.y = 9000;
    w.tick();
    const slow = gain();
    for (let i = 0; i < 90; i++) w.tick();
    const usual = gain();
    expect(slow).toBeGreaterThan(0);
    expect(usual).toBeGreaterThan(2.5 * slow);
  });

  it("pirates don't fight each other", async () => {
    const w = await createTestWorld();
    const ships = ["pirate:1", "pirate:2"].map((id, i) => {
      const p = w.addPlayer(id, 3000 + i * 250, 3000);
      w.addModule(id, "turret", 0, 1);
      w.addModule(id, "cannon", 1, 0);
      w.addUnit(id, "gunner", p.x, p.y + 60);
      return p;
    });
    for (let i = 0; i < 90; i++) w.tick();
    expect(w.state.projectiles.size).toBe(0);
    for (const p of ships) expect(p.hp).toBe(p.maxHp);
    // Both still go for a pilot who provoked them.
    const pilot = w.addPlayer("c", 3300, 3100);
    for (const p of ships) provoke(w.state, w.ctx, p.id, "c");
    for (let i = 0; i < 90; i++) w.tick();
    expect(pilot.hp).toBeLessThan(pilot.maxHp);
  });

  it("projectiles hit the nearest cell", async () => {
    const { w, ship, raider, armor, link } = await armored();
    const drone = w.addUnit("b", "gunner", 3330, 3000);
    raider.focusTargetId = "a";
    tickPinned(w, drone, 60);
    expect(armor.hp).toBeLessThan(armor.maxHp);
    expect(link.hp).toBe(link.maxHp);
    expect(ship.hp).toBe(ship.maxHp);
  });

  it("armor shelters the core from a blast on its far side", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    const armor = w.addModule("a", "armor", 1, 0);
    w.addPlayer("b", 3000, 3900);
    for (let i = 0; i < 3; i++) w.addUnit("b", "rammer", 3056, 3000).hp = 0;
    w.tick();
    expect(armor.hp).toBeLessThan(armor.maxHp);
    expect(ship.hp).toBe(ship.maxHp);
  });

  it("one blast damages at most three cells of a dense hull", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 3000, 6000);
    const cells = [];
    for (let gx = 0; gx < 4; gx++) for (let gy = 0; gy < 3; gy++) if (gx || gy) cells.push(w.addModule("a", "armor", gx, gy));
    const bomb = w.addUnit("b", "rammer", 3048, 3120);
    bomb.hp = 0;
    w.tick();
    expect(cells.filter((m) => m.hp < m.maxHp)).toHaveLength(3);
  });

  it("losing a connector sheds everything past it as locked salvage", async () => {
    const { w, ship, link, armor } = await armored();
    const tip = w.addModule("a", "hull", 3, 0);
    const kept = w.addModule("a", "turret", 0, 1);
    const cap = ship.supplyCap;
    ship.credits = 0;
    link.hp = 0;
    w.tick();
    expect([...w.state.modules.keys()]).toEqual([kept.id]);
    expect(w.bodyRefs.has(armor.id) || w.bodyRefs.has(tip.id)).toBe(false);
    expect(ship.supplyCap).toBe(cap - 2 * MODULE_KIND_META.hull!.supplyContribution); // the connector and the tip
    const [wreck] = [...w.state.wreckages.values()];
    const salvage = Math.floor((MODULE_KIND_META.armor!.cost + MODULE_KIND_META.hull!.cost) / 2);
    expect(wreck!.credits).toBe(salvage);
    // Locked while its owner sits on it, then theirs.
    for (let i = 0; i < 80; i++) {
      w.pushInput("a", 9000, 3000);
      w.tick();
      if (ship.x > 3060) break;
    }
    expect(w.state.wreckages.size).toBe(1);
    for (let i = 0; i < 100; i++) {
      w.pushInput("a", wreck!.x, wreck!.y);
      w.tick();
    }
    expect(w.state.wreckages.size).toBe(0);
    expect(ship.credits).toBeGreaterThanOrEqual(salvage);
  });

  it("a dying ship leaves one wreck with its minerals and half its hull", async () => {
    const { w, ship } = await armored();
    ship.credits = 10;
    ship.hp = 0;
    w.tick();
    expect(w.state.modules.size).toBe(0);
    const wrecks = [...w.state.wreckages.values()];
    expect(wrecks).toHaveLength(1);
    expect(wrecks[0]!.credits).toBe(10 + Math.floor((MODULE_KIND_META.hull!.cost + MODULE_KIND_META.armor!.cost) / 2));
  });
});
