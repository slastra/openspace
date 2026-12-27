import { MODULE_RADIUS, PLAYER_CONTACT_RADIUS, type Player, cellToWorld } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { bossDesign } from "./pirate-designs.js";
import { hullOf } from "./simulation.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

/** How far two ships are sunk into each other. */
function overlap(w: TestWorld, a: Player, b: Player): number {
  const cells = (p: Player) => [
    { x: p.x, y: p.y, r: PLAYER_CONTACT_RADIUS },
    ...hullOf(w.ctx, p.id).modules.map((m) => ({ ...cellToWorld(p, m.gx, m.gy), r: MODULE_RADIUS })),
  ];
  let deepest = 0;
  const ofB = cells(b);
  for (const p of cells(a)) {
    for (const q of ofB) deepest = Math.max(deepest, p.r + q.r - Math.hypot(p.x - q.x, p.y - q.y));
  }
  return deepest;
}

describe("big ships in contact", () => {
  it("doesn't rattle a small ship pressed against a turning Dreadnought", async () => {
    const w = await createTestWorld();
    const small = w.addPilot("small", 11_580, 12_000);
    const big = w.addPlayer("big", 12_000, 12_000);
    for (const m of bossDesign(4).modules) w.addModule("big", m.kind, m.gx, m.gy);
    let last = { x: small.x, y: small.y };
    let speed = { x: 0, y: 0 };
    let change = { x: 0, y: 0 };
    let rattles = 0;
    let touching = 0;
    for (let t = 0; t < 200; t++) {
      for (const part of [small, big, ...w.state.modules.values()]) part.hp = part.maxHp;
      w.pushInput("small", big.x, big.y);
      w.pushInput("big", big.x + Math.cos(t / 20) * 600, big.y + Math.sin(t / 20) * 600);
      w.tick();
      const now = { x: small.x - last.x, y: small.y - last.y };
      const d = { x: now.x - speed.x, y: now.y - speed.y };
      const thrown = Math.hypot(small.kickVx, small.kickVy) > 0;
      if (!thrown && Math.hypot(d.x, d.y) > 2 && d.x * change.x + d.y * change.y < 0) rattles++;
      const sunk = overlap(w, small, big);
      if (sunk > 0) touching++;
      expect(sunk).toBeLessThan(1);
      last = { x: small.x, y: small.y };
      speed = now;
      change = d;
    }
    expect(touching).toBeGreaterThan(100);
    expect(rattles).toBeLessThan(10);
  });
});
