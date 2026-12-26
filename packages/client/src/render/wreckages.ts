import { Container, Graphics, Text } from "pixi.js";
import { lighten, parseHexColor } from "./colors.js";
import { CANVAS_FONT, INK, VAGUE } from "./palette.js";

export interface WreckageView {
  container: Container;
  setCredits: (n: number) => void;
  /** Drives the breathing glow. `locked` runs from 1 to 0 while fresh
   *  salvage can't be claimed yet: it stays dim inside a closing ring. */
  tick: (dt: number, locked: number) => void;
}

const MINERAL_GOLD = INK.mineral;
const MINERAL_BRIGHT = INK.mineralBright;
/** A new wreck swells out of the explosion instead of covering it. */
const GROW_SECONDS = 0.7;

/**
 * Wreckage square — dead pilot's loot drop. Always rendered in mineral
 * gold (matches the credits palette) regardless of the dead player's color
 * so it visually screams "minerals here". The pilot's name above identifies
 * whose wreck it is; a core in it and the orphan units orbiting carry their original color.
 */
export function createWreckageView(
  color: string,
  ownerName: string,
  halfSize: number,
  /** It holds a captured core, drawn in the dead pilot's color. */
  core = false,
): WreckageView {
  const container = new Container();

  const aura = new Graphics();
  container.addChild(aura);
  const square = new Graphics();
  container.addChild(square);

  const half = halfSize;
  square
    .roundRect(-half, -half, half * 2, half * 2, 4)
    .fill({ color: MINERAL_GOLD, alpha: 0.85 })
    .stroke({ color: MINERAL_BRIGHT, width: 1.5, alpha: 0.95 });
  // Inner highlight rectangle — gives the gold block some surface depth.
  square
    .roundRect(-half * 0.6, -half * 0.6, half * 1.2, half * 1.2, 2)
    .stroke({ color: MINERAL_BRIGHT, width: 0.75, alpha: 0.6 });

  if (core) {
    const tint = parseHexColor(color);
    const h = half * 0.8;
    const c = h * 0.6;
    square
      .poly([-c, -h, c, -h, h, -c, h, c, c, h, -c, h, -h, c, -h, -c])
      .fill({ color: VAGUE.surface })
      .stroke({ color: lighten(tint, 0.35), width: 1.75 })
      .circle(0, 0, h * 0.62)
      .fill({ color: VAGUE.bg })
      .stroke({ color: tint, width: 1, alpha: 0.7 })
      .circle(0, 0, h * 0.38)
      .fill({ color: tint })
      .circle(0, 0, h * 0.18)
      .fill({ color: lighten(tint, 0.7) });
  }

  const nameLabel = new Text({
    text: ownerName,
    style: {
      fontFamily: CANVAS_FONT,
      fontSize: 10,
      fill: VAGUE.fg,
      letterSpacing: 1,
    },
  });
  nameLabel.anchor.set(0.5, 1);
  nameLabel.position.set(0, -half - 4);
  container.addChild(nameLabel);

  const creditsLabel = new Text({
    text: "0",
    style: {
      fontFamily: CANVAS_FONT,
      fontSize: 12,
      fontWeight: "700",
      fill: INK.mineral,
    },
  });
  creditsLabel.anchor.set(0.5, 0);
  creditsLabel.position.set(0, half + 4);
  container.addChild(creditsLabel);

  let elapsed = 0;
  const drawAura = (locked: number) => {
    aura.clear();
    square.alpha = locked > 0 ? 0.4 : 1;
    if (locked > 0) {
      const ring = halfSize * 1.6;
      aura
        .moveTo(0, -ring)
        .arc(0, 0, ring, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * locked)
        .stroke({ color: MINERAL_BRIGHT, width: 1.5, alpha: 0.7 });
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3);
    const r = halfSize * 1.6;
    aura
      .circle(0, 0, r)
      .fill({ color: MINERAL_GOLD, alpha: 0.05 + 0.08 * pulse });
    aura
      .circle(0, 0, r * 0.7)
      .stroke({ color: MINERAL_BRIGHT, width: 1, alpha: 0.25 + 0.25 * pulse });
  };
  drawAura(0);

  return {
    container,
    setCredits(n) {
      const str = core ? (n > 0 ? `Core + ${n}` : "Core") : String(n);
      if (creditsLabel.text !== str) creditsLabel.text = str;
    },
    tick(dt, locked) {
      elapsed += dt;
      const t = Math.min(1, elapsed / GROW_SECONDS);
      container.scale.set(1 - (1 - t) ** 3);
      drawAura(locked);
    },
  };
}
