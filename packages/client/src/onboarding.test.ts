import { describe, expect, it } from "vitest";
import { DONE_MS, LATER_MS, type PilotState, QUIET_MS, type TipStorage, Tips } from "./onboarding.js";

const NEW: PilotState = { miners: 0, minersOut: 0, parts: 0, arms: 0, jumped: false, slow: false, hurt: false, dig: false, rich: false, ore: false, levels: false };
const VETERAN: PilotState = { ...NEW, miners: 2, minersOut: 1, parts: 3, arms: 1, jumped: true };

function memory(start: Record<string, string> = {}): TipStorage {
  const items = new Map(Object.entries(start));
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
}

describe("tips", () => {
  it("go one step at a time, with a moment for each that is done", () => {
    const tips = new Tips(false, memory());
    expect(tips.next(NEW, 0)).toMatchObject({ id: "miners", step: 1, steps: 5, kind: "miner" });
    expect(tips.next({ ...NEW, miners: 1 }, 10)?.id).toBe("miners");
    const two = { ...NEW, miners: 2 };
    expect(tips.next(two, 20)).toMatchObject({ id: "miners", done: true });
    expect(tips.next(two, 20 + DONE_MS - 1)?.done).toBe(true);
    expect(tips.next(two, 20 + DONE_MS)).toMatchObject({ id: "rock", done: false });
  });

  it("pass over what was already done", () => {
    expect(new Tips(false, memory()).next({ ...VETERAN, jumped: false }, 0)?.id).toBe("jump");
  });

  it("don't start over after a death or on the next visit", () => {
    const storage = memory();
    const tips = new Tips(false, storage);
    tips.next(NEW, 0);
    tips.next({ ...NEW, miners: 2 }, 10);
    expect(tips.next(null, 20)).toBeNull();
    expect(tips.next(NEW, 10 + DONE_MS)?.id).toBe("rock");
    expect(new Tips(false, storage).next(NEW, 0)?.id).toBe("rock");
  });

  it("leave alone whoever finished the old coaching, or skips", () => {
    expect(new Tips(false, memory({ "openspace.onboarded": "1" })).next(NEW, 0)).toBeNull();
    const storage = memory();
    const tips = new Tips(false, storage);
    tips.next(NEW, 0);
    tips.skip(5);
    expect(tips.next(NEW, 10)).toBeNull();
    expect(new Tips(false, storage).next(NEW, 0)).toBeNull();
  });

  it("say later ones once, when they matter, and not back to back", () => {
    const storage = memory({ "openspace.onboarded": "1" });
    const tips = new Tips(false, storage);
    const both = { ...VETERAN, slow: true, hurt: true };
    expect(tips.next(both, 0)?.id).toBe("slow");
    expect(tips.next(both, LATER_MS)).toBeNull();
    expect(tips.next(both, LATER_MS + QUIET_MS - 1)).toBeNull();
    expect(tips.next(both, LATER_MS + QUIET_MS)?.id).toBe("hurt");
    // Mended: no need to go on about it.
    expect(tips.next(VETERAN, LATER_MS + QUIET_MS + 1)).toBeNull();
    expect(new Tips(false, storage).next(both, 0)).toBeNull();
  });

  it("survive garbled storage", () => {
    expect(new Tips(true, memory({ "openspace.tips": "{nope" })).next(NEW, 0)?.text).toContain("Tap");
  });
});
