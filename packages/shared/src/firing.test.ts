import { describe, expect, it } from "vitest";
import { gunHeading, isShadowed, openField, openShare, shadowsOn } from "./firing.js";
import { MODULE_KIND_META } from "./modules.js";
import { cellToWorld, firstCellHit } from "./hull.js";

const HULL = [{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }, { gx: 1, gy: 1 }, { gx: 0, gy: 1 }, { gx: -1, gy: 0 }, { gx: 2, gy: -1 }];

describe("field of fire", () => {
  it("agrees with tracing the shot through the hull", () => {
    const pose = { x: 0, y: 0, rotation: 0 };
    for (const gun of HULL) {
      const rest = HULL.filter((m) => m !== gun);
      const from = cellToWorld(pose, gun.gx, gun.gy);
      const shadows = shadowsOn({ ...gun, kind: "cannon" }, HULL);
      for (let a = 0.013; a < Math.PI * 2; a += 0.05) {
        const to = { x: from.x + Math.cos(a) * 2000, y: from.y + Math.sin(a) * 2000 };
        expect(isShadowed(shadows, a)).toBe(firstCellHit(pose, rest, from, to) !== null);
      }
    }
  });

  it("measures how much of its field a gun can use", () => {
    expect(openShare({ gx: 1, gy: 0, kind: "turret" }, [])).toBeCloseTo(1);
    const around = [[1, 0], [3, 0], [2, 1], [2, -1], [1, 1], [1, -1], [3, 1], [3, -1]].map(([gx, gy]) => ({ gx: gx!, gy: gy! }));
    expect(openShare({ gx: 2, gy: 0, kind: "turret" }, around)).toBe(0);
    expect(openShare({ gx: 1, gy: 0, kind: "cannon" }, [])).toBeCloseTo(1);
    expect(openShare({ gx: 1, gy: 0, kind: "cannon" }, [{ gx: 2, gy: 0 }])).toBe(0);
  });

  it("lets turrets fire over their own ship, but for armor and other guns", () => {
    for (const kind of Object.keys(MODULE_KIND_META)) {
      const share = openShare({ gx: 1, gy: 0, kind: "turret" }, [{ gx: 2, gy: 0, kind }]);
      if (["armor", "turret", "cannon"].includes(kind)) expect(share).toBeLessThan(0.9);
      else expect(share).toBeCloseTo(1);
    }
  });

  it("puts a cannon's field on the side it faces", () => {
    const wall = [{ gx: 2, gy: 0, kind: "armor" }];
    for (const facing of [0, 1, 2, 3]) {
      const gun = { gx: 1, gy: 0, kind: "cannon", facing };
      // The bow is walled off, and the ship's own core is astern.
      expect(openShare(gun, wall)).toBeCloseTo(facing % 2);
      if (facing % 2 === 0) continue;
      const [[from, to]] = openField(gun, wall) as [[number, number]];
      expect((from + to) / 2).toBeCloseTo(gunHeading(gun));
    }
  });

  it("lets cannons fire over a shield generator, and nothing else", () => {
    for (const kind of Object.keys(MODULE_KIND_META)) {
      const share = openShare({ gx: 1, gy: 0, kind: "cannon" }, [{ gx: 2, gy: 0, kind }]);
      if (kind === "shield") expect(share).toBeCloseTo(1);
      else expect(share).toBe(0);
    }
  });
});
