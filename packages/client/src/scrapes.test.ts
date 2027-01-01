import { ROCK_CELL, ROCK_FULL, RockGrid, rockGraze } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { createScrapes } from "./scrapes.js";

/** A round rock, `r` blocks across from its middle. */
function round(r: number): RockGrid {
  const size = 2 * r + 7;
  const rock = new RockGrid("r1", 0, 0, size, size);
  for (let i = 0; i < rock.fill.length; i++) {
    const d = Math.hypot((i % size) - r - 3, Math.floor(i / size) - r - 3);
    rock.fill[i] = Math.round(ROCK_FULL * Math.max(0, Math.min(1, 0.5 + (r - d) / 1.5)));
  }
  return rock;
}

const quiet = { sparks() {}, chips() {}, smoke() {}, light() {} };
const hull = [{ gx: 0, gy: -1 }, { gx: 0, gy: 1 }];
const rock = round(10);
const mid = 13 * ROCK_CELL;
/** The ship `out` from the rock's middle, a turn of `angle` around it. */
const poseAt = (out: number, angle: number) => ({ x: mid + Math.cos(angle) * out, y: mid + Math.sin(angle) * out, rotation: angle });
/** The distance from the middle at which the hull just runs along the rock. */
const touching = (() => {
  for (let out = 30 * ROCK_CELL; out > 0; out -= 1) if (rockGraze(poseAt(out, 0), hull, [rock])) return out - 2;
  throw new Error("the hull never meets the rock");
})();

describe("the sound of a hull on rock", () => {
  it("is heard where a ship slides along a rock, and stops when the ship does", () => {
    const scrapes = createScrapes(quiet);
    const ship = (angle: number) => [{ id: "a", pose: poseAt(touching, angle), hull }];
    // Around the rock at 200 units a second.
    let angle = 0;
    for (let i = 0; i < 12; i++) scrapes.tick(0.05, ship((angle += (200 * 0.05) / touching)), () => [rock]);
    const heard = scrapes.loudest(mid, mid);
    expect(heard.strength).toBeGreaterThan(0.45);
    expect(heard.strength).toBeLessThanOrEqual(1);
    expect(Math.hypot(heard.x - mid, heard.y - mid)).toBeCloseTo(10 * ROCK_CELL, -1.5);
    // At rest against it.
    for (let i = 0; i < 4; i++) scrapes.tick(0.05, ship(angle), () => [rock]);
    expect(scrapes.loudest(mid, mid).strength).toBe(0);
  });

  it("is of the nearer ship when two are at it", () => {
    const scrapes = createScrapes(quiet);
    let angle = 0;
    for (let i = 0; i < 12; i++) {
      angle += (200 * 0.05) / touching;
      scrapes.tick(0.05, [{ id: "east", pose: poseAt(touching, angle), hull }, { id: "west", pose: poseAt(touching, angle + Math.PI), hull }], () => [rock]);
    }
    expect(scrapes.loudest(mid + 400, mid).x).toBeGreaterThan(mid);
    expect(scrapes.loudest(mid - 400, mid).x).toBeLessThan(mid);
  });

  it("is silent away from rock", () => {
    const scrapes = createScrapes(quiet);
    for (let i = 0; i < 12; i++) scrapes.tick(0.05, [{ id: "a", pose: { x: 5000 + i * 10, y: 0, rotation: 0 }, hull }], () => [rock]);
    expect(scrapes.loudest(5000, 0).strength).toBe(0);
  });
});
