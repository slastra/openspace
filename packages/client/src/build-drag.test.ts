import { describe, expect, it } from "vitest";
import { type HullPart, cellProblem } from "@openspace/shared";
import { createBuildDrag } from "./build-drag.js";

const at = (gx: number, gy: number) => ({ gx, gy });
const drag = (start: { gx: number; gy: number }, opts: { aim?: boolean; hull?: HullPart[]; most?: number } = {}) =>
  createBuildDrag(start, opts.aim ?? false, (c, run) => {
    const hull = [...(opts.hull ?? []), ...run.map((r) => ({ ...r, kind: "hull" }))];
    return run.length < (opts.most ?? 99) && cellProblem(hull, c.gx, c.gy) === null;
  });

describe("dragging out a run of modules", () => {
  it("fills in what a fast cursor skipped, edge to edge", () => {
    const d = drag(at(1, 0));
    d.moveTo(at(1, 2));
    expect(d.cells).toEqual([at(1, 0), at(1, 1), at(1, 2)]);
  });
  it("can start on the ship itself", () => {
    const d = drag(at(0, 0));
    expect(d.cells).toEqual([]);
    d.moveTo(at(-2, 0));
    expect(d.cells).toEqual([at(-1, 0), at(-2, 0)]);
  });
  it("takes cells off again on the way back", () => {
    const d = drag(at(1, 0));
    d.moveTo(at(3, 0));
    d.moveTo(at(2, 0));
    expect(d.cells).toEqual([at(1, 0), at(2, 0)]);
  });
  it("stops at the edge of reach and at the budget", () => {
    const far = drag(at(1, 0));
    far.moveTo(at(9, 0));
    expect(far.cells).toHaveLength(3);
    const poor = drag(at(1, 0), { most: 2 });
    poor.moveTo(at(3, 0));
    expect(poor.cells).toHaveLength(2);
  });
  it("only places the last cell for a finger that came down off the ship", () => {
    const d = drag(at(6, 6), { aim: true });
    d.moveTo(at(1, 0));
    d.moveTo(at(0, 1));
    expect(d.cells).toEqual([at(0, 1)]);
    d.moveTo(at(6, 6));
    expect(d.cells).toEqual([]);
  });
});
