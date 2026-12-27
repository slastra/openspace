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
