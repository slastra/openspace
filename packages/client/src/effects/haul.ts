import { Container } from "pixi.js";
import type { Fx } from "../render/fx.js";
import { type Loot, pickOre } from "../render/loot.js";
import { oreInk } from "../render/palette.js";
import type { Effect } from "./manager.js";

const FLIGHT = 0.5;
const STAGGER = 0.28;
const GOLD: Loot = [1];

/**
 * Crystals on their way into a ship: they burst out of (x, y), hang for a
 * moment, then rush to wherever `to` is by then, one after another. Each is
 * of one of the ores in `loot`, as many of each as there is of it.
 */
export function createHaul(fx: Fx, x: number, y: number, count: number, spread: number, to: () => { x: number; y: number }, loot: Loot = GOLD): Effect {
  const chips = Array.from({ length: count }, (_, i) => {
    const a = Math.random() * Math.PI * 2;
    const out = spread * (0.4 + 0.6 * Math.random());
    return {
      x: x + Math.cos(a) * out,
      y: y + Math.sin(a) * out,
      wait: (i / count) * STAGGER,
      size: 3 + 2.5 * Math.random(),
      turn: Math.random() * 6,
      spin: (Math.random() - 0.5) * 18,
      color: oreInk(pickOre(loot, Math.random())).main,
    };
  });
  let elapsed = 0;
  return {
    container: new Container(),
    update(dt) {
      elapsed += dt;
      if (elapsed >= FLIGHT + STAGGER) return false;
      const end = to();
      for (const c of chips) {
        const t = Math.min(1, elapsed / (FLIGHT + c.wait));
        if (t >= 1) continue;
        // Out quickly, then in, faster and faster.
        const out = 1 - (1 - Math.min(1, t * 2.5)) ** 2;
        const pull = Math.max(0, (t - 0.25) / 0.75) ** 2.4;
        const cx = x + (c.x - x) * out;
        const cy = y + (c.y - y) * out;
        const px = cx + (end.x - cx) * pull;
        const py = cy + (end.y - cy) * pull;
        fx.light(px, py, c.size * 2, c.color, 0.5);
        fx.chip(px, py, c.size * (1 - 0.4 * pull), c.turn + c.spin * elapsed, c.color, 1);
      }
      return true;
    },
  };
}
