import { Container, Text, TextStyle } from "pixi.js";
import type { Effect } from "./manager.js";
import { CANVAS_FONT, VAGUE, oreInk } from "../render/palette.js";

const DURATION = 1.6;
const RISE = 60;

/** From one line to the next when several go up together. */
const LINE = 24;
const styles = new Map<number, TextStyle>();
/** The same for every sum of one ore. */
function styleOf(ore: number): TextStyle {
  let style = styles.get(ore);
  if (!style) {
    style = new TextStyle({
      fontFamily: CANVAS_FONT,
      fontSize: 22,
      fontWeight: "600",
      fill: oreInk(ore).main,
      stroke: { color: VAGUE.bg, width: 4 },
      align: "center",
    });
    styles.set(ore, style);
  }
  return style;
}

/**
 * "+N" floating up from a world point, in the color of what was gained: a
 * module bounty, or at a smaller `size` a miner unloading. `line` is its
 * place among several that go up together, the first at the top.
 */
export function createCreditPopup(x: number, y: number, amount: number, size = 1, ore = 0, line?: number): Effect {
  const container = new Container();
  const text = new Text({ text: `+${amount}`, style: styleOf(ore) });
  text.anchor.set(0.5);
  container.addChild(text);
  // Miners often land together: keep their sums apart.
  const side = line === undefined ? (Math.random() - 0.5) * 56 * size : 0;
  y += (line ?? 0) * LINE * size;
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

/** What a pilot took from a wreck: a line for each thing that was in it. */
export function createLootPopups(x: number, y: number, loot: readonly number[]): Effect[] {
  const lines = loot.map((n, ore) => ({ n, ore })).filter(({ n }) => n > 0);
  return lines.map(({ n, ore }, i) => createCreditPopup(x, y, n, 1, ore, i - (lines.length - 1)));
}
