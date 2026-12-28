import { describe, expect, it } from "vitest";
import { Laps } from "./laps.js";

describe("Laps", () => {
  it("adds up each part, and forgets them for the next tick", () => {
    let now = 100;
    const laps = new Laps(() => now);
    const run = (name: string, ms: number) => {
      now += ms;
      laps.lap(name);
    };
    laps.start();
    run("drones", 3);
    run("physics", 20);
    run("drones", 4);
    run("views", 1);
    expect(laps.total).toBe(28);
    expect(Object.entries(laps.slowest(2))).toEqual([["physics", 20], ["drones", 7]]);
    now += 500;
    laps.start();
    run("views", 5);
    expect(laps.total).toBe(5);
    expect(laps.slowest(2)).toEqual({ views: 5 });
  });
});
