import { describe, expect, it } from "vitest";
import { addOre, moduleOre, moduleOreRefund, moveOres, oreFor, payPrice, priceText, salvageOres, shortOf, upgradePrice } from "./ores.js";

const purse = (credits: number, more: Partial<Record<"jade" | "cobalt" | "ruby" | "iron", number>> = {}) => ({ credits, jade: 0, cobalt: 0, ruby: 0, iron: 0, ...more });

describe("what upgrades cost", () => {
  it("is gold, and for the parts of a system its ore", () => {
    expect([oreFor("medbay"), oreFor("shield"), oreFor("turret"), oreFor("cannon"), oreFor("armor"), oreFor("engine")]).toEqual(["jade", "cobalt", "iron", "iron", null, null]);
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
  it("is what its levels took, and comes back in part", () => {
    expect(moduleOre({ kind: "turret" })).toBeNull();
    expect(moduleOre({ kind: "turret", level: 2 })).toEqual({ ore: "iron", amount: 20 });
    expect(moduleOre({ kind: "turret", level: 2, upgradesAt: 5 })).toEqual({ ore: "iron", amount: 80 });
    expect(moduleOre({ kind: "armor", level: 3 })).toBeNull();
    expect(moduleOreRefund({ kind: "turret", level: 3 }, 1)).toEqual({ ore: "iron", amount: 60 });
    expect(moduleOreRefund({ kind: "turret", level: 3 }, 0.5)).toEqual({ ore: "iron", amount: 30 });
    const wreck = purse(0);
    salvageOres([{ kind: "turret", level: 3 }, { kind: "cannon", level: 2 }, { kind: "shield", level: 2 }, { kind: "hull" }], wreck);
    expect(wreck).toEqual(purse(0, { iron: 50, cobalt: 8 }));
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
