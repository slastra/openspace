import { describe, expect, it } from "vitest";
import {
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MAX,
  JUMP_RANGE_MIN,
  PLAYER_SPEED,
  jumpCooldownTicks,
} from "@openspace/shared";
import { createTestWorld, type TestWorld } from "./testWorld.js";

const FAR = 20_000;
/** Charge for `ticks`, then let go, toward (FAR, y). */
function jump(w: TestWorld, id: string, ticks: number, y = 3000) {
  for (let i = 0; i < ticks; i++) {
    w.pushInput(id, FAR, y, { charge: true });
    w.tick();
  }
  w.pushInput(id, FAR, y, { jump: true });
  w.tick();
}

describe("space jump", () => {
  it("moves the ship and its modules at once, without it counting as speed", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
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
    const ship = w.addPlayer("a", 3000, 3000);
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
    const ship = w.addPlayer("a", 3000, 3000);
    w.addPlayer("b", 3200, 5000).invulnerableUntil = 1e12;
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

  it("doesn't land on another ship", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    const other = w.addPlayer("b", 3000 + JUMP_RANGE_MAX + 200, 3000);
    for (let gx = 1; gx <= 3; gx++) w.addModule("b", "armor", -gx, 0);
    jump(w, "a", JUMP_FULL_CHARGE_TICKS + 8);
    expect(ship.jumpCount).toBe(1);
    expect(other.x).toBeCloseTo(3000 + JUMP_RANGE_MAX + 200, 0);
    expect(ship.hp).toBe(ship.maxHp);
  });

  it("starts fresh after a death", async () => {
    const w = await createTestWorld();
    const ship = w.addPlayer("a", 3000, 3000);
    jump(w, "a", 10);
    expect(ship.jumpReadySeq).toBeGreaterThan(0);
    ship.hp = 0;
    w.tick();
    w.tick();
    expect(ship).toMatchObject({ chargeSeq: 0, jumpReadySeq: 0 });
  });
});
