import { Container, Graphics } from "pixi.js";
import { JUMP_SHOCK_REACH } from "@openspace/shared";
import { lighten, parseHexColor } from "../render/colors.js";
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
      g.circle(to.x, to.y, radius + 12).fill({ color: bright, alpha: 0.3 * (1 - t) ** 3 });
      return true;
    },
  };
}
