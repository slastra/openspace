import { describe, expect, it } from "vitest";
import { ServerClock } from "./server-clock.js";

describe("ServerClock", () => {
  it("counts a snapshot once, however many entities report it", () => {
    const gaps: number[] = [];
    const clock = new ServerClock((ms) => gaps.push(ms));
    clock.observe(1000, 5000);
    clock.observe(1050, 5060);
    const offset = clock.offset;
    for (let i = 0; i < 50; i++) clock.observe(1050, 5061 + i);
    expect(clock.offset).toBe(offset);
    expect(gaps).toEqual([60]);
    expect(clock.intervals).toEqual([50]);
  });

  it("follows a late stream faster than an early one", () => {
    const clock = new ServerClock(() => {});
    clock.observe(1000, 5000);
    clock.observe(1050, 5150); // 100 ms late
    expect(clock.offset).toBeCloseTo(4010);
    clock.observe(1100, 5010); // 100 ms early
    expect(clock.offset).toBeCloseTo(4009);
  });

  it("runs on this browser's clock until a snapshot comes", () => {
    const clock = new ServerClock(() => {});
    expect(clock.at(1234)).toBe(1234);
    clock.observe(1000, 5000);
    expect(clock.at(5100)).toBe(1100);
  });
});
