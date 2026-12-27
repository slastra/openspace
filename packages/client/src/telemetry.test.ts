import type { TelemetryMessage } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { Reporter } from "./telemetry.js";

const reporter = () => {
  const sent: TelemetryMessage[] = [];
  return { sent, r: new Reporter((m) => void sent.push(m), 1000) };
};
const none = () => ({});

describe("the reporter", () => {
  it("reports the worst of each window, then starts over", () => {
    const { sent, r } = reporter();
    for (let i = 0; i <= 60; i++) r.frame(i * 20, i === 30 ? 80 : 20, i === 10 ? 12 : 0, i === 10 ? 5 : 0, () => ({ units: 7 }));
    r.snapshot(33);
    r.snapshot(90);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ what: "perf", data: { frameMaxMs: 80, slowFrames: 1, driftMax: 12, errorMax: 5, units: 7, snapshotMaxMs: 0 } });
    expect(sent[0]!.data!.fps).toBeCloseTo(47.6, 0);
    for (let i = 61; i <= 111; i++) r.frame(i * 20, 20, 0, 0, none);
    expect(sent[1]).toMatchObject({ data: { frameMaxMs: 20, slowFrames: 0, driftMax: 0, snapshotMaxMs: 90, lateSnapshots: 1 } });
  });

  it("forgets a window the tab was hidden in", () => {
    const { sent, r } = reporter();
    r.frame(0, 20, 0, 0, none);
    r.frame(900, 880, 0, 0, none);
    r.pause();
    r.frame(5000, 20, 0, 0, none);
    r.frame(5500, 20, 0, 0, none);
    expect(sent).toEqual([]);
  });

  it("sends a mark at once, with how things stand", () => {
    const { sent, r } = reporter();
    r.frame(0, 16, 3, 1, none);
    r.mark({ parts: 9 });
    expect(sent).toEqual([{ what: "mark", data: expect.objectContaining({ driftMax: 3, parts: 9 }) }]);
  });

  it("reports only the first few errors", () => {
    const { sent, r } = reporter();
    r.hello({ touch: false });
    for (let i = 0; i < 20; i++) r.failed("boom", "game.ts:1");
    expect(sent.filter((m) => m.what === "error")).toHaveLength(5);
    expect(sent[0]).toEqual({ what: "hello", data: { touch: false } });
  });
});
