import { Container, Graphics } from "pixi.js";
import { lighten, parseHexColor } from "../render/colors.js";
import type { Effect } from "./manager.js";

const DURATION = 0.18;
const DEFAULT_RADIUS = 7;

/**
 * Tiny terminal flash for an expired or impacting projectile. Just a small
 * ring that expands + fades around a flash in the middle, lighter than a unit
 * death burst (no shards, no flying debris) so a stream of gunner shots
 * doesn't blanket the screen in particle clutter. A turret's burst passes its
 * own reach as `radius`.
 */
export function createBulletPop(x: number, y: number, color: string, radius = DEFAULT_RADIUS): Effect {
  const container = new Container();
  container.x = x;
  container.y = y;
  const tint = parseHexColor(color);
  const bright = lighten(tint, 0.7);

  const ring = new Graphics();
  const dot = new Graphics();
  container.addChild(ring);
  container.addChild(dot);

  let elapsed = 0;
  return {
    container,
    update(dt: number) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      const t = elapsed / DURATION;
      const r = radius * (1 - Math.pow(1 - t, 2));
      const alpha = 1 - t;
      ring.clear();
      ring.circle(0, 0, r).stroke({ color: bright, width: 1.25, alpha });
      dot.clear();
      // A flash that is gone before the ring is: what the shot hit with.
      const flash = Math.max(0, 1 - t * 2.2);
      dot.circle(0, 0, 1 + radius * 0.4 * flash).fill({ color: bright, alpha: 0.35 + 0.65 * flash });
      return true;
    },
  };
}
