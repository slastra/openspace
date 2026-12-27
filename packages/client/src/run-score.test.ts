import { describe, expect, it } from "vitest";
import { MODULE_KIND_META } from "@openspace/shared";
import { createRun } from "./run-score.js";

const STARTER = MODULE_KIND_META.engine!.cost;
const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};

describe("a run's score", () => {
  it("times the life, and keeps the most the ship was worth", () => {
    const run = createRun(memory(), 1000);
    run.track(40);
    run.track(120);
    run.track(60);
    run.kills = 2;
    expect(run.end(31_400)).toEqual({ seconds: 30, kills: 2, peak: 120, best: 120, record: true });
  });

  it("calls it a record only when the best was beaten", () => {
    const storage = memory();
    const run = createRun(storage, 0);
    run.track(200);
    expect(run.end(1000).record).toBe(true);
    run.start(1000);
    run.track(150);
    expect(run.end(2000)).toMatchObject({ peak: 150, best: 200, record: false, kills: 0 });
    // And the next visit knows.
    const later = createRun(storage, 0);
    later.track(180);
    expect(later.end(1000)).toMatchObject({ best: 200, record: false });
  });

  it("makes nothing of dying in the ship you were given", () => {
    const run = createRun(memory(), 0);
    run.track(STARTER);
    expect(run.end(1000)).toMatchObject({ peak: STARTER, best: STARTER, record: false });
  });

  it("works with storage blocked", () => {
    const run = createRun(null, 0);
    run.track(90);
    expect(run.end(1000)).toMatchObject({ best: 90, record: true });
    const broken = createRun({ getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } }, 0);
    broken.track(90);
    expect(broken.end(1000).record).toBe(true);
  });
});
