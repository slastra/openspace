import { Container } from "pixi.js";
import { lighten, parseHexColor } from "../render/colors.js";
import type { Fx } from "../render/fx.js";
import type { Effect } from "./manager.js";

const DURATION = 0.2;

/**
 * A short-lived laser beam from (x1,y1) to (x2,y2): a hot core in a wide glow
 * that thins out as it fades, light at the muzzle, and sparks where it bites,
 * thrown back the way it came. The ends are where they were when it fired.
 *
 * `intensity` (0..1) dims distant shots. `power` widens the beam: turrets
 * pass theirs, so an upgraded one looks it.
 */
export function createBeam(
  fx: Fx,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  intensity = 1,
  power = 1,
): Effect {
  const tint = parseHexColor(color);
  const bright = lighten(tint, 0.75);
  const a = Math.max(0, Math.min(1, intensity));
  const angle = Math.atan2(y2 - y1, x2 - x1);
  // The soft shape fades out toward its ends, so it is drawn a little long.
  const length = Math.hypot(x2 - x1, y2 - y1) * 1.06;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  fx.muzzle(x1, y1, angle, 6 + 2 * power, tint);
  fx.sparks(x2, y2, Math.round(3 + 3 * power), bright, 150, angle + Math.PI, 1.1);
  let elapsed = 0;
  return {
    container: new Container(),
    update(dt: number) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      const t = elapsed / DURATION;
      const left = (1 - t) ** 1.5 * a;
      fx.streak(mx, my, angle, length, (15 - 7 * t) * power, tint, left);
      fx.streak(mx, my, angle, length, (5 - 3 * t) * power, bright, left);
      fx.light(x2, y2, (15 + 5 * power) * (1 - 0.4 * t), bright, 0.9 * left);
      return true;
    },
  };
}
