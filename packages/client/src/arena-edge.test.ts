import { describe, expect, it } from "vitest";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";
import { EDGE_WARNING, createEdgeWatch, edgeDistance } from "./arena-edge.js";

describe("the edge of the arena", () => {
  it("is as far as the nearest side", () => {
    expect(edgeDistance({ x: 300, y: 5000 })).toBe(300);
    expect(edgeDistance({ x: 5000, y: WORLD_HEIGHT - 120 })).toBe(120);
    expect(edgeDistance({ x: WORLD_WIDTH - 40, y: 90 })).toBe(40);
    expect(edgeDistance({ x: -10, y: 5000 })).toBe(-10);
  });

  it("is warned of once per approach", () => {
    const watch = createEdgeWatch();
    const mid = WORLD_HEIGHT / 2;
    expect(watch.check({ x: 5000, y: mid }, 0)).toBe(false);
    expect(watch.check({ x: EDGE_WARNING - 1, y: mid }, 0)).toBe(true);
    expect(watch.check({ x: EDGE_WARNING - 200, y: mid }, 0)).toBe(false);
    // Backing off a little is not leaving.
    expect(watch.check({ x: EDGE_WARNING + 100, y: mid }, 0)).toBe(false);
    expect(watch.check({ x: EDGE_WARNING - 1, y: mid }, 0)).toBe(false);
    expect(watch.check({ x: 5000, y: mid }, 0)).toBe(false);
    expect(watch.check({ x: EDGE_WARNING - 1, y: mid }, 0)).toBe(true);
  });

  it("counts from the hull, not the core, and starts over with a new ship", () => {
    const watch = createEdgeWatch();
    const mid = WORLD_HEIGHT / 2;
    expect(watch.check({ x: EDGE_WARNING + 250, y: mid }, 300)).toBe(true);
    watch.reset();
    expect(watch.check({ x: EDGE_WARNING + 250, y: mid }, 300)).toBe(true);
  });
});
