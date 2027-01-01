import { expect, it } from "vitest";
import { DRONE_SCRAP_SHARE, UNIT_KIND_META, dronePrice } from "@openspace/shared";
import { scrapDrone } from "./fleet.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

/** The gold scrapping one gave back, or null if there was none to scrap. */
const scrap = (w: TestWorld, kind: string) => scrapDrone(w.state, w.bodyRefs, w.phys, w.ctx, "a", kind)?.gold ?? null;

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

it("gives back the same share of a drone's ore as of its gold", async () => {
  const w = await createTestWorld();
  const ship = w.addPlayer("a", 3000, 3000);
  const gunner = w.addUnit("a", "gunner", 3000, 3000);
  const price = dronePrice("gunner");
  expect(price.ore).toBe("iron");
  expect(scrapDrone(w.state, w.bodyRefs, w.phys, w.ctx, "a", "gunner")).toEqual({
    gold: Math.floor(price.gold * DRONE_SCRAP_SHARE),
    ore: "iron",
    amount: Math.floor(price.amount * DRONE_SCRAP_SHARE),
  });
  expect(ship.iron).toBe(Math.floor(price.amount * DRONE_SCRAP_SHARE));
  expect(w.state.units.has(gunner.id)).toBe(false);
  // One taken from a wreck was free, ore and all.
  w.addUnit("a", "gunner", 3000, 3000).captured = true;
  scrapDrone(w.state, w.bodyRefs, w.phys, w.ctx, "a", "gunner");
  expect(ship.iron).toBe(Math.floor(price.amount * DRONE_SCRAP_SHARE));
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
