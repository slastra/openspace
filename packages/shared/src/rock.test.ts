import { describe, expect, it } from "vitest";
import { ROCK_CELL, ROCK_FULL, RockGrid, clearRocks, oreGrade, oreLevel, oreShare, packBlock, packBlocks, packRock, parseRockSpot, pushOut, rockBetween, rockContact, rockFitter, rockSpotId, unpackBlocks, unpackRock } from "./rock.js";

/** A round rock around block (`r` + 3, `r` + 3), `r` blocks across from its middle. */
function round(r: number, gx = 0, gy = 0): RockGrid {
  const size = 2 * r + 7;
  const rock = new RockGrid("r1", gx, gy, size, size);
  for (let i = 0; i < rock.fill.length; i++) {
    const d = Math.hypot((i % size) - r - 3, Math.floor(i / size) - r - 3);
    rock.fill[i] = Math.round(ROCK_FULL * Math.max(0, Math.min(1, 0.5 + (r - d) / 1.5)));
  }
  return rock;
}
const wing = [-3, -2, -1, 1, 2, 3].map((gy) => ({ gx: 0, gy }));

describe("rock surface", () => {
  const rock = round(10);
  const mid = 13 * ROCK_CELL;

  it("is solid inside, open outside, and where a round rock should end", () => {
    expect(rock.isSolid(mid, mid)).toBe(true);
    expect(rock.isSolid(mid + 9.5 * ROCK_CELL, mid)).toBe(true);
    expect(rock.isSolid(mid + 10.5 * ROCK_CELL, mid)).toBe(false);
    expect(rock.isSolid(-5000, 90)).toBe(false);
  });

  it("stops a line of fire at the surface", () => {
    const t = rockBetween(rock, mid - 1000, mid, mid + 1000, mid)!;
    expect(mid - 1000 + 2000 * t).toBeGreaterThan(mid - 11 * ROCK_CELL);
    expect(mid - 1000 + 2000 * t).toBeLessThan(mid - 9 * ROCK_CELL);
    expect(rockBetween(rock, mid - 1000, mid - 400, mid + 1000, mid - 400)).toBeNull();
    expect(rockBetween(rock, 9000, 9000, 9500, 9000)).toBeNull();
  });
});

