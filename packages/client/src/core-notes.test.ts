import { describe, expect, it } from "vitest";
import { type NotePart, coreCovers, coreEffect, coreNote } from "./core-notes.js";

const part = (kind: string, gx: number, gy: number): NotePart => ({ kind, gx, gy });
const core = (type: string, gx: number, gy: number, level = 1): NotePart => ({ kind: "subcore", gx, gy, core: type, level });
const ship = [part("engine", -1, 0), part("turret", 1, 0), part("turret", 2, 0), part("cannon", 0, 9)];

describe("core notes", () => {
  it("give the numbers of each level", () => {
    expect(coreEffect("fury", 1)).toBe("10% faster guns");
    expect(coreEffect("harvest", 3)).toBe("50% more minerals");
  });

  it("count only the guns in a Fury's circle", () => {
    const after = [...ship, core("fury", 1, 1)];
    expect(coreCovers("fury", ship, after)).toEqual([{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }]);
    expect(coreNote("fury", 1, ship, after)).toEqual({ ok: true, text: "2 guns fire 10% faster" });
    expect(coreNote("fury", 1, ship, [...ship, core("fury", -3, 0)]).ok).toBe(false);
  });

  it("leave out what another core of the type already does as well", () => {
    const before = [...ship, core("fury", 1, 1)];
    expect(coreNote("fury", 1, before, [...before, core("fury", 1, -1)]).ok).toBe(false);
    const raised = [...ship, core("fury", 1, 1, 2)];
    expect(coreNote("fury", 2, before, raised)).toEqual({ ok: true, text: "2 guns fire 15% faster" });
  });

  it("say when a second core for the whole ship adds nothing", () => {
    const before = [...ship, core("harvest", 1, 1)];
    expect(coreNote("harvest", 1, before, [...before, core("harvest", 1, -1)])).toEqual({ ok: false, text: "Room to build, but no extra bonus" });
  });

  it("count a Rift's own bonus in the speed it promises", () => {
    const heavy = [...ship, ...[1, 2, 3].map((i) => part("engine", -2, i)), ...Array.from({ length: 20 }, (_, i) => part("armor", 3, i))];
    const { text } = coreNote("rift", 1, heavy, [...heavy, core("rift", 1, 1)]);
    const [from, to] = [...text.matchAll(/(\d+)%(?= →|$)/g)].map((m) => Number(m[1]));
    expect(to!).toBeGreaterThan(from!);
  });
});
