import { describe, expect, it } from "vitest";
import { mergeKills, mergeRewards } from "./rewards.js";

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

describe("mergeKills", () => {
  it("makes one line of the parts shot off one ship, and keeps ships apart", () => {
    const ben = { victimId: "b", victimName: "Ben", victimColor: "#fff" };
    const lines = mergeKills([
      { label: "Hull", reward: 2, ...ben },
      { label: "Turret", reward: 20, ...ben },
      { label: "Bay", reward: 12, victimId: "c", victimName: "Cy", victimColor: "#0f0" },
      { label: "Hull", reward: 2, ...ben },
    ]);
    expect(lines).toEqual([
      { label: "Hull", reward: 24, count: 3, ...ben },
      { label: "Bay", reward: 12, count: 1, victimId: "c", victimName: "Cy", victimColor: "#0f0" },
    ]);
  });
});
