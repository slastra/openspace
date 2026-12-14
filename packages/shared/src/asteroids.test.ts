import { describe, expect, it } from "vitest";
import { asteroidRadius } from "./asteroids.js";
import { ASTEROID_MIN_RADIUS_FRAC } from "./constants.js";

describe("asteroidRadius", () => {
  it("is the full radius on a fresh rock", () => {
    expect(asteroidRadius(50, 160, 160)).toBe(50);
  });

  it("shrinks steadily as the rock is mined, down to the floor", () => {
    let prev = asteroidRadius(50, 160, 160);
    for (let hp = 150; hp >= 0; hp -= 10) {
      const r = asteroidRadius(50, hp, 160);
      expect(r).toBeLessThan(prev);
      prev = r;
    }
    expect(prev).toBeCloseTo(50 * ASTEROID_MIN_RADIUS_FRAC);
  });

  it("tolerates out-of-range hp and a zero max", () => {
    expect(asteroidRadius(50, 999, 160)).toBe(50);
    expect(asteroidRadius(50, -5, 160)).toBeCloseTo(50 * ASTEROID_MIN_RADIUS_FRAC);
    expect(asteroidRadius(50, 0, 0)).toBe(50);
  });
});
