import { Container, Text, TextStyle } from "pixi.js";
import type { Effect } from "./manager.js";
import { CANVAS_FONT, INK, VAGUE } from "../render/palette.js";

const DURATION = 1.6;
const RISE = 60;

const STYLE = new TextStyle({
  fontFamily: CANVAS_FONT,
  fontSize: 22,
  fontWeight: "600",
  fill: INK.mineral,
  stroke: { color: VAGUE.bg, width: 4 },
  align: "center",
});

/** "+N" credits floating up from a world point: a module bounty, or at a
 *  smaller `size` a miner unloading. */
export function createCreditPopup(x: number, y: number, amount: number, size = 1): Effect {
  const container = new Container();
  const text = new Text({ text: `+${amount}`, style: STYLE });
  text.anchor.set(0.5);
  container.addChild(text);
  // Miners often land together: keep their sums apart.
  const side = (Math.random() - 0.5) * 56 * size;
  container.position.set(x + side, y);
  let elapsed = 0;
  return {
    container,
    update(dt) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      const t = elapsed / DURATION;
      const eased = 1 - (1 - t) * (1 - t);
      container.y = y - RISE * size * eased;
      container.scale.set(size * (t < 0.12 ? 0.6 + (0.5 * t) / 0.12 : 1.1 - 0.1 * Math.min(1, (t - 0.12) / 0.2)));
      container.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      return true;
    },
  };
}