describe("clearRocks", () => {
  const rock = round(10);
  const mid = 13 * ROCK_CELL;

  it("leaves a hull in the open alone", () => {
    expect(clearRocks({ x: 1990, y: 2000 }, { x: 2000, y: 2000 }, 0, 0.3, wing, [rock])).toEqual({ x: 2000, y: 2000, rotation: 0.3 });
  });

  it("holds a hull that keeps flying into it at the surface, without shaking", () => {
    let at = { x: mid - 500, y: mid + 40 };
    const xs: number[] = [];
    for (let i = 0; i < 200; i++) {
      at = clearRocks(at, { x: at.x + 10, y: at.y }, 0, 0, wing, [rock]);
      xs.push(at.x);
      expect(rock.at(at.x, at.y)).toBeLessThan(0.5);
    }
    const last = xs.slice(-40);
    // It slides along to where it can go no farther, or around and on.
    for (let i = 2; i < last.length; i++) expect(Math.abs(last[i]! - 2 * last[i - 1]! + last[i - 2]!)).toBeLessThan(0.5);
  });

  it("doesn't let a wide ship's own wing fling it off a rock", () => {
    const at = { x: mid - 10 * ROCK_CELL - 18, y: mid - 100 };
    const held = clearRocks(at, at, 0, -0.6, wing, [rock]);
    expect(Math.hypot(held.x - at.x, held.y - at.y)).toBeLessThanOrEqual(10.5);
    expect(rockContact(held, wing, [rock])?.depth ?? 0).toBeLessThan(3);
  });

  it("keeps a hull still that is pressed into a corner, and lets it slide along a wall", () => {
    // A notch two blocks wide in the face of a square rock, and a core flown into it.
    const square = new RockGrid("s", 0, 0, 30, 30);
    for (let y = 4; y < 26; y++) for (let x = 12; x < 26; x++) square.fill[y * square.w + x] = ROCK_FULL;
    for (const y of [14, 15]) for (const x of [12, 13]) square.fill[y * square.w + x] = 0;
    let at = { x: 6 * ROCK_CELL, y: 14.5 * ROCK_CELL + 3 };
    const seen: { x: number; y: number }[] = [];
    for (let i = 0; i < 150; i++) {
      at = clearRocks(at, { x: at.x + 9, y: at.y + 2 }, 0, 0, [], [square]);
      seen.push(at);
    }
    const rest = seen.slice(-60);
    for (const p of rest) expect(Math.hypot(p.x - rest[0]!.x, p.y - rest[0]!.y)).toBeLessThan(0.05);
    expect(at.x).toBeGreaterThan(11 * ROCK_CELL);

    // Flown at the flat face above the notch at an angle, it keeps going along it.
    at = { x: 8 * ROCK_CELL, y: 6 * ROCK_CELL };
    for (let i = 0; i < 40; i++) at = clearRocks(at, { x: at.x + 7, y: at.y + 7 }, 0, 0, [], [square]);
    expect(at.y).toBeGreaterThan(6 * ROCK_CELL + 40 * 7 * 0.5);
    expect(square.isSolid(at.x, at.y)).toBe(false);
  });

  it("lets a bare core down a shaft two blocks wide, and not a wide ship", () => {
    const dug = round(10);
    for (let x = 0; x < 14; x++) for (const y of [13, 14]) dug.fill[y * dug.w + x] = 0;
    const along = (hull: { gx: number; gy: number }[]) => {
      let at = { x: 0, y: 13.5 * ROCK_CELL };
      for (let i = 0; i < 120; i++) at = clearRocks(at, { x: at.x + 8, y: at.y }, 0, 0, hull, [dug]);
      return at.x;
    };
    expect(along([])).toBeGreaterThan(11 * ROCK_CELL);
    expect(along(wing)).toBeLessThan(6 * ROCK_CELL);
  });

  it("says where a hull touches, and whether one fits", () => {
    const pose = { x: mid - 10.2 * ROCK_CELL, y: mid, rotation: 0 };
    const contact = rockContact(pose, [], [rock])!;
    expect(contact.part).toBe(-1);
    expect(contact.nx).toBeLessThan(-0.9);
    expect(rockContact({ ...pose, x: -900 }, [], [rock])).toBeNull();
    const fits = rockFitter(wing, 0, [rock]);
    expect(fits(mid, mid)).toBe(false);
    expect(fits(mid - 700, mid)).toBe(true);
  });

  it("moves a drone out to the surface", () => {
    const out = pushOut(rock, mid + 9.8 * ROCK_CELL, mid)!;
    expect(out.nx).toBeGreaterThan(0.9);
    expect(pushOut(rock, mid + 12 * ROCK_CELL, mid)).toBeNull();
  });
});

describe("packing", () => {
  it("brings back the same blocks, and the largest rock is small on the wire", () => {
    const rock = round(26);
    rock.ore[rock.w * 20 + 20] = 9;
    rock.kind[rock.w * 20 + 20] = 3;
    const block = (i: number) => packBlock(rock.fill[i]!, rock.ore[i]!, rock.kind[i]!);
    const data = packRock(block, rock.fill.length);
    expect(data.length).toBeLessThan(3600);
    const copy = new RockGrid("r1", 0, 0, rock.w, rock.h);
    expect(unpackRock(copy, data)).toBe(true);
    expect(copy.fill).toEqual(rock.fill);
    expect(copy.ore).toEqual(rock.ore);
    expect(copy.kind).toEqual(rock.kind);
    rock.fill[1500] = 3;
    rock.ore[1500] = 7;
    rock.kind[1500] = 4;
    unpackBlocks(copy, packBlocks([1500], block));
    expect([copy.fill[1500], copy.ore[1500], copy.kind[1500]]).toEqual([3, 7, 4]);
    expect(unpackRock(copy, data.slice(0, 20))).toBe(false);
  });

  it("tells the grade of ore and how much is left in one number", () => {
    const levels = ([1, 2, 3] as const).flatMap((grade) => [0.01, 0.4, 1].map((share) => ({ grade, share, level: oreLevel(grade, share) })));
    expect(new Set(levels.map((l) => l.level)).size).toBe(9);
    for (const { grade, share, level } of levels) {
      expect(level).toBeLessThanOrEqual(15);
      expect(oreGrade(level)).toBe(grade);
      expect(oreShare(level)).toBeCloseTo(Math.max(0.2, share));
    }
    expect([oreGrade(0), oreShare(0)]).toEqual([0, 0]);
  });

  it("names a block of a rock", () => {
    expect(parseRockSpot(rockSpotId("k12", 345))).toEqual({ rockId: "k12", cell: 345 });
    for (const bad of ["", "u12", ":3", "k1:x", "k1:-2"]) expect(parseRockSpot(bad)).toBeNull();
  });
});
