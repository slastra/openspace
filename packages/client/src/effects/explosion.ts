import { Container, Graphics } from "pixi.js";
import { lighten, mix, parseHexColor } from "../render/colors.js";
import { INK, VAGUE } from "../render/palette.js";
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

/** A core about to go: a ring around all it will hurt, another closing in on it
 *  that lands as it does, and the reactor flaring up. `threat` is whether it
 *  can hurt whoever is watching. */
export function createCoreFuse(
  fx: Fx,
  at: { x: number; y: number },
  radius: number,
  color: string,
  seconds: number,
  threat: boolean,
  onBlast: () => void,
): Effect {
  const container = new Container();
  container.position.set(at.x, at.y);
  const tint = threat ? INK.danger : parseHexColor(color);
  const glow = parseHexColor(color);
  const ring = new Graphics();
  container.addChild(ring);
  // By the clock, not by frames: the server won't wait for a slow screen.
  const litAt = performance.now();
  return {
    container,
    update() {
      const t = (performance.now() - litAt) / 1000 / seconds;
      if (t >= 1) {
        onBlast();
        return false;
      }
      // Beats faster and faster.
      const beat = 0.5 + 0.5 * Math.cos((2 * t + 3.5 * t * t) * Math.PI * 2);
      const strength = threat ? 1 : 0.5;
      ring
        .clear()
        .circle(0, 0, radius)
        .fill({ color: tint, alpha: (0.05 + 0.07 * beat + 0.05 * t) * strength })
        .stroke({ color: tint, width: 1.5, alpha: (0.55 + 0.4 * beat) * strength })
        .circle(0, 0, radius * (1 - t * t))
        .stroke({ color: tint, width: 1 + 1.5 * t, alpha: 0.7 * strength });
      fx.light(at.x, at.y, 30 + 70 * t * t + 16 * beat, glow, 0.5 + 0.4 * t);
      fx.light(at.x, at.y, 12 + 22 * t, 0xffffff, 0.4 + 0.5 * t * beat);
      return true;
    },
  };
}

/** A core going up: a white flash, a fireball that fills the area, a lot of
 *  debris, and three shockwaves, the first out to `radius`, which is how far it hurts. */
export function createCoreBlast(fx: Fx, x: number, y: number, color: string, radius: number): Effect {
  const container = new Container();
  container.position.set(x, y);
  container.blendMode = "add";
  const tint = parseHexColor(color);
  const rings = new Graphics();
  container.addChild(rings);
  // 1 at the size of a middling ship.
  const big = radius / 250;
  fx.blast(x, y, 120 * big, tint);
  fx.emit({ x, y, life: 0.22, size: radius * 1.3, endSize: radius * 0.9, color: 0xffffff, alpha: 0.75 });
  fx.emit({ x, y, life: 1.1, size: radius * 1.6, endSize: radius * 0.6, color: tint, alpha: 0.8 });
  fx.sparks(x, y, Math.round(60 * big), lighten(tint, 0.3), 760 * big);
  fx.smoke(x, y, Math.round(16 * big), 58, 110 * big);
  fx.chips(x, y, Math.round(26 * big), mix(tint, VAGUE.visual, 0.3), 330 * big, 6);
  // What is left of the reactor goes off piece by piece.
  const after = [0.12, 0.22, 0.32, 0.44, 0.58, 0.75].map((at) => {
    const a = Math.random() * Math.PI * 2;
    const d = (30 + 90 * Math.random()) * big;
    return { at, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
  });
  let elapsed = 0;
  return {
    container,
    update(dt: number) {
      elapsed += dt;
      while (after[0] && elapsed >= after[0].at) {
        const next = after.shift()!;
        fx.blast(next.x, next.y, 48 * big, tint);
      }
      const t = elapsed / 1.2;
      if (t >= 1) return false;
      rings.clear();
      for (const [delay, reach, width] of [[0, radius, 14], [0.1, radius * 0.8, 7], [0.24, radius * 0.5, 4]] as const) {
        const u = (t - delay) / (1 - delay);
        if (u <= 0) continue;
        rings.circle(0, 0, reach * (1 - (1 - u) ** 5)).stroke({ color: lighten(tint, 0.5), width: width * (1 - u), alpha: 0.85 * (1 - u) });
      }
      return true;
    },
  };
}
