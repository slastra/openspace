import { describe, expect, it } from "vitest";
import { mergeRewards } from "./rewards.js";

describe("mergeRewards", () => {
  it("leaves a single reward as it is", () => {
    expect(mergeRewards([{ x: 10, y: 20, amount: 5 }], 100)).toEqual([{ x: 10, y: 20, amount: 5, count: 1 }]);
  });

  it("adds up those close together, nearer to where most of it came from", () => {
    const [sum, ...rest] = mergeRewards(
      [
        { x: 0, y: 0, amount: 2 },
        { x: 40, y: 0, amount: 20 },
        { x: 0, y: 40, amount: 2 },
      ],
      100,
    );
    expect(rest).toEqual([]);
    expect(sum).toMatchObject({ amount: 24, count: 3 });
    expect(sum!.x).toBeGreaterThan(30);
    expect(sum!.y).toBeLessThan(10);
  });

  it("keeps those far apart apart", () => {
    const sums = mergeRewards(
      [
        { x: 0, y: 0, amount: 2 },
        { x: 500, y: 0, amount: 6 },
        { x: 20, y: 0, amount: 3 },
      ],
      100,
    );
    expect(sums.map((s) => s.amount)).toEqual([5, 6]);
  });
});
