import { Container, Graphics, Text } from "pixi.js";
import { lighten, parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";
import { rim } from "./light.js";
import { metal } from "./module-art.js";
import { CANVAS_FONT, INK, VAGUE, oreInk } from "./palette.js";
import { drawGem } from "./minerals.js";
import { mulberry32 } from "./random.js";

export interface WreckageView {
  container: Container;
  setCredits: (n: number) => void;
  /** How much of each of the fine ores is in it, in `FINE_ORES` order. */
  setOres: (ores: readonly number[]) => void;
  /** Drives the breathing glow. `locked` runs from 1 to 0 while fresh
   *  salvage can't be claimed yet: it stays dim inside a closing ring. */
  tick: (dt: number, locked: number, fx: Fx) => void;
}

const MINERAL_GOLD = INK.mineral;
const MINERAL_BRIGHT = INK.mineralBright;
/** From one ore's count under a wreck to the next. */
const ORE_LABEL_GAP = 26;
/** A new wreck swells out of the explosion instead of covering it. */
const GROW_SECONDS = 0.7;

/** Gold spilled among torn plates of the ship it came from. */
function drawLoot(g: Graphics, half: number, seed: number, tint: number) {
  const rng = mulberry32(seed);
  const m = metal(tint);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng();
    const x = Math.cos(a) * half * 0.75;
    const y = Math.sin(a) * half * 0.75;
    const s = half * (0.4 + 0.25 * rng());
    const t = rng() * Math.PI;
    const corner = (k: number, r: number) => [x + Math.cos(t + k) * s * r, y + Math.sin(t + k) * s * r] as const;
    const plate = [corner(0, 1), corner(1.3, 0.7), corner(2.9, 1), corner(4.4, 0.65)];
    g.poly(plate.flat()).fill({ color: i % 2 ? m.plate : m.deep });
    // A seam across it, where it was one panel of many.
    g.moveTo(...corner(0.65, 0.5)).lineTo(...corner(3.7, 0.5)).stroke({ color: m.pit, width: 1 });
    rim(g, plate, m.edge, 1);
  }
  // A loose heap of gold, the big pieces near the middle and on top.
  for (let i = 9; i >= 0; i--) {
    const a = i * 2.4 + rng();
    const d = half * 0.27 * Math.sqrt(i) * (0.85 + 0.3 * rng());
    drawGem(g, Math.cos(a) * d, Math.sin(a) * d, half * (0.58 - 0.035 * i), rng);
  }
}

/** A broken core: its plate cracked, a piece of it gone, still burning. */
function drawCore(g: Graphics, h: number, tint: number) {
  const m = metal(tint);
  const c = h * 0.6;
  g.poly([-c, -h, c * 0.3, -h, c * 0.1, -h * 0.55, h * 0.75, -h * 0.35, h, -c * 0.4, h, c, c, h, -c, h, -h, c, -h, -c])
    .fill({ color: m.raised })
    .stroke({ color: m.edge, width: 1.75, join: "round" });
  g.poly([c * 0.7, -h * 1.05, h * 1.05, -c * 0.9, h * 0.75, -h * 0.62]).fill({ color: m.raised }).stroke({ color: m.edge, width: 1.25 });
  g.circle(0, 0, h * 0.56).fill({ color: VAGUE.bg }).stroke({ color: m.edge, width: 1.25, alpha: 0.7 });
  g.circle(0, 0, h * 0.38).fill({ color: tint }).circle(0, 0, h * 0.18).fill({ color: m.shine });
  g.moveTo(-h * 0.9, h * 0.2).lineTo(-h * 0.55, h * 0.35).lineTo(-h * 0.35, h * 0.8).stroke({ color: VAGUE.bg, width: 1.25 });
}

/**
 * A dead pilot's loot. Minerals keep their own color whoever dropped them. The pilot's name above identifies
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
  const tint = parseHexColor(color);
  if (core) drawCore(square, half * 1.05, tint);
  else drawLoot(square, half, Math.floor(half * 97 + ownerName.length * 13 + tint), tint);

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

  const oreLabels: (Text | undefined)[] = [];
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
  };
  drawAura(0);

  return {
    container,
    setCredits(n) {
      const str = core ? (n > 0 ? `Core + ${n}` : "Core") : String(n);
      if (creditsLabel.text !== str) creditsLabel.text = str;
    },
    setOres(ores) {
      // Each in its color, side by side under the gold.
      const held = ores.map((n, i) => ({ n, i })).filter(({ n }) => n > 0);
      held.forEach(({ n, i }, at) => {
        let label = oreLabels[i];
        if (!label) {
          label = oreLabels[i] = new Text({ text: "", style: { fontFamily: CANVAS_FONT, fontSize: 10, fontWeight: "700", fill: oreInk(i + 1).main } });
          label.anchor.set(0.5, 0);
          container.addChild(label);
        }
        label.text = String(n);
        label.visible = true;
        label.position.set((at - (held.length - 1) / 2) * ORE_LABEL_GAP, half + 19);
      });
      oreLabels.forEach((label, i) => {
        if (label && !(ores[i]! > 0)) label.visible = false;
      });
    },
    tick(dt, locked, fx) {
      elapsed += dt;
      const t = Math.min(1, elapsed / GROW_SECONDS);
      container.scale.set(1 - (1 - t) ** 3);
      drawAura(locked);
      square.rotation = Math.sin(elapsed * 0.7) * 0.12;
      if (locked > 0) return;
      const { x, y } = container;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3);
      const glow = core ? tint : MINERAL_GOLD;
      fx.light(x, y, half * (2.6 + 0.5 * pulse), glow, 0.35 + 0.25 * pulse);
      if (core) {
        // Rays turning around it: worth crossing the map for.
        for (let i = 0; i < 3; i++) {
          fx.streak(x, y, elapsed * 0.5 + (i * Math.PI) / 3, half * (7 + pulse), 7, lighten(tint, 0.3), 0.35 + 0.2 * pulse);
        }
      }
      if (Math.random() < dt * 4) {
        const a = Math.random() * Math.PI * 2;
        fx.emit({ x: x + Math.cos(a) * half, y: y + Math.sin(a) * half, vy: -16, life: 0.9, size: 2, endSize: 0.6, color: lighten(glow, 0.4) });
      }
    },
  };
}
