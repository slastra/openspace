import { Container, Text, TextStyle } from "pixi.js";
import type { Effect } from "./manager.js";

const DURATION = 1.6;
const RISE = 60;

const STYLE = new TextStyle({
  fontFamily: "system-ui, sans-serif",
  fontSize: 26,
  fontWeight: "800",
  fill: 0xfacc15,
  stroke: { color: 0x1a1206, width: 4 },
  align: "center",
});

/** "+N" credits floating up from a world point (a structure bounty). */
export function createCreditPopup(x: number, y: number, amount: number): Effect {
  const container = new Container();
  const text = new Text({ text: `+${amount}`, style: STYLE });
  text.anchor.set(0.5);
  container.addChild(text);
  container.position.set(x, y);
  let elapsed = 0;
  return {
    container,
    update(dt) {
      elapsed += dt;
      if (elapsed >= DURATION) return false;
      const t = elapsed / DURATION;
      const eased = 1 - (1 - t) * (1 - t);
      container.y = y - RISE * eased;
      container.scale.set(t < 0.12 ? 0.6 + (0.5 * t) / 0.12 : 1.1 - 0.1 * Math.min(1, (t - 0.12) / 0.2));
      container.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      return true;
    },
  };
}
