import { describe, expect, it } from "vitest";
import { MODULE_CELL, cellToWorld } from "@openspace/shared";
import { createTestWorld } from "./testWorld.js";

const ARM = [1, 2, 3];

describe("ships in contact", () => {
  it("don't stay inside each other when they turn", async () => {
    const w = await createTestWorld();
    const a = w.addPlayer("a", 6000, 6000);
    const b = w.addPlayer("b", 6000, 6070);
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
