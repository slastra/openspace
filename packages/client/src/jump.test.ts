import { hullWeight } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { JUMP_RANGE_MIN } from "@openspace/shared";
import { createTestWorld } from "../../server/src/testWorld.js";
import { LocalPrediction } from "./prediction.js";

// The real predictor against the real server simulation.

const FAR = 20_000;
/** Heavy and lopsided. */
const HULL = [
  ["hull", 1, 0], ["armor", 2, 0], ["turret", 2, 1], ["armor", 3, 0], ["bay", 0, 1], ["armor", -1, 1],
] as const;

describe("predicted space jump", () => {
  it.each([
    ["open space", []],
    ["rocks where it lands", [[3900, 3040, 60], [3700, 2900, 40]]],
    ["a giant rock", [[4000, 3000, 252]]],
  ] as [string, [number, number, number][]][])("lands where the client predicted, in %s", async (_name, rocks) => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    ship.invulnerableUntil = 1e12;
    for (const [kind, gx, gy] of HULL) w.addModule("a", kind, gx, gy);
    const hull = [...w.state.modules.values()];
    const obstacles = rocks.map(([x, y, radius]) => {
      w.addAsteroid(x, y, radius, 60_000);
      return { x, y, radius };
    });
    const client = new LocalPrediction(3000, 3000, { hull: () => hull, obstacles: () => obstacles });
    const weight = hullWeight([...w.state.modules.values()]);
    // The server hears each input 5 ticks after the client made it.
    const wire: Parameters<typeof w.inputQueues.set>[1] = [];
    let worst = 0;
    let slid = 0;
    let jumps = 0;
    for (let i = 0; i < 90; i++) {
      if (i === 10) client.pressJump();
      if (i === 45) client.releaseJump();
      const before = client.position;
      wire.push(...client.step(1 / 30 + 1e-9, { x: FAR, y: 3100 }, weight));
      client.advanceDisplay(1 / 30);
      const jumped = client.takeJump();
      if (jumped) jumps++;
      else slid = Math.max(slid, Math.hypot(client.position.x - before.x, client.position.y - before.y));
      if (i < 5) continue;
      w.inputQueues.get("a")!.push(wire.shift()!);
      w.tick();
      client.onServerUpdate(ship.x, ship.y, ship.rotation, ship.lastProcessedInputSeq, ship.coastedSteps, ship);
      worst = Math.max(worst, client.lastReconcileDrift);
    }
    expect(jumps).toBe(1);
    expect(ship.jumpCount).toBe(1);
    expect(worst).toBeLessThan(0.1);
    expect(slid).toBeLessThan(25); // the display cuts over instead of sliding
  });

  it("survives its input being skipped, on both sides", async () => {
    const w = await createTestWorld();
    const ship = w.addPilot("a", 3000, 3000);
    const client = new LocalPrediction(3000, 3000);
    const send = (n: number) => {
      for (let i = 0; i < n; i++) w.inputQueues.get("a")!.push(...client.step(1 / 30 + 1e-9, { x: FAR, y: 3000 }, 0));
    };
    const sync = () => {
      w.tick();
      client.onServerUpdate(ship.x, ship.y, ship.rotation, ship.lastProcessedInputSeq, ship.coastedSteps, ship);
    };
    client.pressJump();
    for (let i = 0; i < 20; i++) {
      send(1);
      sync();
    }
    for (let i = 0; i < 3; i++) w.tick(); // three late inputs: the server coasts
    client.releaseJump();
    send(5); // the jump is the first of these, and gets skipped
    sync();
    expect(ship.jumpCount).toBe(1);
    // Off by no more than the late steps, which the server had to guess at.
    expect(client.lastReconcileDrift).toBeLessThan(20);
    for (let i = 0; i < 6; i++) {
      send(1);
      sync();
      expect(client.lastReconcileDrift).toBeLessThan(0.1);
    }
    expect(ship.jumpCount).toBe(1);
  });

  it("a quick tap makes the shortest jump", async () => {
    const client = new LocalPrediction(3000, 3000);
    client.pressJump();
    client.releaseJump();
    let jumped = null;
    for (let i = 0; i < 10 && !jumped; i++) {
      client.step(1 / 30 + 1e-9, { x: FAR, y: 3000 }, 0);
      jumped = client.takeJump();
    }
    expect(jumped!.to.x - jumped!.from.x).toBeCloseTo(JUMP_RANGE_MIN);
    client.pressJump();
    client.releaseJump(); // cooling down: forgotten, not saved up
    for (let i = 0; i < 300; i++) client.step(1 / 30 + 1e-9, { x: FAR, y: 3000 }, 0);
    expect(client.takeJump()).toBeNull();
  });
});
