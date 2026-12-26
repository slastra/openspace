import { Container, Graphics } from "pixi.js";
import { JUMP_SHOCK_REACH } from "@openspace/shared";
import { lighten, parseHexColor } from "../render/colors.js";
import type { Fx } from "../render/fx.js";
import type { Effect } from "./manager.js";

const DURATION = 0.5;
const STREAK_S = 0.28;
const COLLAPSE_S = 0.2;

/**
 * A ship jumping: it collapses to a point where it left, a streak shoots
 * along the way, and it lands in a flash with a ring running out as far as
 * the shockwave reaches. `radius` is the ship's own.
 */
export function createJumpEffect(
  fx: Fx,
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
  color: string,
): Effect {
  const container = new Container();
  const g = new Graphics({ blendMode: "add" });
  container.addChild(g);
  const tint = parseHexColor(color);
  const bright = lighten(tint, 0.6);
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;

  fx.emit({ ...to, life: 0.35, size: radius * 2.4, endSize: radius, color: bright, alpha: 0.9 });
  fx.sparks(to.x, to.y, 26, bright, 420);
  fx.emit({ ...from, life: 0.25, size: radius * 1.6, endSize: 6, color: bright, alpha: 0.8 });
  // What it drags along the way hangs in the air a moment.
  const motes = Math.min(60, Math.round(length / 14));
  for (let i = 0; i < motes; i++) {
    const along = Math.random() * length;
    const side = (Math.random() - 0.5) * radius * 1.2;
    fx.emit({
      x: from.x + ux * along - uy * side,
      y: from.y + uy * along + ux * side,
      vx: ux * 160,
      vy: uy * 160,
      life: 0.25 + 0.5 * Math.random(),
      size: 1.7,
      endSize: 0.5,
      color: bright,
      drag: 2,
      stretch: 6,
    });
  }

  let elapsed = 0;
  return {
    container,
    update(dt) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      g.clear();

      const collapse = elapsed / COLLAPSE_S;
      if (collapse < 1) {
        g.circle(from.x, from.y, (radius + 16) * (1 - collapse)).stroke({ color: bright, width: 2.5, alpha: 0.9 });
      }

      const streak = elapsed / STREAK_S;
      if (streak < 1) {
        // Its tail catches up with the ship as it fades.
        const tail = streak * streak * length;
        const w = Math.max(3, radius * 0.45) * (1 - streak);
        const tx = from.x + ux * tail;
        const ty = from.y + uy * tail;
        g.poly([tx, ty, to.x - uy * w, to.y + ux * w, to.x + uy * w, to.y - ux * w]).fill({
          color: tint,
          alpha: 0.5 * (1 - streak),
        });
        g.moveTo(tx, ty).lineTo(to.x, to.y).stroke({ color: bright, width: 2, alpha: 0.9 * (1 - streak) });
      }

      const t = elapsed / DURATION;
      const out = 1 - (1 - t) ** 3;
      g.circle(to.x, to.y, radius + JUMP_SHOCK_REACH * out).stroke({
        color: bright,
        width: 1 + 5 * (1 - t),
        alpha: 0.8 * (1 - t),
      });
      return true;
    },
  };
}
