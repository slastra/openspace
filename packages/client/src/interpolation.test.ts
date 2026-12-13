import { describe, expect, it } from "vitest";
import { TICK_MS } from "@openspace/shared";
import { InterpolationDelay, RemoteInterpolator } from "./interpolation.js";

const FRAME = 1 / 120;

describe("InterpolationDelay", () => {
  it("settles to two ticks on a steady link", () => {
    const d = new InterpolationDelay();
    for (let s = 0; s < 30 * 20; s++) {
      d.observe(s % 3); // 0-2 ms of lateness
      for (let f = 0; f < 4; f++) d.advance(FRAME);
    }
    expect(d.delayMs).toBeCloseTo(2 * TICK_MS, 0);
  });

  it("grows to cover late snapshots, without jumping", () => {
    const d = new InterpolationDelay();
    for (let s = 0; s < 30 * 20; s++) {
      d.observe(0);
      for (let f = 0; f < 4; f++) d.advance(FRAME);
    }
    const before = d.delayMs;
    d.observe(80); // one snapshot 80 ms late
    expect(d.targetMs).toBeGreaterThanOrEqual(TICK_MS + 80);
    d.advance(FRAME);
    expect(d.delayMs - before).toBeLessThanOrEqual(30 * FRAME + 1e-9);
    for (let f = 0; f < 120 * 3; f++) d.advance(FRAME);
    expect(d.delayMs).toBeGreaterThanOrEqual(TICK_MS + 80);
  });
});

describe("RemoteInterpolator", () => {
  const pose = (t: number, x: number) => ({ t, x, y: 0, rotation: 0 });

  it("follows constant velocity exactly, with tangents from positions", () => {
    const r = new RemoteInterpolator();
    r.push(pose(0, 0));
    r.push(pose(TICK_MS, 10));
    r.push(pose(2 * TICK_MS, 20));
    expect(r.sample(1.5 * TICK_MS, 2 * TICK_MS)!.x).toBeCloseTo(15, 6);
  });

  it("holds through a gap instead of smearing the move across it", () => {
    // Absent from the snapshots at T..4T: it sat at 0, then moved by 5T.
    const r = new RemoteInterpolator();
    r.push(pose(0, 0));
    r.push(pose(5 * TICK_MS, 10));
    expect(r.sample(2 * TICK_MS, 5 * TICK_MS)!.x).toBeCloseTo(0, 6);
    expect(r.sample(4.5 * TICK_MS, 5 * TICK_MS)!.x).toBeGreaterThan(0);
  });

  it("stays put once newer snapshots arrive without it, and only extrapolates a late stream", () => {
    const r = new RemoteInterpolator();
    r.push(pose(0, 0));
    r.push(pose(TICK_MS, 10)); // moving at 300 u/s
    expect(r.sample(2 * TICK_MS, 3 * TICK_MS)!.x).toBeCloseTo(10, 6);
    expect(r.sample(1.5 * TICK_MS, TICK_MS)!.x).toBeCloseTo(15, 6);
  });
});
