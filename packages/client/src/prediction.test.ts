import { hullWeight } from "@openspace/shared";
import { createTestWorld } from "../../server/src/testWorld.js";
import { describe, expect, it } from "vitest";
import { TICK_DT, stepPlayer } from "@openspace/shared";
import { LocalPrediction } from "./prediction.js";

const IDLE = { chargeSeq: 0, jumpReadySeq: 0 };
const EAST = { x: 9000, y: 3000 };

/** The ship after `steps` ticks of flying east from the start. */
function after(steps: number) {
  let s = { x: 3000, y: 3000, rotation: 0 };
  const input = { seq: 0, targetX: EAST.x, targetY: EAST.y, charge: false, jump: false, weight: 0 };
  for (let i = 0; i < steps; i++) s = { ...s, ...stepPlayer(s, input, TICK_DT) };
  return s;
}

describe("LocalPrediction", () => {
  it("agrees with a server that coasted while an input was late", () => {
    const p = new LocalPrediction(3000, 3000);
    for (let i = 0; i < 5; i++) p.step(TICK_DT, EAST, 0);
    // Two inputs processed, plus one step on the old one while the third was
    // on its way: the server is where the third would have put it.
    const server = after(3);
    p.onServerUpdate(server.x, server.y, server.rotation, 2, 1, IDLE);
    expect(p.lastReconcileDrift).toBeLessThan(0.01);
    // Repaid: the third is acknowledged without moving the ship again.
    p.onServerUpdate(server.x, server.y, server.rotation, 3, 0, IDLE);
    expect(p.lastReconcileDrift).toBeLessThan(0.01);
  });
});

describe("a crash the pilot hears of late", () => {
  it("eases the screen into the bounce instead of jumping", () => {
    const p = new LocalPrediction(0, 0);
    for (let i = 0; i < 6; i++) p.step(TICK_DT, { x: 5000, y: 0 }, 0);
    p.advanceDisplay(TICK_DT);
    const before = p.position.x;
    p.onServerUpdate(before - 80, 0, 0, 6, 0, { ...IDLE, kickVx: -300, kickVy: 0 });
    let last = before;
    let back = before;
    for (let frame = 0; frame < 20; frame++) {
      p.step(1 / 60, { x: 5000, y: 0 }, 0);
      p.advanceDisplay(1 / 60);
      expect(Math.abs(p.position.x - last)).toBeLessThan(20);
      last = p.position.x;
      back = Math.min(back, last);
    }
    expect(back).toBeLessThan(before - 30);
  });
});

describe("predicting a ship among rocks", () => {
  it.each<[string, number, number, boolean, number]>([
    ["into the mouth of a crater and along its wall", 3000, 3060, false, 0.25],
    ["through a tunnel two blocks wide", 3000, 3000, false, 0.1],
    ["against a flank, sliding off", 3000, 3300, false, 0.1],
    // It hears of each block a few ticks late.
    ["digging as it goes", 3000, 3060, true, 1.5],
  ])("ends where the server has it: %s", async (_name, x, y, digs, most) => {
    const w = await createTestWorld();
    const rock = w.addRock(3700, 3000, 400);
    const carve = (cx: number, cy: number, r: number) => {
      const { grid } = rock;
      for (let i = 0; i < grid.fill.length; i++) {
        if (Math.hypot(grid.cellX(i) - cx, grid.cellY(i) - cy) < r) rock.left[i] = grid.fill[i] = 0;
      }
    };
    carve(3350, 3000, 150);
    for (let at = 3350; at < 4200; at += 20) carve(at, 3000, 52);
    const left = rock.left.slice();
    const fill = rock.grid.fill.slice();
    const ship = w.addPilot("a", x, y);
    ship.invulnerableUntil = 1e12;
    w.addModule("a", "hull", -1, 0);
    w.addModule("a", "armor", -2, 0);
    const hull = [...w.state.modules.values()];
    const client = new LocalPrediction(x, y, { hull: () => hull, rocks: () => [rock.grid] });
    const weight = hullWeight(hull);
    const wire: ReturnType<typeof client.step> = [];
    let worst = 0;
    for (let i = 0; i < 260; i++) {
      wire.push(...client.step(1 / 30 + 1e-9, { x: 20_000, y }, weight));
      if (i < 5) continue;
      w.inputQueues.get("a")!.push(wire.shift()!);
      w.tick();
      if (!digs) {
        rock.left.set(left);
        rock.grid.fill.set(fill);
      }
      client.onServerUpdate(ship.x, ship.y, ship.rotation, ship.lastProcessedInputSeq, ship.coastedSteps, ship);
      worst = Math.max(worst, client.lastReconcileDrift);
      expect(rock.grid.isSolid(ship.x, ship.y)).toBe(false);
    }
    expect(worst).toBeLessThan(most);
  });
});
