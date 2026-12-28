import { describe, expect, it } from "vitest";
import { CORE_REACH, MAX_HULL_RADIUS, MAX_SUB_CORES, MODULE_CELL, MODULE_RADIUS } from "./constants.js";
import { cellProblem, hullUnder, withBuilt, cellToWorld, looseModules, firstCellHit, hullRadius, hullReaches, openCells, resolveHull, turnBeside, turnClear, turnGive, worldToCell, liveCores, type HullPart } from "./hull.js";

const spot = (gx: number, gy: number) => ({ gx, gy });
const cell = (gx: number, gy: number, kind = "hull") => ({ gx, gy, kind });

describe("cell transforms", () => {
  it("round-trip at any rotation", () => {
    for (const rotation of [0, 0.7, -2.4, Math.PI]) {
      const pose = { x: 5000, y: 700, rotation };
      for (const c of [spot(0, 0), spot(3, -2), spot(-4, 4)]) {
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

describe("replacing hull", () => {
  const ship = [cell(1, 0), cell(2, 0), cell(0, 1, "armor")];
  it("takes hull and nothing else, and not for more hull", () => {
    expect(hullUnder(ship, "turret", 1, 0)).toBe(ship[0]);
    expect(hullUnder(ship, "turret", 0, 1)).toBeUndefined();
    expect(hullUnder(ship, "turret", 3, 0)).toBeUndefined();
    expect(hullUnder(ship, "hull", 1, 0)).toBeUndefined();
  });
  it("leaves the rest of the ship attached", () => {
    const after = withBuilt(ship, [cell(1, 0, "turret")]);
    expect(after).toHaveLength(3);
    expect(looseModules(after)).toEqual([]);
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
    const row = Array.from({ length: CORE_REACH }, (_, i) => cell(i + 1, 0));
    expect(cellProblem(row, CORE_REACH + 1, 0)).toBe("range");
    for (const bad of [NaN, Infinity, 0.5]) expect(cellProblem([], bad, 1)).toBe("range");
  });
  /** Build on every cell there is, sub cores included as `at` says. */
  function fill(at: [number, number][] = []) {
    const all: ReturnType<typeof cell>[] = [];
    for (let next = openCells(all); next.length > 0; next = openCells(all)) {
      const c = next.find((o) => at.some(([x, y]) => o.gx === x && o.gy === y)) ?? next[0]!;
      all.push(cell(c.gx, c.gy, at.some(([x, y]) => c.gx === x && c.gy === y) ? "subcore" : "hull"));
    }
    return all;
  }
  it("fills a circle around the core, and more with each sub core", () => {
    expect(fill()).toHaveLength(28);
    const one = fill([[3, 0]]);
    expect(one.length).toBeGreaterThan(36);
    expect(one.length).toBeLessThan(45);
  });
  it("opens more around a sub core with each level", () => {
    const sizes = [1, 2, 3].map((level) => {
      const all: HullPart[] = [cell(1, 0), cell(2, 0), { ...cell(3, 0, "subcore"), level }];
      for (let next = openCells(all); next.length > 0; next = openCells(all)) all.push(...next.map((c) => cell(c.gx, c.gy)));
      expect(looseModules(all)).toEqual([]);
      return all.length;
    });
    expect(sizes[1]).toBeGreaterThan(sizes[0]! + 10);
    expect(sizes[2]).toBeGreaterThan(sizes[1]! + 20);
    // One still being built (level 0) reaches as far as at level 1.
    const spine = [cell(1, 0), cell(2, 0)];
    expect(liveCores([...spine, { ...cell(3, 0, "subcore"), level: 0 }])).toEqual(liveCores([...spine, { ...cell(3, 0, "subcore"), level: 1 }]));
  });
  it("lets sub cores chain, within the largest hull there can be", () => {
    const chain = fill([[3, 0], [5, 1], [7, 2], [9, 3]]);
    expect(chain.filter((m) => m.kind === "subcore")).toHaveLength(MAX_SUB_CORES);
    expect(hullRadius(chain)).toBeGreaterThan(10 * MODULE_CELL);
    expect(hullRadius(chain)).toBeLessThanOrEqual(MAX_HULL_RADIUS);
  });
});

describe("looseModules", () => {
  it("finds everything past a missing connector", () => {
    const left = cell(-1, 0);
    const far = [cell(2, 0), cell(3, 0), cell(2, 1)];
    expect(looseModules([left, cell(1, 0), ...far])).toEqual([]);
    expect(looseModules([left, ...far])).toEqual(far);
  });
  it("keeps pieces that have another way around", () => {
    // A ring around the core's corner: losing one side leaves the other.
    expect(looseModules([cell(0, 1), cell(1, 1)])).toEqual([]);
  });
});

describe("losing a sub core", () => {
  const spine = [cell(1, 0), cell(2, 0), cell(3, 0, "subcore"), cell(4, 0), cell(5, 0)];
  it("loosens what only it reached, even what is still attached", () => {
    expect(looseModules(spine)).toEqual([]);
    const beside = [cell(3, 1), cell(4, 1)];
    const hull = [...spine, cell(2, 1), ...beside];
    const without = hull.filter((m) => m.kind !== "subcore");
    // (3, 1) hangs on at the side, but is out of the core's reach.
    expect(looseModules(without)).toEqual([cell(4, 0), cell(5, 0), ...beside]);
  });
  it("spares what another one reaches too", () => {
    const hull = [cell(1, 0), cell(2, 0), cell(2, 1), cell(3, 0, "subcore"), cell(2, 2, "subcore"), cell(3, 1), cell(3, 2), cell(4, 0)];
    expect(looseModules(hull.filter((m) => m.gx !== 3 || m.gy !== 0))).toEqual([cell(4, 0)]);
  });
  it("takes sub cores that hung on it along", () => {
    const hull = [...spine.slice(0, 4), cell(5, 0, "subcore"), cell(6, 0)];
    const gone = looseModules(hull.map((m) => (m.gx === 3 ? cell(3, 0) : m)));
    expect(gone).toEqual([cell(4, 0), cell(5, 0, "subcore"), cell(6, 0)]);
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
  it("sees a rock it is only pushed into", () => {
    // The first shoves it 20u, into the second. They are too near each other to
    // fit between, so it ends up sharing the squeeze: 37u off the second if unseen.
    const out = resolveHull({ x: 0, y: 0, rotation: 0 }, [], [
      { x: -26, y: 0, radius: 30 },
      { x: 55, y: 10, radius: 30 },
    ]);
    expect(Math.hypot(out.x + 26, out.y)).toBeGreaterThan(40);
    expect(Math.hypot(out.x - 55, out.y - 10)).toBeGreaterThan(40);
  });

  it("pushes an arm out of a rock and leaves a clear hull alone", () => {
    const modules = [cell(1, 0), cell(2, 0)];
    const rock = { x: 100, y: 0, radius: 30 };
    const out = resolveHull({ x: 0, y: 0, rotation: 0 }, modules, [rock]);
    expect(out.x).toBeCloseTo(100 - 30 - MODULE_RADIUS - 2 * MODULE_CELL, 0);
    expect(out.y).toBeCloseTo(0, 6);
    expect(resolveHull({ x: 0, y: 0, rotation: Math.PI }, modules, [rock])).toEqual({ x: 0, y: 0 });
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

describe("turnClear", () => {
  const wings = [1, 2, 3, 4, 5].flatMap((i) => [{ gx: 0, gy: i }, { gx: 0, gy: -i }]);

  it("turns freely with nothing in the way", () => {
    expect(turnClear({ x: 0, y: 0 }, 0, 0.3, wings, [])).toEqual({ x: 0, y: 0, rotation: 0.3 });
  });

  it("doesn't let a wide ship's own wing fling it off a rock", () => {
    // Just ahead of the wing's tip as it comes around.
    const rock = { x: -45, y: 5 * MODULE_CELL, radius: 20 };
    const shove = (p: { x: number; y: number }) => Math.hypot(p.x, p.y);
    const free = resolveHull({ x: 0, y: 0, rotation: 0.3 }, wings, [rock]);
    const held = turnClear({ x: 0, y: 0 }, 0, 0.3, wings, [rock]);
    expect(shove(free)).toBeGreaterThan(12);
    expect(shove(held)).toBeLessThanOrEqual(10);
    expect(held.rotation).toBeGreaterThan(0);
  });
});

describe("turnBeside", () => {
  const wings = [1, 2, 3, 4, 5].flatMap((i) => [{ gx: 0, gy: i }, { gx: 0, gy: -i }]);
  // A part of another ship, just ahead of the wing's tip as it comes around.
  const part = { x: -45, y: 5 * MODULE_CELL, radius: 20 };
  const at = { x: 0, y: 0 };

  it("turns freely with no ship beside it", () => {
    expect(turnBeside(at, 0, 0.3, wings, [], 0)).toBe(0.3);
  });

  it("stops a turn that would swing the hull into the other ship", () => {
    const held = turnBeside(at, 0, 0.3, wings, [part], 0);
    expect(held).toBeLessThan(0.3);
    expect(held).toBeGreaterThanOrEqual(0);
    const clear = resolveHull({ ...at, rotation: held }, wings, [part]);
    expect(Math.hypot(clear.x, clear.y)).toBe(0);
  });

  it("lets it turn away, slowly while they touch and faster as a gap opens", () => {
    const turned = (away: number) => -turnBeside({ x: away, y: 0 }, 0, -0.3, wings, [part], 0);
    expect(turned(0)).toBeGreaterThan(0.05);
    expect(turned(10)).toBeGreaterThan(turned(0));
    expect(turned(20)).toBeGreaterThan(turned(10));
    expect(turned(20) - turned(10)).toBeLessThan(0.15);
    expect(turned(60)).toBeCloseTo(0.3, 6);
  });

  it("lets a ship that was sunk in turn back out as it is shoved clear and flies off", () => {
    let pose = { ...at, rotation: 0.3 };
    const deep = resolveHull(pose, wings, [part]);
    expect(Math.hypot(deep.x, deep.y)).toBeGreaterThan(0);
    for (let tick = 0; tick < 15; tick++) {
      pose.x += 6;
      const rotation = turnBeside(pose, pose.rotation, 0, wings, [part], 0);
      pose = { ...resolveHull({ ...pose, rotation }, wings, [part]), rotation };
    }
    expect(pose.rotation).toBeCloseTo(0, 6);
  });

  it("gives the heavier ship some sweep, and an equal or lighter one none", () => {
    expect(turnGive(10, 10)).toBe(0);
    expect(turnGive(4, 30)).toBe(0);
    expect(turnGive(30, 4)).toBeGreaterThan(turnGive(12, 8));
    expect(turnGive(12, 8)).toBeGreaterThan(0);
    // Over a few ticks of the same turn, since each one only grinds a little way.
    const after = (give: number) => {
      let rotation = 0;
      for (let tick = 0; tick < 6; tick++) rotation = turnBeside(at, rotation, 0.3, wings, [part], give);
      return rotation;
    };
    expect(after(100)).toBeGreaterThan(after(0));
  });

  it("grinds around slowly against the other ship, however much give it has", () => {
    const swept = turnBeside(at, 0, 0.3, wings, [part], 100);
    expect(swept).toBeGreaterThan(0);
    expect(swept * hullRadius(wings)).toBeLessThan(10);
    // The same turn the next tick gets no further than that again.
    expect(turnBeside(at, swept, 0.3, wings, [part], 100) - swept).toBeCloseTo(swept, 6);
  });
});
