import { describe, expect, it } from "vitest";
import { lootPieces, mostOre, pickOre } from "./loot.js";

const SIZES = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const count = (pieces: number[], ore: number) => pieces.filter((p) => p === ore).length;

describe("what a heap of loot shows", () => {
  it("is all gold when gold is all there is, and nothing when it is empty", () => {
    expect(lootPieces([120, 0, 0, 0, 0], SIZES)).toEqual(SIZES.map(() => 0));
    expect(lootPieces([0, 0, 0, 0, 0], SIZES)).toEqual([]);
  });

  it("is all of one ore when a wreck held nothing else", () => {
    expect(lootPieces([0, 0, 0, 0, 150], SIZES)).toEqual(SIZES.map(() => 4));
  });

  it("gives what there is most of the big nuggets, and about its share", () => {
    const pieces = lootPieces([300, 0, 100, 0, 0], SIZES);
    expect(pieces[0]).toBe(0);
    const area = (ore: number) => SIZES.reduce((a, s, i) => a + (pieces[i] === ore ? s * s : 0), 0);
    expect(area(2) / (area(0) + area(2))).toBeCloseTo(0.25, 1);
  });

  it("shows a little of an ore by one nugget at least", () => {
    const pieces = lootPieces([2000, 3, 0, 0, 5], SIZES);
    expect(count(pieces, 1)).toBe(1);
    expect(count(pieces, 4)).toBe(1);
    expect(count(pieces, 0)).toBe(8);
    expect(pieces[0]).toBe(0);
  });

  it("shows all five when all five are in it", () => {
    const pieces = lootPieces([640, 120, 80, 60, 240], SIZES);
    for (let ore = 0; ore < 5; ore++) expect(count(pieces, ore)).toBeGreaterThan(0);
  });

  it("picks an ore as often as there is of it", () => {
    const loot = [50, 0, 0, 50, 0];
    expect(pickOre(loot, 0.2)).toBe(0);
    expect(pickOre(loot, 0.7)).toBe(3);
    expect(pickOre([0, 0, 0, 0, 0], 0.5)).toBe(0);
    expect(mostOre([10, 0, 40, 0, 20])).toBe(2);
  });
});
