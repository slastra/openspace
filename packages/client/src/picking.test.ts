import { describe, expect, it } from "vitest";
import { MODULE_RADIUS, UNIT_KIND_META } from "@openspace/shared";
import { pickTarget } from "./picking.js";

const at = (x: number, y: number) => ({ view: { container: { x, y } } });
const none = new Map<string, never>();

describe("pickTarget", () => {
  const drone = { id: "u1", ownerId: "foe", docked: false, kind: "gunner", ...at(100, 100) };
  const part = { id: "m1", ownerId: "foe", worldX: 100, worldY: 100 };
  const ship = { id: "foe", hp: 150, renderedX: 100, renderedY: 100 };
  const rock = { id: "a1", radius: 60, ...at(100, 100) };

  it("takes the drone before the part, the ship and the rock under it", () => {
    const all = () => pickTarget(100, 100, new Map([["u1", drone]]), new Map([["m1", part]]), new Map([["foe", ship]]), new Map([["a1", rock]]), null, "me");
    expect(all()).toEqual({ id: "u1" });
    expect(pickTarget(100, 100, none, new Map([["m1", part]]), new Map([["foe", ship]]), new Map([["a1", rock]]), null, "me")).toEqual({ id: "m1" });
    expect(pickTarget(100, 100, none, none, new Map([["foe", ship]]), new Map([["a1", rock]]), null, "me")).toEqual({ id: "foe" });
    expect(pickTarget(100, 100, none, none, none, new Map([["a1", rock]]), null, "me")).toEqual({ id: "a1" });
  });

  it("passes over the pilot's own, a drone aboard and a dead ship", () => {
    const units = new Map([
      ["mine", { ...drone, id: "mine", ownerId: "me" }],
      ["in", { ...drone, id: "in", docked: true }],
    ]);
    const modules = new Map([["own", { ...part, id: "own", ownerId: "me" }]]);
    const remotes = new Map([["foe", { ...ship, hp: 0 }]]);
    expect(pickTarget(100, 100, units, modules, remotes, none, null, "me")).toBeNull();
  });

  it("gives a small drone some slack, and a part none", () => {
    const reach = UNIT_KIND_META.gunner!.contactRadius;
    expect(pickTarget(100 + reach * 1.3, 100, new Map([["u1", drone]]), none, none, none, null, "me")).toEqual({ id: "u1" });
    expect(pickTarget(100 + reach * 1.5, 100, new Map([["u1", drone]]), none, none, none, null, "me")).toBeNull();
    expect(pickTarget(100 + MODULE_RADIUS + 1, 100, none, new Map([["m1", part]]), none, none, null, "me")).toBeNull();
  });

  it("orders miners to a block when there is nothing else there", () => {
    const rocks = { spotAt: () => "k1:20" };
    expect(pickTarget(100, 100, none, none, none, none, rocks, "me")).toEqual({ id: "k1:20" });
    expect(pickTarget(100, 100, new Map([["u1", drone]]), none, none, none, rocks, "me")).toEqual({ id: "u1" });
  });
});
