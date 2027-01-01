import { Container, Graphics, Text } from "pixi.js";
import { lighten, parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";
import { rim } from "./light.js";
import { metal } from "./module-art.js";
import { CANVAS_FONT, INK, VAGUE, oreInk } from "./palette.js";
import { type Loot, lootGlow, lootPieces, pickOre } from "./loot.js";
import { drawGem } from "./minerals.js";
import { mulberry32 } from "./random.js";

export interface WreckageView {
  container: Container;
  /** What is in it: gold, then each fine ore in `FINE_ORES` order. */
  setLoot: (loot: Loot) => void;
  /** Drives the breathing glow. `locked` runs from 1 to 0 while fresh
   *  salvage can't be claimed yet: it stays dim inside a closing ring. */
  tick: (dt: number, locked: number, fx: Fx) => void;
}

/** From one count under a wreck to the next. */
const COUNT_GAP = 9;
/** And from one line of them to the next. */
const COUNT_LINE = 15;
/** A new wreck swells out of the explosion instead of covering it. */
const GROW_SECONDS = 0.7;
/** Nuggets in a heap, and how big each is against the wreck, largest first. */
const NUGGETS = Array.from({ length: 10 }, (_, i) => 0.58 - 0.035 * i);

/** Torn plates of the ship it came from. */
function drawPlates(g: Graphics, half: number, rng: () => number, tint: number) {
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
}

/**
 * What it held, spilled in a loose heap: a nugget of each ore for about its
 * share, the big pieces near the middle and on top. `at` moves the heap and
 * `scale` shrinks it, for the little that lies beside a core.
 */
function drawHeap(g: Graphics, half: number, rng: () => number, loot: Loot, at = { x: 0, y: 0 }, scale = 1) {
  const pieces = lootPieces(loot, NUGGETS);
  for (let i = pieces.length - 1; i >= 0; i--) {
    const a = i * 2.4 + rng();
    const d = half * scale * 0.27 * Math.sqrt(i) * (0.85 + 0.3 * rng());
    drawGem(g, at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, half * scale * NUGGETS[i]!, rng, pieces[i]);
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
 * A dead ship's loot: what it carried and half of what it was built of, each
 * ore in its own color, so a pilot can tell what a wreck is worth to them
 * before crossing to it. The name above says whose it was; a core in it and
 * the orphan units orbiting keep that pilot's color.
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
  const seed = Math.floor(half * 97 + ownerName.length * 13 + tint);
  let glow = core ? tint : INK.mineral;
  let loot: Loot = [];
  /** The heap as it was last drawn: which ore each nugget is. */
  let drawn = "none";
  const draw = () => {
    const pieces = lootPieces(loot, NUGGETS).join("");
    if (pieces === drawn) return;
    drawn = pieces;
    square.clear();
    const rng = mulberry32(seed);
    if (core) {
      drawCore(square, half * 1.05, tint);
      // What came with it lies at its foot.
      drawHeap(square, half, rng, loot, { x: half * 0.75, y: half * 0.8 }, 0.45);
    } else {
      drawPlates(square, half, rng, tint);
      drawHeap(square, half, rng, loot);
    }
  };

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

  // Under it: "Core" if it has one, then each count in its color.
  const count = (fill: number) => {
    const label = new Text({ text: "", style: { fontFamily: CANVAS_FONT, fontSize: 12, fontWeight: "700", fill } });
    label.anchor.set(0, 0);
    label.visible = false;
    container.addChild(label);
    return label;
  };
  const coreLabel = core ? count(lighten(tint, 0.3)) : null;
  if (coreLabel) coreLabel.text = "Core";
  const counts: (Text | undefined)[] = [];
  const layOut = () => {
    const seen = (labels: (Text | null | undefined)[]) => labels.filter((label): label is Text => !!label && label.visible);
    // Gold on one line and the ores on the next, or one line when that is short.
    const all = seen([coreLabel, ...counts]);
    const lines = all.length > 3 ? [seen([coreLabel, counts[0]]), seen(counts.slice(1))] : [all];
    lines
      .filter((line) => line.length > 0)
      .forEach((line, row) => {
        let x = -(line.reduce((w, label) => w + label.width, 0) + COUNT_GAP * (line.length - 1)) / 2;
        for (const label of line) {
          label.position.set(x, half + 4 + row * COUNT_LINE);
          x += label.width + COUNT_GAP;
        }
      });
  };

  let elapsed = 0;
  const drawAura = (locked: number) => {
    aura.clear();
    square.alpha = locked > 0 ? 0.4 : 1;
    if (locked > 0) {
      const ring = halfSize * 1.6;
      aura
        .moveTo(0, -ring)
        .arc(0, 0, ring, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * locked)
        .stroke({ color: lighten(glow, 0.4), width: 1.5, alpha: 0.7 });
      return;
    }
  };
  drawAura(0);
  draw();
  if (coreLabel) coreLabel.visible = true;
  layOut();

  return {
    container,
    setLoot(now) {
      loot = now;
      const empty = !now.some((n) => n > 0);
      // A core shines in its pilot's color, and an empty wreck in none.
      glow = core ? tint : empty ? VAGUE.fg : lootGlow(now);
      draw();
      now.forEach((n, ore) => {
        if (!(n > 0) && !counts[ore]) return;
        const label = (counts[ore] ??= count(oreInk(ore).main));
        label.visible = n > 0;
        if (n > 0 && label.text !== String(n)) label.text = String(n);
      });
      layOut();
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
      const empty = !core && !loot.some((n) => n > 0);
      fx.light(x, y, half * (2.6 + 0.5 * pulse), glow, empty ? 0.12 : 0.35 + 0.25 * pulse);
      if (core) {
        // Rays turning around it: worth crossing the map for.
        for (let i = 0; i < 3; i++) {
          fx.streak(x, y, elapsed * 0.5 + (i * Math.PI) / 3, half * (7 + pulse), 7, lighten(tint, 0.3), 0.35 + 0.2 * pulse);
        }
      }
      if (!empty && Math.random() < dt * 4) {
        // A glint off one of the ores in it.
        const a = Math.random() * Math.PI * 2;
        const spark = loot.some((n) => n > 0) ? oreInk(pickOre(loot, Math.random())).main : glow;
        fx.emit({ x: x + Math.cos(a) * half, y: y + Math.sin(a) * half, vy: -16, life: 0.9, size: 2, endSize: 0.6, color: lighten(spark, 0.4) });
      }
    },
  };
}
