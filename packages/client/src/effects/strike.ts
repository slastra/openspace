import { Container, Graphics } from "pixi.js";
import { lighten, parseHexColor } from "../render/colors.js";
import type { Fx } from "../render/fx.js";
import { INK } from "../render/palette.js";
import type { Effect } from "./manager.js";

/** How long the beam itself stays. */
const FIRE_SECONDS = 0.45;

/**
 * A named boss's beam: first the strip it will cross, filling from the edges
 * inward so it closes as the beam fires, then the beam. `from` is where the
 * boss is now, or null once it is gone, and then nothing comes.
 */
export function createBeamStrike(
  fx: Fx,
  from: () => { x: number; y: number } | null,
  beam: { angle: number; length: number; radius: number; color: string; seconds: number },
  onFire: () => void,
): Effect {
  const container = new Container();
  const g = new Graphics();
  container.addChild(g);
  container.rotation = beam.angle;
  const { length, radius } = beam;
  const tint = parseHexColor(beam.color);
  // By the clock, not by frames: the server won't wait for a slow screen.
  const began = performance.now();
  let fired = false;
  return {
    container,
    update() {
      const t = (performance.now() - began) / 1000 / beam.seconds;
      const at = from();
      if (at) container.position.set(at.x, at.y);
      else if (!fired) return false;
      g.clear();
      if (t < 1) {
        const beat = 0.5 + 0.5 * Math.cos((2 * t + 3.5 * t * t) * Math.PI * 2);
        const open = radius * (1 - t * t);
        g.rect(0, -radius, length, radius * 2).fill({ color: INK.danger, alpha: 0.06 + 0.05 * beat + 0.06 * t });
        g.rect(0, -radius, length, radius - open).rect(0, open, length, radius - open).fill({ color: INK.danger, alpha: 0.16 });
        g.moveTo(0, -radius).lineTo(length, -radius).moveTo(0, radius).lineTo(length, radius).stroke({ color: INK.danger, width: 1.5, alpha: 0.6 + 0.4 * beat });
        if (at) {
          fx.light(at.x, at.y, 40 + 120 * t * t, tint, 0.4 + 0.5 * t);
          fx.light(at.x, at.y, 14 + 34 * t, 0xffffff, 0.3 + 0.6 * t * beat);
        }
        return true;
      }
      if (!fired) {
        fired = true;
        container.blendMode = "add";
        onFire();
      }
      const u = (t - 1) * (beam.seconds / FIRE_SECONDS);
      if (u >= 1) return false;
      const left = (1 - u) ** 1.5;
      for (const [width, color, alpha] of [[1, tint, 0.35], [0.6, lighten(tint, 0.4), 0.6], [0.24, 0xffffff, 0.95]] as const) {
        const w = radius * width * (0.4 + 0.6 * left);
        g.rect(0, -w, length, w * 2).fill({ color, alpha: alpha * left });
      }
      return true;
    },
  };
}
