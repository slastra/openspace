import { describe, expect, it } from "vitest";
import { addOre, coreLevelPrice, dronePrice, moduleOre, moduleOreRefund, moveOres, oreFor, partPrice, payPrice, priceText, salvageOres, shortOf, timesPrice, upgradePrice } from "./ores.js";

const purse = (credits: number, more: Partial<Record<"jade" | "cobalt" | "ruby" | "iron", number>> = {}) => ({ credits, jade: 0, cobalt: 0, ruby: 0, iron: 0, ...more });

describe("what building costs", () => {
  it("is gold for the frame of a ship and the drones that fetch, and an ore besides for the rest", () => {
    for (const kind of ["hull", "armor", "engine", "bay", "saw", "subcore"]) expect(partPrice(kind).ore).toBeNull();
    for (const kind of ["miner", "rammer"]) expect(dronePrice(kind).ore).toBeNull();
    expect(partPrice("hull")).toEqual({ gold: 2, ore: null, amount: 0 });
    // Half as much ore as gold, and never none.
    expect(partPrice("turret")).toEqual({ gold: 20, ore: "ruby", amount: 10 });
    expect(partPrice("cannon")).toEqual({ gold: 20, ore: "iron", amount: 10 });
    expect(partPrice("medbay")).toEqual({ gold: 16, ore: "jade", amount: 8 });
    expect(partPrice("shield")).toEqual({ gold: 16, ore: "cobalt", amount: 8 });
    expect(dronePrice("gunner")).toEqual({ gold: 9, ore: "iron", amount: 5 });
    expect(dronePrice("laser")).toEqual({ gold: 10, ore: "ruby", amount: 5 });
    expect(dronePrice("repair")).toEqual({ gold: 8, ore: "jade", amount: 4 });
    expect(dronePrice("shielder")).toEqual({ gold: 9, ore: "cobalt", amount: 5 });
    expect(timesPrice(partPrice("turret"), 3)).toEqual({ gold: 60, ore: "ruby", amount: 30 });
    expect(shortOf(purse(500), partPrice("turret"))).toBe("ruby");
    expect(shortOf(purse(500, { ruby: 10 }), partPrice("turret"))).toBeNull();
  });

  it("is a great deal of ore for a sub core, and which ore goes by what it is made into", () => {
    expect(partPrice("subcore", "bastion")).toEqual({ gold: 40, ore: "cobalt", amount: 200 });
    expect(partPrice("subcore", "fury")).toEqual({ gold: 40, ore: "ruby", amount: 200 });
    expect(partPrice("subcore", "rift")).toEqual({ gold: 40, ore: "iron", amount: 200 });
    expect(partPrice("subcore", "harvest")).toEqual({ gold: 40, ore: "jade", amount: 200 });
    // As much again for each level, and no gold.
    expect(coreLevelPrice("fury")).toEqual({ gold: 0, ore: "ruby", amount: 200 });
    expect(shortOf(purse(0, { ruby: 199 }), coreLevelPrice("fury"))).toBe("ruby");
    // One with no type, a pirate's, has none in it.
    expect(moduleOre({ kind: "subcore", level: 3 })).toBeNull();
    // One still being built has no level yet, and was paid for once.
    expect(moduleOre({ kind: "subcore", core: "rift", level: 0 })).toEqual({ ore: "iron", amount: 200 });
    expect(moduleOre({ kind: "subcore", core: "rift", level: 3 })).toEqual({ ore: "iron", amount: 600 });
    expect(moduleOreRefund({ kind: "subcore", core: "rift", level: 0 }, 0.1, true)).toEqual({ ore: "iron", amount: 200 });
    expect(moduleOreRefund({ kind: "subcore", core: "rift", level: 2 }, 1)).toEqual({ ore: "iron", amount: 300 });
    const wreck = purse(0);
    salvageOres([{ kind: "subcore", core: "harvest", level: 3 }], wreck);
    expect(wreck).toEqual(purse(0, { jade: 300 }));
  });
});

describe("what upgrades cost", () => {
  it("is gold, and for the parts of a system its ore", () => {
    expect([oreFor("medbay"), oreFor("shield"), oreFor("turret"), oreFor("cannon"), oreFor("armor"), oreFor("engine")]).toEqual(["jade", "cobalt", "ruby", "iron", null, null]);
    expect([oreFor("repair"), oreFor("shielder"), oreFor("laser"), oreFor("gunner"), oreFor("miner"), oreFor("rammer")]).toEqual(["jade", "cobalt", "ruby", "iron", null, null]);
    expect(upgradePrice({ kind: "shield" })).toEqual({ gold: 32, ore: "cobalt", amount: 16 });
    expect(upgradePrice({ kind: "shield", level: 2 })).toEqual({ gold: 80, ore: "cobalt", amount: 48 });
    expect(upgradePrice({ kind: "shield", level: 3 })).toBeNull();
    expect(upgradePrice({ kind: "armor" })).toEqual({ gold: 12, ore: null, amount: 0 });
    expect(upgradePrice({ kind: "hull" })).toBeNull();
  });

  it("says what a purse is short of, and takes what it has", () => {
    const price = upgradePrice({ kind: "medbay" })!;
    expect(shortOf(purse(31, { jade: 16 }), price)).toBe("gold");
    expect(shortOf(purse(32, { jade: 15, iron: 900 }), price)).toBe("jade");
    const mine = purse(40, { jade: 20 });
    expect(shortOf(mine, price)).toBeNull();
    payPrice(mine, price);
    expect(mine).toEqual(purse(8, { jade: 4 }));
    expect([priceText(price), priceText(price, true), priceText(upgradePrice({ kind: "armor" })!)]).toEqual(["32 minerals and 16 jade", "32 + 16 jade", "12 minerals"]);
  });
});

describe("the ore in a part", () => {
  it("is what it took to build and to level, and comes back in part", () => {
    expect(moduleOre({ kind: "turret" })).toEqual({ ore: "ruby", amount: 10 });
    expect(moduleOre({ kind: "turret", level: 2 })).toEqual({ ore: "ruby", amount: 30 });
    expect(moduleOre({ kind: "turret", level: 2, upgradesAt: 5 })).toEqual({ ore: "ruby", amount: 90 });
    expect(moduleOre({ kind: "armor", level: 3 })).toBeNull();
    expect(moduleOreRefund({ kind: "turret", level: 3 }, 1)).toEqual({ ore: "ruby", amount: 67 });
    expect(moduleOreRefund({ kind: "turret", level: 3 }, 0.5)).toEqual({ ore: "ruby", amount: 33 });
    // One still being built comes back whole, as its gold does.
    expect(moduleOreRefund({ kind: "turret" }, 0.25, true)).toEqual({ ore: "ruby", amount: 10 });
    const wreck = purse(0);
    salvageOres([{ kind: "turret", level: 3 }, { kind: "cannon", level: 2 }, { kind: "shield", level: 2 }, { kind: "hull" }], wreck);
    expect(wreck).toEqual(purse(0, { ruby: 45, iron: 15, cobalt: 12 }));
  });

  it("moves from one store to another, and never counts past what fits", () => {
    const from = purse(0, { ruby: 7, jade: 2 });
    const to = purse(0, { ruby: 1 });
    moveOres(from, to);
    expect([from, to]).toEqual([purse(0), purse(0, { ruby: 8, jade: 2 })]);
    addOre(to, "ruby", 1e9);
    addOre(to, "jade", -50);
    expect([to.ruby, to.jade]).toEqual([65_535, 0]);
  });
});
