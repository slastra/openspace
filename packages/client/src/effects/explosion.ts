import { Container, Graphics } from "pixi.js";
import { lighten, mix, parseHexColor } from "../render/colors.js";
import { VAGUE } from "../render/palette.js";
import type { Fx } from "../render/fx.js";
import type { Effect } from "./manager.js";

const DURATION = 0.5;

/**
 * Something blowing up. The light, embers and smoke come from `fx`; what is
 * drawn here is the shockwave, which runs out to exactly `radius`, so a
 * rammer's blast shows the area it just damaged. Pass 0 for a small pop.
 */
export function createExplosion(fx: Fx, x: number, y: number, radius: number, color: string): Effect {
  const container = new Container();
  container.position.set(x, y);
  container.blendMode = "add";
  const tint = parseHexColor(color);
  const bright = lighten(tint, 0.6);
  const ring = new Graphics();
  container.addChild(ring);
  fx.blast(x, y, radius, tint);
  let elapsed = 0;
  return {
    container,
    update(dt: number) {
      elapsed += dt;
      if (elapsed >= DURATION || radius <= 0) return false;
      const t = elapsed / DURATION;
      const out = radius * (1 - (1 - t) ** 3);
      ring
        .clear()
        .circle(0, 0, out)
        .fill({ color: tint, alpha: 0.12 * (1 - t) })
        .stroke({ color: bright, width: 0.5 + 2.5 * (1 - t), alpha: 0.65 * (1 - t) ** 1.5 });
      return true;
    },
  };
}

/** A ship's core going: a flash that washes over the area, two shockwaves and
 *  a lot of debris. */
export function createCoreBlast(fx: Fx, x: number, y: number, color: string): Effect {
  const container = new Container();
  container.position.set(x, y);
  container.blendMode = "add";
  const tint = parseHexColor(color);
  const rings = new Graphics();
  container.addChild(rings);
  fx.blast(x, y, 90, tint);
  fx.emit({ x, y, life: 0.7, size: 260, endSize: 120, color: tint, alpha: 0.6 });
  fx.sparks(x, y, 34, lighten(tint, 0.3), 620);
  fx.smoke(x, y, 10, 42, 70);
  fx.chips(x, y, 16, mix(tint, VAGUE.visual, 0.3), 330, 6);
  // What is left of the reactor goes off piece by piece.
  const after = [0.16, 0.3, 0.47].map((at) => {
    const a = Math.random() * Math.PI * 2;
    const d = 26 + 40 * Math.random();
    return { at, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
  });
  let elapsed = 0;
  return {
    container,
    update(dt: number) {
      elapsed += dt;
      while (after[0] && elapsed >= after[0].at) {
        const next = after.shift()!;
        fx.blast(next.x, next.y, 34, tint);
      }
      const t = elapsed / 0.9;
      if (t >= 1) return false;
      rings.clear();
      for (const [delay, reach, width] of [[0, 210, 7], [0.14, 130, 4]] as const) {
        const u = (t - delay) / (1 - delay);
        if (u <= 0) continue;
        rings.circle(0, 0, reach * (1 - (1 - u) ** 3)).stroke({ color: lighten(tint, 0.5), width: width * (1 - u), alpha: 0.85 * (1 - u) });
      }
      return true;
    },
  };
}
