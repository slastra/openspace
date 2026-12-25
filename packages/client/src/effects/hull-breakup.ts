import { Container } from "pixi.js";
import { createModuleView } from "../render/modules.js";
import { createExplosion } from "./explosion.js";
import type { Effect } from "./manager.js";
import { WHOLE } from "../render/destroy.js";

const DRIFT_SECONDS = 1.6;
const DRIFT_SPEED = 55;

/** A piece cut off its ship: it tumbles away from the hull and fades. */
export function createDriftingModule(
  at: { x: number; y: number; rotation: number },
  kind: string,
  color: string,
  from: { x: number; y: number },
): Effect {
  const { container } = createModuleView(kind, color, { bars: false });
  container.position.set(at.x, at.y);
  container.rotation = at.rotation;
  const dist = Math.hypot(at.x - from.x, at.y - from.y) || 1;
  const speed = DRIFT_SPEED * (0.7 + Math.random() * 0.6);
  const vx = ((at.x - from.x) / dist) * speed + (Math.random() - 0.5) * 30;
  const vy = ((at.y - from.y) / dist) * speed + (Math.random() - 0.5) * 30;
  const spin = (Math.random() - 0.5) * 2.4;
  let elapsed = 0;
  return {
    container,
    update(dt) {
      elapsed += dt;
      const t = elapsed / DRIFT_SECONDS;
      if (t >= 1) return false;
      container.x += vx * dt;
      container.y += vy * dt;
      container.rotation += spin * dt;
      container.alpha = 0.8 * (1 - t * t);
      container.scale.set(1 - 0.15 * t);
      return true;
    },
  };
}

/** A module of a dying ship: it holds on for `delay` seconds, then blows. */
export function createDelayedBlast(
  at: { x: number; y: number; rotation: number },
  kind: string,
  color: string,
  delay: number,
  radius: number,
  onBlast: () => void,
): Effect {
  const container = new Container();
  const { container: piece } = createModuleView(kind, color, { bars: false });
  piece.position.set(at.x, at.y);
  piece.rotation = at.rotation;
  container.addChild(piece);
  let left = delay;
  let blast: Effect | null = null;
  return {
    container,
    update(dt) {
      if (blast) return blast.update(dt);
      left -= dt;
      if (left > 0) return true;
      piece.destroy(WHOLE);
      blast = createExplosion(at.x, at.y, radius, color);
      container.addChild(blast.container);
      onBlast();
      return true;
    },
  };
}
