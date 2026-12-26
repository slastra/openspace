import { expect, it } from "vitest";
import { droneShares } from "./pilotStrip.js";

const pilot = (id: string, fleet: number) => ({ id, color: `#${id}`, fleet });

it("gives every pilot with drones a part, biggest first", () => {
  expect(droneShares([pilot("a", 2), pilot("b", 0), pilot("c", 9)]).map((p) => [p.id, p.fleet])).toEqual([["c", 9], ["a", 2]]);
});

it("keeps ties in a fixed order, so the strip doesn't flicker", () => {
  const ids = (list: ReturnType<typeof pilot>[]) => droneShares(list).map((p) => p.id);
  expect(ids([pilot("b", 3), pilot("a", 3)])).toEqual(ids([pilot("a", 3), pilot("b", 3)]));
});

it("is empty while nobody has a drone", () => {
  expect(droneShares([pilot("a", 0)])).toEqual([]);
});
