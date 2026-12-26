import { Container, Graphics } from "pixi.js";
import { VAGUE } from "../render/palette.js";
import type { Fx } from "../render/fx.js";
import type { Effect } from "./manager.js";

const DURATION = 0.45;

/**
 * Two hulls meeting at (x, y): a flash, a ring and a fan of sparks thrown out along
 * the line between them, more and longer the harder they hit (`force`, 0..1).
 */
export function createCrashEffect(fx: Fx, x: number, y: number, force: number): Effect {
  fx.emit({ x, y, life: 0.3, size: 30 + 60 * force, endSize: 20, color: VAGUE.amber, alpha: 0.85 });
  fx.sparks(x, y, Math.round(8 + 20 * force), VAGUE.amber, 200 + 320 * force);
  fx.smoke(x, y, Math.round(2 + 4 * force), 22, 50);
  const container = new Container();
  container.position.set(x, y);
  const g = new Graphics();
  container.addChild(g);
  const sparks = Array.from({ length: Math.round(14 + 22 * force) }, () => ({
    angle: Math.random() * Math.PI * 2,
    speed: (90 + 260 * Math.random()) * (0.5 + force),
    life: 0.5 + 0.5 * Math.random(),
  }));
  let elapsed = 0;
  return {
    container,
    update(dt: number) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      const t = elapsed / DURATION;
      g.clear();
      const flash = 1 - t * 4;
      if (flash > 0) g.circle(0, 0, (10 + 22 * force) * (1.3 - flash * 0.3)).fill({ color: VAGUE.fg, alpha: 0.75 * flash });
      // A ring running out from it, so a hit reads even among sparks and hulls.
      const out = 1 - (1 - t) ** 3;
      g.circle(0, 0, (14 + 70 * force) * out + 6).stroke({ color: VAGUE.fg, width: 2.5 * (1 - t), alpha: 0.6 * (1 - t) });
      for (const s of sparks) {
        const age = t / s.life;
        if (age >= 1) continue;
        const r = s.speed * DURATION * s.life * (1 - (1 - age) ** 2);
        const tail = 5 + 18 * (1 - age) * (0.5 + force);
        const c = Math.cos(s.angle);
        const n = Math.sin(s.angle);
        g.moveTo(c * Math.max(0, r - tail), n * Math.max(0, r - tail))
          .lineTo(c * r, n * r)
          .stroke({ color: SPARK, width: 2.5, alpha: 1 - age });
      }
      return true;
    },
  };
}

const SPARK = "#f3be7c";
