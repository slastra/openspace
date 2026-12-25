import { describe, expect, it } from "vitest";
import { HULL_MAX_CELL, MAX_MODULES_PER_SHIP, MODULE_CELL, MODULE_RADIUS } from "./constants.js";
import {
  cellProblem,
  cellToWorld,
  disconnectedModules,
  firstCellHit,
  hullRadius,
  hullReaches,
  openCells,
  resolveHull,
  sternCells,
  worldToCell,
} from "./hull.js";

const cell = (gx: number, gy: number) => ({ gx, gy });

describe("cell transforms", () => {
  it("round-trip at any rotation", () => {
    for (const rotation of [0, 0.7, -2.4, Math.PI]) {
      const pose = { x: 5000, y: 700, rotation };
      for (const c of [cell(0, 0), cell(3, -2), cell(-4, 4)]) {
        const p = cellToWorld(pose, c.gx, c.gy);
        expect(worldToCell(pose, p.x, p.y)).toEqual(c);
      }
    }
  });
  it("put +gx at the bow", () => {
    const p = cellToWorld({ x: 0, y: 0, rotation: Math.PI / 2 }, 1, 0);
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(MODULE_CELL, 6);
  });
});

describe("cellProblem", () => {
  it("accepts edge-adjacent cells only", () => {
    expect(cellProblem([], 1, 0)).toBeNull();
    expect(cellProblem([], 1, 1)).toBe("detached"); // corner contact
    expect(cellProblem([cell(1, 0)], 1, 1)).toBeNull();
    expect(cellProblem([], 0, 0)).toBe("occupied");
    expect(cellProblem([cell(1, 0)], 1, 0)).toBe("occupied");
  });
  it("rejects cells outside the grid and values that aren't cells", () => {
    const row = Array.from({ length: HULL_MAX_CELL }, (_, i) => cell(i + 1, 0));
    expect(cellProblem(row, HULL_MAX_CELL + 1, 0)).toBe("range");
    for (const bad of [NaN, Infinity, 0.5]) expect(cellProblem([], bad, 1)).toBe("range");
  });
  it("stops at the module cap", () => {
    const all: { gx: number; gy: number }[] = [];
    while (all.length < MAX_MODULES_PER_SHIP) all.push(openCells(all)[0]!);
    expect(openCells(all)).toEqual([]);
  });
});

describe("disconnectedModules", () => {
  it("finds everything past a missing connector", () => {
    const left = cell(-1, 0);
    const far = [cell(2, 0), cell(3, 0), cell(3, 1)];
    expect(disconnectedModules([left, cell(1, 0), ...far])).toEqual([]);
    expect(disconnectedModules([left, ...far])).toEqual(far);
  });
  it("keeps pieces that have another way around", () => {
    // A ring around the core's corner: losing one side leaves the other.
    expect(disconnectedModules([cell(0, 1), cell(1, 1)])).toEqual([]);
  });
});

describe("hull extents", () => {
  it("measures and reaches from the outermost module", () => {
    const modules = [cell(1, 0), cell(2, 0)];
    const tip = 2 * MODULE_CELL + MODULE_RADIUS;
    expect(hullRadius(modules)).toBe(tip);
    const pose = { x: 0, y: 0, rotation: Math.PI };
    expect(hullReaches(pose, modules, -tip - 5, 0, 6)).toBe(true);
    expect(hullReaches(pose, modules, tip + 5, 0, 6)).toBe(false); // other side
  });
});

describe("resolveHull", () => {
  it("pushes an arm out of a rock and leaves a clear hull alone", () => {
    const modules = [cell(1, 0), cell(2, 0)];
    const rock = { x: 100, y: 0, radius: 30 };
    const out = resolveHull({ x: 0, y: 0, rotation: 0 }, modules, [rock]);
    expect(out.x).toBeCloseTo(100 - 30 - MODULE_RADIUS - 2 * MODULE_CELL, 0);
    expect(out.y).toBeCloseTo(0, 6);
    expect(resolveHull({ x: 0, y: 0, rotation: Math.PI }, modules, [rock])).toEqual({ x: 0, y: 0 });
  });
});

describe("sternCells", () => {
  it("is the core while the ship is bare", () => {
    expect(sternCells([])).toEqual([cell(0, 0)]);
  });
  it("follows the back edge and skips rows well forward of it", () => {
    const hull = [cell(-1, 0), cell(-2, 0), cell(-1, 1), cell(0, 1), cell(0, -1), cell(1, 0)];
    expect(sternCells(hull)).toEqual([cell(-2, 0), cell(-1, 1)]);
  });
});

describe("firstCellHit", () => {
  const wall = [cell(1, 0), cell(2, 0), cell(2, 1)];
  it("stops at the outermost cell in the way, at its face", () => {
    const pose = { x: 1000, y: 1000, rotation: 0 };
    const hit = firstCellHit(pose, wall, { x: 1300, y: 1000 }, pose)!;
    expect(hit.cell).toBe(wall[1]);
    expect(hit.x).toBeCloseTo(1000 + 2.5 * MODULE_CELL, 6);
    expect(hit.y).toBeCloseTo(1000, 6);
  });
  it("turns with the hull", () => {
    const pose = { x: 1000, y: 1000, rotation: Math.PI / 2 };
    expect(firstCellHit(pose, wall, { x: 1000, y: 1300 }, pose)!.cell).toBe(wall[1]);
    // From astern nothing covers the core.
    expect(firstCellHit(pose, wall, { x: 1000, y: 700 }, pose)!.cell).toBeNull();
  });
  it("misses when the shot passes by or stops short", () => {
    const pose = { x: 1000, y: 1000, rotation: 0.3 };
    expect(firstCellHit(pose, wall, { x: 1300, y: 700 }, { x: 1400, y: 1300 })).toBeNull();
    expect(firstCellHit(pose, wall, { x: 1300, y: 1000 }, { x: 1200, y: 1000 })).toBeNull();
  });
});
