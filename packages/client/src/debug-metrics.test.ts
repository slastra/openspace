import { describe, expect, it } from "vitest";
import { collectDebugMetrics, pushBounded } from "./debug-metrics.js";

describe("debug metrics", () => {
  it("keeps only the newest samples", () => {
    const samples = [1, 2, 3];
    pushBounded(samples, 4, 3);
    expect(samples).toEqual([2, 3, 4]);
  });

  it("works out the frame rate, the snapshots of the last second and the clock's spread", () => {
    const metrics = collectDebugMetrics({
      frameDtSamples: [10, 10, 40],
      snapshotIntervals: [33, 34],
      snapshotArrivalTimes: [100, 4200, 4900],
      offsetSamples: [-5, 3, 1],
      serverOffset: 2,
      interpDelayMs: 75,
      local: null,
      unitsCount: 7,
      asteroidsCount: 4,
      projectilesCount: 2,
      playersCount: 3,
      now: 5000,
    });
    expect(metrics.fps).toBe(50);
    expect(metrics.frameDtP99Ms).toBe(40);
    expect(metrics.snapshotsPerSec).toBe(2);
    expect(metrics.rttSpreadMs).toBe(8);
    expect(metrics).toMatchObject({ units: 7, players: 3, pendingInputs: 0 });
  });

  it("reads as zeros before anything was measured", () => {
    const empty = { frameDtSamples: [], snapshotIntervals: [], snapshotArrivalTimes: [], offsetSamples: [], serverOffset: null };
    const metrics = collectDebugMetrics({ ...empty, interpDelayMs: 0, local: null, unitsCount: 0, asteroidsCount: 0, projectilesCount: 0, playersCount: 0, now: 0 });
    expect(metrics).toMatchObject({ fps: 0, frameDtP99Ms: 0, serverOffsetMs: 0, rttSpreadMs: 0 });
  });
});
