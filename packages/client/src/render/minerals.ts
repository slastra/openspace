import type { Graphics } from "pixi.js";
import { mix } from "./colors.js";
import { INK, VAGUE } from "./palette.js";

/** The faces of a crystal, from the light to the shade. */
const SHINE = 0xfff1de;
const LIT = INK.mineralBright;
const FACE = INK.mineral;
const SHADE = mix(INK.mineral, 0x7a4326, 0.55);
const EDGE = mix(0x7a4326, VAGUE.bg, 0.5);

/**
 * One crystal of raw mineral: a cut column with a point, `size` from its middle
 * to its tip, leaning `lean` radians from upright. Light comes from the top
 * left, as it does on rocks.
 */
export function drawCrystal(g: Graphics, x: number, y: number, size: number, lean = 0) {
  const cos = Math.cos(lean);
  const sin = Math.sin(lean);
  const at = (px: number, py: number) => [x + (px * cos - py * sin) * size, y + (px * sin + py * cos) * size] as const;
  const tip = at(0.04, -1);
  const foot = at(0, 0.86);
  const left = [at(-0.44, -0.42), at(-0.36, 0.62)] as const;
  const right = [at(0.46, -0.36), at(0.36, 0.62)] as const;
  const ridge = [at(-0.12, -0.3), at(-0.09, 0.78)] as const;
  const fold = [at(0.2, -0.28), at(0.16, 0.76)] as const;
  const width = Math.max(0.75, size * 0.09);
  g.poly([...tip, ...right[0], ...right[1], ...foot, ...left[1], ...left[0]])
    .fill({ color: FACE })
    .stroke({ color: EDGE, width, join: "round" });
  // Which side is lit depends on which way it leans.
  const turned = Math.sin(lean) > 0.6;
  g.poly([...tip, ...ridge[0], ...ridge[1], ...left[1], ...left[0]]).fill({ color: turned ? FACE : LIT });
  g.poly([...tip, ...right[0], ...right[1], ...fold[1], ...fold[0]]).fill({ color: turned ? LIT : SHADE });
  g.poly([...tip, ...ridge[0], ...fold[0]]).fill({ color: SHINE, alpha: 0.85 });
}

/** A few of them grown from one spot, the tallest in the middle. */
export function drawCluster(g: Graphics, x: number, y: number, size: number, rng: () => number, count = 5) {
  const sides = count - 1;
  // Outermost first, so they stand behind the ones nearer the middle.
  for (let i = 0; i < sides; i++) {
    const side = i % 2 ? 1 : -1;
    const out = 1 - Math.floor(i / 2) / Math.max(1, Math.ceil(sides / 2));
    const lean = side * (0.35 + 0.6 * out + 0.15 * rng());
    const s = size * (0.66 - 0.2 * out + 0.12 * rng());
    drawCrystal(g, x + Math.sin(lean) * size * 0.55, y + size * (0.34 - 0.3 * Math.cos(lean)), s, lean);
  }
  drawCrystal(g, x, y - size * 0.12, size * 0.86, (rng() - 0.5) * 0.2);
}
