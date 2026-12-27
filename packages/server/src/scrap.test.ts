import { expect, it } from "vitest";
import { DRONE_SCRAP_SHARE, UNIT_KIND_META } from "@openspace/shared";
import { scrapDrone } from "./simulation.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const scrap = (w: TestWorld, kind: string) => scrapDrone(w.state, w.bodyRefs, w.phys, w.ctx, "a", kind);

it("scraps the drone its pilot will miss least, for part of its cost", async () => {
  const w = await createTestWorld();
  const ship = w.addPlayer("a", 3000, 3000);
  w.addPlayer("b", 6000, 3000);
  const [whole, hurt, loaded, grounded] = [0, 1, 2, 3].map(() => w.addUnit("a", "miner", 3000, 3000));
  hurt!.hp = hurt!.maxHp / 2;
  loaded!.hp = 1;
  loaded!.hold = 5;
  grounded!.grounded = true;
  w.addUnit("b", "miner", 3000, 3000);
  ship.supplyUsed = 4;
  ship.ownedUnitCount = 4;
  const { credits } = ship;
  const full = Math.floor(UNIT_KIND_META.miner!.cost * DRONE_SCRAP_SHARE);
  const left = () => [whole, hurt, loaded, grounded].filter((u) => w.state.units.has(u!.id));
  expect(scrap(w, "miner")).toBe(full);
  expect(left()).toEqual([whole, hurt, loaded]);
  expect(ship.credits).toBe(credits + full);
  expect(ship.supplyUsed).toBe(3);
  expect(ship.ownedUnitCount).toBe(3);
  expect(w.bodyRefs.has(grounded!.id)).toBe(false);
  expect(scrap(w, "miner")).toBeLessThan(full);
  expect(left()).toEqual([whole, loaded]);
  scrap(w, "miner");
  scrap(w, "miner");
  expect(scrap(w, "miner")).toBeNull();
  expect(w.state.units.size).toBe(1);
});

it("pays nothing for a captured drone, or to the dead", async () => {
  const w = await createTestWorld();
  const ship = w.addPlayer("a", 3000, 3000);
  w.addUnit("a", "laser", 3000, 3000).captured = true;
  expect(scrap(w, "laser")).toBe(0);
  w.addUnit("a", "laser", 3000, 3000);
  ship.hp = 0;
  expect(scrap(w, "laser")).toBeNull();
});
