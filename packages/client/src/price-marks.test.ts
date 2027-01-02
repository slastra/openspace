import { describe, expect, it } from "vitest";
import { noteParts, oreMark, priceMarks } from "./price-marks.js";

describe("prices in a line of text", () => {
  it("writes gold, and the ore when there is some", () => {
    expect(priceMarks({ gold: 20, ore: "ruby", amount: 10 })).toBe("{gold:20} {ruby:10}");
    expect(priceMarks({ gold: 6, ore: null, amount: 0 })).toBe("{gold:6}");
    expect(priceMarks({ gold: 6, ore: "jade", amount: 0 })).toBe("{gold:6}");
  });

  it("takes a line apart into text and amounts", () => {
    expect(noteParts(`Turret costs ${priceMarks({ gold: 20, ore: "ruby", amount: 10 })}. Find some.`)).toEqual([
      { text: "Turret costs " },
      { ore: "gold", amount: "20" },
      { text: " " },
      { ore: "ruby", amount: "10" },
      { text: ". Find some." },
    ]);
    expect(noteParts(`Miners take ${oreMark("iron", "iron")} first`)).toEqual([{ text: "Miners take " }, { ore: "iron", amount: "iron" }, { text: " first" }]);
  });

  it("leaves a line with no price as it is, braces and all", () => {
    expect(noteParts("Out of supply.")).toEqual([{ text: "Out of supply." }]);
    expect(noteParts("{silver:3} and {}")).toEqual([{ text: "{silver:3} and {}" }]);
    expect(noteParts("")).toEqual([]);
  });
});
