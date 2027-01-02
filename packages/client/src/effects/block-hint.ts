import { Container, Graphics } from "pixi.js";
import type { Effect } from "./manager.js";

const FADE_IN_SECONDS = 0.1;
const FADE_OUT_SECONDS = 0.16;

/** Returned by `createBlockHint` so the caller can take it down. */
export interface BlockHint extends Effect {
  requestFadeOut(): void;
}

/**
 * The corners of a square around a block of a rock, in its ore's color: what
 * a click would order the miners at, shown while the cursor is near it. It
 * stays put and doesn't pulse, so it isn't taken for the order itself.
 */
export function createBlockHint(x: number, y: number, size: number, color: number): BlockHint {
  const container = new Container();
  container.x = x;
  container.y = y;
  container.alpha = 0;
  const g = new Graphics();
  const c = size / 2 + 3;
  const arm = size * 0.28;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    g.moveTo(sx * c, sy * (c - arm)).lineTo(sx * c, sy * c).lineTo(sx * (c - arm), sy * c);
  }
  g.stroke({ width: 2, color, alpha: 1 });
  container.addChild(g);

  let elapsed = 0;
  let fadeOutAt: number | null = null;
  return {
    container,
    requestFadeOut() {
      if (fadeOutAt === null) fadeOutAt = elapsed;
    },
    update(dt: number) {
      elapsed += dt;
      if (fadeOutAt !== null) {
        const t = (elapsed - fadeOutAt) / FADE_OUT_SECONDS;
        if (t >= 1) return false;
        container.alpha = 1 - t;
      } else container.alpha = Math.min(1, elapsed / FADE_IN_SECONDS);
      return true;
    },
  };
}
