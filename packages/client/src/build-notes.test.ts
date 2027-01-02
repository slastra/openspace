import { describe, expect, it } from "vitest";
import { MODULE_KIND_META, upgradeCost } from "@openspace/shared";
import { bubbleStop } from "./bubble-stop.js";
import { type BuiltPart, blockedNote, gunFields, recycleNote, speedNote, upgradeOffer } from "./build-notes.js";

const part = (kind: string, gx: number, gy: number, more: Partial<BuiltPart> = {}): BuiltPart => {
  const hp = MODULE_KIND_META[kind]!.hp;
  return { kind, gx, gy, level: 1, finished: true, upgradesAt: 0, hp, maxHp: hp, ...more };
};

const purse = (credits: number, ruby = 0) => ({ credits, jade: 0, cobalt: 0, ruby, iron: 0 });

describe("upgradeOffer", () => {
  it("names the price and what it buys", () => {
    const turret = part("turret", 1, 0);
    const price = upgradeCost(turret)!;
    expect(upgradeOffer(turret, purse(price, 20))).toEqual({ ok: true, text: `Level 2 for {gold:${price}} {ruby:20} · +50% damage` });
    expect(upgradeOffer(part("armor", 1, 0), purse(1000)).text).toBe("Level 2 for {gold:12} · +50% HP");
    expect(upgradeOffer(part("saw", 1, 0), purse(1000)).text).toContain("damage");
  });

  it("says why not", () => {
    const turret = part("turret", 1, 0);
    const price = upgradeCost(turret)!;
    expect(upgradeOffer(turret, purse(price - 1, 20))).toEqual({ ok: false, text: `Level 2 costs {gold:${price}} {ruby:20}` });
    expect(upgradeOffer(turret, purse(price, 19))).toEqual({ ok: false, text: `Level 2 costs {gold:${price}} {ruby:20}` });
    expect(upgradeOffer(part("turret", 1, 0, { level: 2 }), purse(1000, 59)).text).toBe("Level 3 costs {gold:100} {ruby:60}");
    expect(upgradeOffer(part("turret", 1, 0, { level: 3 }), purse(1000, 1000))).toEqual({ ok: false, text: "Highest level" });
    expect(upgradeOffer(part("turret", 1, 0, { finished: false }), purse(1000, 1000))).toMatchObject({ ok: false, busy: true });
    expect(upgradeOffer(part("turret", 1, 0, { upgradesAt: 5 }), purse(1000, 1000))).toMatchObject({ ok: false, busy: true, text: "Upgrading to level 2" });
  });
});

describe("notes", () => {
  it("say what a part does to the ship's speed, and nothing when it does nothing", () => {
    const own = [part("engine", -1, 0)];
    expect(speedNote(own, [{ kind: "armor", gx: 1, gy: 0 }, { kind: "armor", gx: 1, gy: 1 }, { kind: "bay", gx: 0, gy: 1 }, { kind: "bay", gx: 0, gy: -1 }])).toMatch(/^Speed \d+% → \d+%$/);
    expect(speedNote(own, [])).toBe("");
  });

  it("tell a saw from a cannon", () => {
    expect(blockedNote("saw")).toContain("blade");
    expect(blockedNote("cannon")).toContain("shots");
  });

  it("pay back less for a hurt part, and say what becomes of a core", () => {
    const whole = part("armor", 1, 0);
    const hurt = part("armor", 1, 0, { hp: whole.maxHp / 2 });
    expect(+recycleNote(hurt, false)).toBeLessThan(+recycleNote(whole, false));
    const placing = part("subcore", 2, 0, { finished: false });
    expect(recycleNote(placing, false)).toContain("core back");
    expect(recycleNote(placing, true)).toContain("core lost");
  });
});

describe("gunFields", () => {
  it("gives a saw its blade in place of a field, and none when its own ship is in the way", () => {
    const saw = { kind: "saw", gx: 1, gy: 0, facing: 0 };
    const [open] = gunFields([saw], []);
    expect(open!.blade).toEqual({ heading: 0, reach: MODULE_KIND_META.saw!.bladeReach });
    expect(open!.open.length).toBe(1);
    const [shut] = gunFields([saw, { kind: "hull", gx: 2, gy: 0 }], []);
    expect(shut!.open).toEqual([]);
  });

  it("marks the one in hand", () => {
    const turret = { kind: "turret", gx: 1, gy: 0 };
    const added = { kind: "turret", gx: -1, gy: 0 };
    expect(gunFields([turret], [added]).map((f) => f.bright)).toEqual([false, true]);
    expect(gunFields([turret], [], turret).map((f) => f.bright)).toEqual([true]);
  });
});

describe("bubbleStop", () => {
  const dome = { x: 100, y: 0, reach: 50, color: "#fff" };

  it("stops a shot where it meets the dome over its target", () => {
    const stop = bubbleStop([dome], { x: 0, y: 0 }, { x: 100, y: 0 })!;
    expect(stop.x).toBeCloseTo(50);
    expect(stop.y).toBeCloseTo(0);
    expect(Math.abs(stop.out)).toBeCloseTo(Math.PI);
  });

  it("lets through what isn't under it, and what is fired from inside", () => {
    expect(bubbleStop([dome], { x: 0, y: 0 }, { x: 40, y: 0 })).toBeNull();
    expect(bubbleStop([dome], { x: 0, y: 0 }, { x: 200, y: 0 })).toBeNull(); // goes through, ends beyond
    expect(bubbleStop([dome], { x: 90, y: 0 }, { x: 110, y: 0 })).toBeNull();
    expect(bubbleStop([], { x: 0, y: 0 }, { x: 100, y: 0 })).toBeNull();
  });

  it("takes the first of two", () => {
    const outer = { x: 80, y: 0, reach: 60, color: "#000" };
    expect(bubbleStop([dome, outer], { x: 0, y: 0 }, { x: 100, y: 0 })!.color).toBe("#000");
  });
});
