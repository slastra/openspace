import { describe, expect, it } from "vitest";
import {
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MAX,
  JUMP_RANGE_MIN,
  JUMP_CRASH_CORE_MOST,
  JUMP_CRASH_CORE_TOUGHNESS,
  PLAYER_SPEED,
  jumpCooldownTicks,
} from "@openspace/shared";
import { createTestWorld, type TestWorld } from "./testWorld.js";

const FAR = 20_000;
/** Charge for `ticks`, then let go, toward (FAR, y). */
function jump(w: TestWorld, id: string, ticks: number, y = 3000) {
  charge(w, id, ticks, y);
  release(w, id, y);
}

function charge(w: TestWorld, id: string, ticks: number, y = 3000) {
  for (let i = 0; i < ticks; i++) {
    w.pushInput(id, FAR, y, { charge: true });
    w.tick();
  }
}

function release(w: TestWorld, id: string, y = 3000) {
  w.pushInput(id, FAR, y, { jump: true });
  w.tick();
}

describe("space jump", () => {
  it("moves the ship and its modules at once, without it counting as speed", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    const m = w.addModule("a", "armor", 1, 0);
    jump(w, "a", JUMP_FULL_CHARGE_TICKS);
    expect(ship.jumpCount).toBe(1);
    expect(ship.x).toBeGreaterThan(3000 + JUMP_RANGE_MAX);
    expect(Math.hypot(ship.movedVx, ship.movedVy)).toBeLessThan(PLAYER_SPEED);
    expect(Math.hypot(m.x - ship.x, m.y - ship.y)).toBeCloseTo(32, 1);
    const { x } = ship;
    w.pushInput("a", FAR, 3000);
    w.tick();
    expect(ship.x - x).toBeLessThan(PLAYER_SPEED / 20);
  });

  it("holds a client that skips sequence numbers to the clock", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    const queue = w.inputQueues.get("a")!;
    const send = (seq: number, flags: { charge?: boolean; jump?: boolean }) => {
      queue.push({ seq, targetX: FAR, targetY: 3000, charge: false, jump: false, weight: 0, ...flags });
      w.tick();
    };
    send(1, { charge: true });
    send(1000, { jump: true }); // claims a full charge after one tick
    expect(ship.jumpCount).toBe(1);
    expect(ship.x - 3000).toBeLessThan(JUMP_RANGE_MIN + 0.4 * (JUMP_RANGE_MAX - JUMP_RANGE_MIN));
    // Claims the cooldown is long over, again and again.
    let ticks = 0;
    for (let seq = 5000; ship.jumpCount === 1; seq += 1000) {
      send(seq, { charge: true });
      send(seq + 500, { jump: true });
      ticks += 2;
    }
    expect(ticks).toBeGreaterThan(jumpCooldownTicks(0) - 15);
  });

  it("throws enemy drones back unharmed, and leaves its own alone", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    w.addPilot("b", 3200, 5000).invulnerableUntil = 1e12;
    w.holdEscorts("b");
    for (let i = 0; i < JUMP_MIN_CHARGE_TICKS; i++) {
      w.pushInput("a", FAR, 3000, { charge: true });
      w.tick();
    }
    const near = w.addUnit("b", "miner", ship.x + JUMP_RANGE_MIN + 60, 3000);
    const far = w.addUnit("b", "miner", ship.x + JUMP_RANGE_MIN + 500, 3000);
    const farX = far.x;
    w.pushInput("a", FAR, 3000, { jump: true });
    w.tick();
    const gap = near.x - ship.x;
    for (let i = 0; i < 9; i++) {
      w.pushInput("a", ship.x, 3000);
      w.tick();
    }
    expect(near.x - ship.x).toBeGreaterThan(gap + 60);
    expect(near.hp).toBe(near.maxHp);
    expect(far.x).toBeLessThanOrEqual(farX);
  });

  it("lands clear of an ally, and of a ship that has only just spawned", async () => {
    for (const how of ["ally", "fresh"] as const) {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      const other = w.addPilot("b", 3000 + JUMP_RANGE_MIN + 20, 3000);
      const hull = w.addModule("b", "hull", 0, 1);
      if (how === "ally") ship.alliance = other.alliance = "x";
      else other.invulnerableUntil = Infinity;
      jump(w, "a", JUMP_MIN_CHARGE_TICKS);
      expect(ship.jumpCount).toBe(1);
      expect(ship.x).toBeLessThan(other.x - 60);
      expect([ship.hp, other.hp, hull.hp]).toEqual([ship.maxHp, other.maxHp, hull.maxHp]);
      expect(other.crashCount).toBe(0);
    }
  });

  describe("into another ship", () => {
    /** "a" with armor on its bow, and "b" with a row of hull toward it, set
     *  so that the armor lands `cells` deep into that row. */
    async function crash(cells: number) {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      const armor = w.addModule("a", "armor", 1, 0);
      charge(w, "a", JUMP_MIN_CHARGE_TICKS);
      const other = w.addPlayer("b", ship.x + JUMP_RANGE_MIN + 32 * (5 - cells), 3000);
      const row = [1, 2, 3].map((n) => w.addModule("b", "hull", -n, 0));
      release(w, "a");
      return { w, ship, armor, other, row };
    }

    it("trades HP with the part it lands on, and the weaker one is destroyed", async () => {
      const { ship, armor, other, row } = await crash(1);
      expect(row.map((m) => m.hp > 0)).toEqual([true, true, false]);
      expect(armor.hp).toBeCloseTo(armor.maxHp - row[2]!.maxHp, 0);
      expect([ship.hp, other.hp]).toEqual([ship.maxHp, other.maxHp]);
      expect([ship.crashCount, other.crashCount]).toEqual([1, 1]);
    });

    it("plows through everything on its way in, until it has nothing left", async () => {
      const { armor, row, other } = await crash(3);
      // Three hulls of 70, then 70 left for the core behind them.
      expect(row.every((m) => m.hp <= 0)).toBe(true);
      expect(armor.hp).toBeGreaterThan(0);
      expect(other.hp).toBe(other.maxHp);
      const deeper = await crash(4);
      expect(deeper.armor.hp).toBe(0);
      expect(deeper.other.hp).toBeCloseTo(deeper.other.maxHp - 70 / JUMP_CRASH_CORE_TOUGHNESS, 0);
      expect(deeper.ship.hp).toBe(deeper.ship.maxHp);
    });

    it("gives the reactor of the ship that jumped no extra toughness", async () => {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      charge(w, "a", JUMP_MIN_CHARGE_TICKS);
      const other = w.addPlayer("b", ship.x + JUMP_RANGE_MIN, 3000);
      release(w, "a");
      expect(ship.hp).toBe(0);
      expect(other.hp).toBeCloseTo(other.maxHp - ship.maxHp / JUMP_CRASH_CORE_TOUGHNESS, 0);
    });

    it("takes only so much of a healthy reactor, however much armor comes through it", async () => {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      const spear = [1, 2, 3, 4, 5, 6].map((gx) => w.addModule("a", "armor", gx, 0));
      charge(w, "a", JUMP_MIN_CHARGE_TICKS);
      // Their reactor ends up where the middle of the spear lands.
      const other = w.addPlayer("b", ship.x + JUMP_RANGE_MIN + 32 * 3, 3000);
      release(w, "a");
      expect(other.hp).toBeCloseTo(other.maxHp * (1 - JUMP_CRASH_CORE_MOST), 0);
      // Every plate that met it paid for it, also those that got nothing more out of it.
      expect(spear.filter((m) => m.hp <= 0).length).toBeGreaterThanOrEqual(4);
      expect(ship.hp).toBe(ship.maxHp);
      // The next crash takes as much again.
      w.ctx.crashedUntil.clear();
      w.addPilot("c", other.x - JUMP_RANGE_MIN - 32 * 3, 3000 + 0.01);
      for (const gx of [1, 2, 3, 4, 5, 6]) w.addModule("c", "armor", gx, 0);
      jump(w, "c", JUMP_MIN_CHARGE_TICKS);
      expect(other.hp).toBeCloseTo(other.maxHp * (1 - 2 * JUMP_CRASH_CORE_MOST), 0);
    });

    it("leaves alone a ship it jumps clean through", async () => {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      const other = w.addPilot("b", 3000 + JUMP_RANGE_MAX / 2, 3000);
      const parts = [-1, 1, 2].map((gx) => w.addModule("b", "hull", gx, 0));
      jump(w, "a", JUMP_FULL_CHARGE_TICKS);
      expect(ship.x).toBeGreaterThan(other.x + 1000);
      expect(parts.every((m) => m.hp === m.maxHp)).toBe(true);
      expect(other.crashCount).toBe(0);
    });

    it("kills the pilot whose reactor gives out, and credits the other", async () => {
      const w = await createTestWorld();
      const ship = w.addPilot("a", 3000, 3000);
      const armor = w.addModule("a", "armor", 1, 0);
      charge(w, "a", JUMP_MIN_CHARGE_TICKS);
      const other = w.addPlayer("b", ship.x + JUMP_RANGE_MIN + 32, 3000);
      other.hp = 40;
      release(w, "a");
      expect(other.hp).toBe(0);
      expect(armor.hp).toBeCloseTo(armor.maxHp - 40 * JUMP_CRASH_CORE_TOUGHNESS, 0);
      expect(ship.hp).toBe(ship.maxHp);
      expect(w.ctx.killsByPlayer.get("a")).toBe(1);
    });
  });

  it("starts fresh after a death", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    jump(w, "a", 10);
    expect(ship.jumpReadySeq).toBeGreaterThan(0);
    ship.hp = 0;
    w.tick();
    w.tick();
    expect(ship).toMatchObject({ chargeSeq: 0, jumpReadySeq: 0 });
  });
});
