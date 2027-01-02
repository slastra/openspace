import { ROCK_CELL, ROCK_FULL, RockGrid, oreIndex } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { blockAt } from "./rock-pick.js";

/** A solid square of stone, with ore where asked: [column, row, ore]. */
function rock(ores: [number, number, "gold" | "ruby"][]) {
  const grid = new RockGrid("r", 0, 0, 9, 9);
  grid.fill.fill(ROCK_FULL);
  for (const [x, y, ore] of ores) {
    grid.ore[y * 9 + x] = ROCK_FULL;
    grid.kind[y * 9 + x] = oreIndex(ore);
  }
  const at = (x: number, y: number) => blockAt(grid, x * ROCK_CELL, y * ROCK_CELL);
  return { grid, at };
}

describe("a click on a rock", () => {
  it("means the stone under it where there is no ore about", () => {
    const { at } = rock([]);
    expect(at(4, 4)).toBe(4 * 9 + 4);
    expect(at(4.3, 3.8)).toBe(4 * 9 + 4);
  });

  it("means the ore beside it", () => {
    const { at } = rock([[5, 4, "gold"]]);
    expect(at(4.1, 4)).toBe(4 * 9 + 5);
    // But not from two blocks off: that is an order to dig there.
    expect(at(3, 4)).toBe(4 * 9 + 3);
  });

  it("reaches farther for ruby than for gold, and takes it over gold as near", () => {
    const { at } = rock([
      [2, 4, "gold"],
      [6, 4, "ruby"],
    ]);
    expect(at(4.3, 4)).toBe(4 * 9 + 6);
    // Between the two, a block and a half from each: the ruby.
    const both = rock([
      [2, 4, "gold"],
      [5, 4, "ruby"],
    ]);
    expect(both.at(3.1, 4)).toBe(4 * 9 + 2);
    expect(both.at(3.4, 4)).toBe(4 * 9 + 5);
    // Right on the gold it is the gold.
    expect(at(2.2, 4)).toBe(4 * 9 + 2);
  });

  it("finds nothing off the rock, and doesn't wrap round its sides", () => {
    const { at } = rock([[8, 4, "ruby"]]);
    expect(at(-5, 4)).toBe(-1);
    expect(at(0, 5)).toBe(5 * 9);
  });
});
