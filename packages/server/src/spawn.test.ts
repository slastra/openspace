import { UNIT_KIND_META, SPAWN_NEAR_PILOTS, WORLD_WIDTH } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { RockField } from "./rock-field.js";
import { openSpawnPoint } from "./spawning.js";
import { createTestWorld } from "./testWorld.js";

describe("where a pilot starts", () => {
  it("is a jump or two from somebody, and in the middle when there is nobody", async () => {
    const w = await createTestWorld();
    const middle = openSpawnPoint(w.state, w.ctx.grids.rocks, "a");
    expect(Math.hypot(middle.x - WORLD_WIDTH / 2, middle.y - WORLD_WIDTH / 2)).toBeLessThan(3000);
    w.addPilot("b", 9000, 60_000);
    // Pirates are no company.
    w.addPlayer("pirate:1", 60_000, 9000);
    for (let i = 0; i < 30; i++) {
      const at = openSpawnPoint(w.state, w.ctx.grids.rocks, "a");
      const d = Math.hypot(at.x - 9000, at.y - 60_000);
      expect(d).toBeGreaterThan(SPAWN_NEAR_PILOTS * 0.3);
      expect(d).toBeLessThan(SPAWN_NEAR_PILOTS * 2);
    }
  });

  it("is near an ally before anybody else", async () => {
    const w = await createTestWorld();
    const [me, , ally] = [w.addPilot("a", 36_000, 36_000), w.addPilot("b", 9000, 60_000), w.addPilot("c", 60_000, 60_000)];
    me.alliance = ally.alliance = "x";
    for (let i = 0; i < 20; i++) {
      const at = openSpawnPoint(w.state, w.ctx.grids.rocks, "a");
      expect(Math.hypot(at.x - 60_000, at.y - 60_000)).toBeLessThan(SPAWN_NEAR_PILOTS * 2);
    }
  });

  it("is beside a mineral patch, and never in a rock", async () => {
    const w = await createTestWorld();
    new RockField(w.ctx.grids.rocks).fill();
    w.addPilot("b", 30_000, 40_000);
    for (let i = 0; i < 40; i++) {
      const at = openSpawnPoint(w.state, w.ctx.grids.rocks, "a");
      expect(w.ctx.grids.rocks.near(at.x, at.y, 40)).toEqual([]);
      expect(w.ctx.grids.rocks.nearestOre(at.x, at.y, UNIT_KIND_META.miner!.miningRange!)).not.toBeNull();
    }
  });
});
