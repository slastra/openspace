import { describe, expect, it } from "vitest";
import { JUMP_RANGE_MAX, MODULE_KIND_META, TICK_RATE_HZ, UNIT_KIND_META, type Unit } from "@openspace/shared";
import { CONTROL_RANGE, dockUnit } from "./carrier.js";
import { createTestWorld, type TestWorld } from "./testWorld.js";

const ids = (w: TestWorld) => [...w.state.units.values()];
const deployed = (w: TestWorld) => ids(w).filter((u) => !u.docked).length;
function seconds(w: TestWorld, s: number) {
  for (let i = 0; i < s * TICK_RATE_HZ; i++) w.tick();
}
/** A ship at 3000,3000 with `n` drones inside. */
async function carrier(kind: string, n: number) {
  const w = await createTestWorld();
  const ship = w.addPilot("a", 3000, 3000);
  const drones: Unit[] = [];
  for (let i = 0; i < n; i++) {
    const u = w.addUnit("a", kind, 3000, 3000);
    dockUnit(u, w.bodyRefs);
    drones.push(u);
  }
  return { w, ship, drones };
}

describe("carrier drones", () => {
  it("stay inside until an enemy is in reach, then come home when it is gone", async () => {
    const { w, drones } = await carrier("gunner", 3);
    seconds(w, 1);
    expect(deployed(w)).toBe(0);
    const foe = w.addPilot("b", 3500, 3000);
    foe.invulnerableUntil = 1e12;
    seconds(w, 2);
    expect(deployed(w)).toBe(3);
    foe.hp = 0;
    seconds(w, 4);
    expect(deployed(w)).toBe(0);
    for (const u of drones) expect(w.bodyRefs.get(u.id)!.body.isEnabled()).toBe(false);
  });

  it("stream out, faster with more bays", async () => {
    const count = async (bays: number) => {
      const { w } = await carrier("gunner", 12);
      for (let i = 1; i <= bays; i++) w.addModule("a", "bay", -i, 0);
      w.addPilot("b", 3500, 3000).invulnerableUntil = 1e12;
      seconds(w, 1.5);
      return deployed(w);
    };
    // The core launches every 800 ms, each bay every 400.
    expect(await Promise.all([0, 1, 2].map(count))).toEqual([2, 6, 10]);
  });

  it("go home hurt, heal inside, and launch again", async () => {
    const { w, drones } = await carrier("gunner", 1);
    w.addPilot("b", 3500, 3000).invulnerableUntil = 1e12;
    seconds(w, 1);
    const [u] = drones as [Unit];
    expect(u.docked).toBe(false);
    u.hp = u.maxHp * 0.3;
    let t = 0;
    while (!u.docked && t++ < 150) w.tick();
    expect(u.docked).toBe(true);
    expect(u.hp).toBeLessThan(u.maxHp * 0.5);
    seconds(w, 1);
    expect(u.docked).toBe(true); // still healing
    seconds(w, 3);
    expect(u.docked).toBe(false);
    expect(u.hp).toBeGreaterThanOrEqual(u.maxHp * 0.9);
  });

  it("take no damage and draw no fire while docked", async () => {
    const { w, drones } = await carrier("miner", 5);
    w.addPilot("b", 3000, 3900);
    const bomb = w.addUnit("b", "rammer", 3030, 3000);
    bomb.hp = 0;
    const laser = w.addUnit("b", "laser", 3000, 3300);
    laser.targetId = drones[0]!.id;
    w.tick();
    expect(laser.targetId).not.toBe(drones[0]!.id);
    for (const u of drones) expect(u.hp).toBe(u.maxHp);
  });

  it("are not written to while docked and idle", async () => {
    const { w, ship, drones } = await carrier("miner", 1);
    const { x, y } = drones[0]!;
    for (let i = 0; i < 60; i++) {
      w.pushInput("a", 9000, 3000);
      w.tick();
    }
    expect(ship.x).toBeGreaterThan(3500);
    expect(drones[0]).toMatchObject({ x, y });
  });

  it("over the cap after losing hull are grounded, not lost", async () => {
    const { w, ship } = await carrier("gunner", 5);
    const hull = [1, 2, 3].map((gx) => w.addModule("a", "hull", gx, 0));
    for (let i = 1; i <= 3; i++) w.addModule("a", "bay", -i, 0);
    ship.supplyCap = 4 + 3 * MODULE_KIND_META.hull!.supplyContribution;
    w.addPilot("b", 3500, 3000).invulnerableUntil = 1e12;
    seconds(w, 1.5);
    expect(deployed(w)).toBe(5);
    hull[0]!.hp = 0; // and the two past it
    seconds(w, 4);
    expect(w.state.units.size).toBe(5);
    expect(deployed(w) * UNIT_KIND_META.gunner!.supplyCost).toBe(ship.supplyCap);
  });

  it("escorts launch on an attack order at a target attackers would go for", async () => {
    const { w, ship } = await carrier("laser", 2);
    const foe = w.addPilot("pirate:1", 3800, 3000);
    seconds(w, 2);
    expect(deployed(w)).toBe(0); // peaceful, and too far to guard against
    ship.focusTargetId = foe.id;
    seconds(w, 2);
    expect(deployed(w)).toBe(2);
  });

  it("keeps an order on a pirate or the derelict while there are miners aboard", async () => {
    // Their ids read like a block of a rock ("pirate:1"), which is what miners are sent to.
    const { w, ship } = await carrier("miner", 2);
    for (const id of ["pirate:1", "derelict:1"]) {
      const foe = w.addPilot(id, ship.x + 600, ship.y);
      ship.focusTargetId = foe.id;
      seconds(w, 2);
      expect(ship.focusTargetId).toBe(foe.id);
      foe.hp = 0;
    }
  });

  it("lasers move up to hit what they are ordered onto, and only that", async () => {
    const { w, ship, drones } = await carrier("laser", 2);
    const foe = w.addPlayer("b", ship.x, ship.y + 700);
    foe.hp = foe.maxHp = 1000;
    seconds(w, 5);
    expect(foe.hp).toBe(1000);
    ship.focusTargetId = foe.id;
    seconds(w, 6);
    expect(foe.hp).toBeLessThan(940);
    ship.focusTargetId = "";
    seconds(w, 4);
    for (const u of drones) expect(Math.hypot(u.x - ship.x, u.y - ship.y)).toBeLessThan(200);
  });

  it("shielders stay with their ship, whatever it is ordered onto", async () => {
    const { w, ship, drones } = await carrier("shielder", 2);
    const foe = w.addPlayer("b", ship.x, ship.y + 500);
    foe.hp = foe.maxHp = 1e6;
    ship.focusTargetId = foe.id;
    seconds(w, 6);
    for (const u of drones) expect(Math.hypot(u.x - ship.x, u.y - ship.y)).toBeLessThan(200);
  });

  it("lasers get around a rock on the way to what they are ordered onto", async () => {
    const { w, ship, drones } = await carrier("laser", 1);
    w.addRock(ship.x + 300, ship.y, 100);
    const foe = w.addPlayer("b", ship.x + 850, ship.y);
    foe.hp = foe.maxHp = 1000;
    ship.focusTargetId = foe.id;
    seconds(w, 10);
    expect(foe.hp).toBeLessThan(960);
    expect(drones[0]!.hp).toBe(drones[0]!.maxHp);
  });

  it("escorts hold formation near an enemy and leave when it does", async () => {
    const { w } = await carrier("shielder", 6);
    for (const gx of [-1, 1]) w.addModule("a", "bay", gx, 0);
    const foe = w.addPilot("b", 3600, 3000);
    foe.invulnerableUntil = 1e12;
    seconds(w, 3);
    for (const u of ids(w)) {
      expect(u.docked).toBe(false);
      expect(Math.hypot(u.x - 3000, u.y - 3000)).toBeGreaterThan(60); // close in, but off the hull
    }
    foe.hp = 0;
    seconds(w, 6);
    expect(deployed(w)).toBe(0);
  });

  it("don't chase past control range, even on orders", async () => {
    const { w, ship } = await carrier("rammer", 4);
    const foe = w.addPilot("b", 3000 + CONTROL_RANGE + 60, 3000);
    foe.invulnerableUntil = 1e12;
    ship.focusTargetId = "b";
    seconds(w, 2);
    expect(deployed(w)).toBe(0);
  });

  it("charging a jump calls everyone in, and those aboard go along", async () => {
    const { w, ship, drones } = await carrier("gunner", 4);
    w.addPilot("b", 3500, 3000).invulnerableUntil = 1e12;
    seconds(w, 3);
    expect(deployed(w)).toBe(4);
    for (let i = 0; i < 90; i++) {
      w.pushInput("a", 20_000, 3000, { charge: true });
      w.tick();
    }
    expect(deployed(w)).toBe(0);
    for (const u of drones) expect(u.hp).toBe(u.maxHp);
    const { x } = ship;
    w.pushInput("a", 20_000, 3000, { jump: true });
    w.tick();
    expect(ship.x - x).toBeCloseTo(JUMP_RANGE_MAX, 0);
    expect(deployed(w)).toBe(0);
  });

  it("drones still out at the jump are left behind, and fly after the ship", async () => {
    const { w, ship, drones } = await carrier("gunner", 4);
    const foe = w.addPilot("b", 3500, 3000);
    foe.invulnerableUntil = 1e12;
    seconds(w, 3);
    const spots = drones.map((u) => ({ x: u.x, y: u.y }));
    for (let i = 0; i < 6; i++) {
      w.pushInput("a", 0, 3000, i < 5 ? { charge: true } : { jump: true });
      w.tick();
    }
    expect(ship.x).toBeLessThan(2850);
    expect(deployed(w)).toBeGreaterThan(0);
    drones.forEach((u, i) => u.docked || expect(Math.hypot(u.x - spots[i]!.x, u.y - spots[i]!.y)).toBeLessThan(150));
    foe.hp = 0;
    seconds(w, 6);
    expect(deployed(w)).toBe(0);
  });

  it("repair drones launch for a damaged module and mend it", async () => {
    const { w, ship } = await carrier("repair", 1);
    ship.credits = 10;
    const m = w.addModule("a", "armor", 2, 0);
    m.hp = m.maxHp - 40;
    seconds(w, 5);
    expect(m.hp).toBe(m.maxHp);
    seconds(w, 3);
    expect(deployed(w)).toBe(0);
  });

  it("repair drones let go of a patient that has docked", async () => {
    const { w, ship, drones } = await carrier("repair", 1);
    ship.credits = 100;
    const m = w.addModule("a", "armor", 2, 0);
    m.hp = 20;
    seconds(w, 1);
    const [medic] = drones;
    expect(medic!.docked).toBe(false);
    const patient = w.addUnit("a", "gunner", medic!.x, medic!.y);
    patient.docked = true;
    patient.hp = 5;
    medic!.targetId = patient.id;
    seconds(w, 0.2);
    expect(medic!.targetId).toBe(m.id);
  });

  it("miners work a rock and come back when it is spent", async () => {
    const { w } = await carrier("miner", 3);
    const rock = w.addRock(3350, 3000, 36, 1);
    seconds(w, 9);
    expect(rock.faces()).toEqual([]);
    seconds(w, 4);
    expect(deployed(w)).toBe(0);
  });

  it("miners carry a load home, and are paid when they dock", async () => {
    const { w, ship, drones } = await carrier("miner", 1);
    w.addRock(3300, 3000, 60, 50);
    const load = UNIT_KIND_META.miner!.cargo!;
    const paid = () => w.ctx.creditAccrual.get(ship.id) ?? 0;
    let most = 0;
    for (let i = 0; i < 20 * TICK_RATE_HZ; i++) {
      const before = paid();
      w.tick();
      const m = drones[0]!;
      most = Math.max(most, m.hold);
      if (paid() > before) expect([m.docked, m.hold, m.cargo]).toEqual([true, 0, 0]);
    }
    expect(most).toBeCloseTo(load, 3);
    expect(paid()).toBeGreaterThanOrEqual(2 * load);
    expect(paid() / load).toBeCloseTo(Math.round(paid() / load), 3);
  });

  it("a miner shot down drops what it carried", async () => {
    const { w, drones } = await carrier("miner", 1);
    w.addRock(3300, 3000, 60, 50);
    for (let i = 0; i < 300 && drones[0]!.cargo < 5; i++) w.tick();
    drones[0]!.hp = 0;
    w.tick();
    const wreck = [...w.state.wreckages.values()][0]!;
    expect(wreck.credits).toBe(5);
    const b = w.addPlayer("b", wreck.x, wreck.y);
    w.tick();
    expect(b.credits).toBe(5);
  });

  it("a full miner gets clear of its rock whichever side it is on", async () => {
    const { w, ship, drones } = await carrier("miner", 2);
    for (const x of [-1, -2]) w.addModule("a", "bay", x, 0);
    w.addRock(3000 + 260, 3000 + 260, 60, 50);
    for (let i = 0; i < 25 * TICK_RATE_HZ; i++) w.tick();
    expect(w.ctx.creditAccrual.get(ship.id) ?? 0).toBeGreaterThan(40);
    expect(drones.every((d) => d.returnSeconds < 5)).toBe(true);
  });

  it("get home around another ship, even one on the move", async () => {
    for (const moving of [false, true]) {
      const w = await createTestWorld();
      w.addPlayer("a", 5000, 5000);
      w.addPilot("b", 5000, 5400);
      // A hull with a notch facing the drone.
      for (const [x, y] of [[-1, 0], [1, 0], [-1, 1], [1, 1], [-1, 2], [1, 2], [0, -1]] as const) w.addModule("b", "hull", x, y);
      const miner = w.addUnit("a", "miner", 5000, 5500);
      miner.returning = true;
      for (let i = 0; i < 30 * 8; i++) {
        if (moving) w.pushInput("b", 5000, 9000);
        w.tick();
      }
      expect(miner.docked).toBe(true);
    }
  });

  it("get home from a pocket in someone's hull", async () => {
    const w = await createTestWorld();
    w.addPlayer("a", 5000, 5000);
    w.addPlayer("b", 5000, 5400);
    for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [-1, 1], [-1, 2], [1, 1], [1, 2], [0, 3], [-1, 3], [1, 3]] as const) w.addModule("b", "hull", x, y);
    const middle = [...w.state.modules.values()].filter((m) => m.gy === 2);
    const miner = w.addUnit("a", "miner", 5000, (middle[0]!.y + middle[1]!.y) / 2);
    miner.returning = true;
    for (let i = 0; i < 30 * 10 && !miner.docked; i++) w.tick();
    expect(miner.docked).toBe(true);
  });

  it("spill out as orphans when their ship dies, docked ones included", async () => {
    const { w, ship } = await carrier("gunner", 6);
    ship.hp = 0;
    w.tick();
    expect(deployed(w)).toBe(6);
    for (const u of ids(w)) {
      expect(u.wreckageId).not.toBe("");
      expect(w.bodyRefs.get(u.id)!.body.isEnabled()).toBe(true);
    }
    // Whoever claims the wreck takes them aboard.
    w.addPilot("b", 3000, 3010);
    seconds(w, 7); // a few take just over 5
    expect(ids(w).every((u) => u.ownerId === "b" && u.docked)).toBe(true);
  });

  it("dock while the ship pushes against a rock", async () => {
    const { w, ship, drones } = await carrier("gunner", 2);
    w.addRock(3230, 3000, 200);
    const foe = w.addPilot("b", 3000, 3500);
    foe.invulnerableUntil = 1e12;
    const push = (s: number) => {
      for (let i = 0; i < s * TICK_RATE_HZ; i++) {
        w.pushInput("a", 9000, 3000);
        w.tick();
      }
    };
    push(1);
    expect(deployed(w)).toBe(2);
    foe.hp = 0;
    push(4);
    expect(ship.x).toBeLessThan(3080);
    for (const u of drones) expect(u.docked).toBe(true);
  });

  it("get in even when something keeps them from the bay", async () => {
    const { w, drones } = await carrier("gunner", 1);
    const [u] = drones as [Unit];
    const { body } = w.bodyRefs.get(u.id)!;
    const foe = w.addPilot("b", 3500, 3000);
    foe.invulnerableUntil = 1e12;
    seconds(w, 1);
    foe.hp = 0;
    const heldFor = (s: number) => {
      for (let i = 0; i < s * TICK_RATE_HZ && !u.docked; i++) {
        body.setTranslation({ x: 3130, y: 3000 }, true);
        w.tick();
      }
    };
    heldFor(4);
    expect(u.docked).toBe(false);
    heldFor(5);
    expect(u.docked).toBe(true);
  });

  it.each(["miner", "repair"])("a %s launched at the edge of its ship's reach stays on the job", async (kind) => {
    const { w, ship, drones } = await carrier(kind, 1);
    ship.rotation = 2;
    ship.credits = 10;
    for (let i = 1; i <= 4; i++) w.addModule("a", i === 4 ? "bay" : "hull", -i, 0);
    let done: () => boolean;
    if (kind === "repair") {
      for (let i = 1; i <= 3; i++) w.addModule("a", "hull", i, 0);
      const hurt = w.addModule("a", "armor", 4, 0);
      hurt.hp = 60;
      done = () => hurt.hp >= hurt.maxHp;
    } else {
      const at = { x: 3000 + Math.cos(2) * 700, y: 3000 + Math.sin(2) * 700 };
      const rock = w.addRock(at.x, at.y, 40, 10);
      const before = rock.minerals;
      done = () => rock.minerals < before;
    }
    let launches = 0;
    let wasDocked = true;
    for (let i = 0; i < 25 * TICK_RATE_HZ && !done(); i++) {
      w.tick();
      if (wasDocked && !drones[0]!.docked) launches++;
      wasDocked = drones[0]!.docked;
    }
    expect(done()).toBe(true);
    expect(launches).toBe(1);
  });

  it("orphans dying don't free up supply their old owner no longer uses", async () => {
    const { w, ship, drones } = await carrier("gunner", 1);
    drones[0]!.docked = false;
    drones[0]!.wreckageId = "w1";
    ship.supplyUsed = 4;
    drones[0]!.hp = 0;
    w.tick();
    expect(ship.supplyUsed).toBe(4);
  });
});
