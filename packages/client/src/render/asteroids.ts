import { Container, Graphics, type Sprite } from "pixi.js";
import { DERELICT_COLOR, SALVAGE_RADIUS, asteroidRadius } from "@openspace/shared";
import { bakedSprite } from "./bake.js";
import { parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";
import { facing, rim } from "./light.js";
import { INK, VAGUE } from "./palette.js";
import { drawGem } from "./minerals.js";
import { mulberry32 } from "./random.js";

export interface AsteroidView {
  container: Container;
  /** Update the HP bar (only drawn when hp < max) and the rock's size: it
   *  shrinks as it is mined. Pass [0,1]. */
  setHp: (frac: number) => void;
  /** Let one of its crystals catch the light. */
  glint: (fx: Fx) => void;
}

/** Torn edge of a piece of the derelict. */
const SCRAP_EDGE = parseHexColor(DERELICT_COLOR);
/** How many different chunks there are to look at. */
const SALVAGE_LOOKS = 8;
/** Where the crystals are. */
interface Seam {
  x: number;
  y: number;
  r: number;
}

/**
 * Build the view of a chunk of salvage, drawn once from `seed` (a hash of its
 * id, so the same one always looks the same). `radius` is its full size;
 * `setHp` scales it down as it is emptied, in step with the server's collider.
 */
export function createAsteroidView(radius: number, seed: number): AsteroidView {
  const container = new Container();
  const look = seed % SALVAGE_LOOKS;
  // One drawing for each look, shared: a derelict that breaks up sheds about
  // a hundred of these in one frame, and drawing each from nothing held the
  // frame for a quarter of a second.
  const rock = salvageSprite(radius, look);
  const seams: Seam[] = [{ x: 0, y: 0, r: radius * 0.4 }];
  container.addChild(rock);

  // Made when it is first short of full: most are never touched.
  let hpBar: MeterBar | null = null;
  let scale = 1;

  return {
    container,
    setHp(frac) {
      scale = asteroidRadius(1, frac, 1);
      rock.scale.set(scale);
      if (!hpBar && frac < 1) {
        hpBar = createHealthBar(Math.min(radius * 1.5, 160));
        container.addChild(hpBar.container);
      }
      if (!hpBar) return;
      hpBar.set(frac);
      hpBar.container.y = -radius * scale - 8;
    },
    glint(fx) {
      const at = seams[Math.floor(Math.random() * seams.length)];
      if (!at) return;
      const x = container.x + at.x * scale;
      const y = container.y + at.y * scale;
      fx.emit({ x, y, life: 0.5, size: at.r * 1.6, endSize: at.r * 0.5, color: INK.mineral, alpha: 0.7 });
      fx.emit({ x, y, vx: 0.01, life: 0.35, size: 1.4, color: INK.mineralBright, stretch: 9 });
    },
  };
}

function salvageSprite(radius: number, look: number): Sprite {
  return bakedSprite(`salvage|${radius}|${look}`, () => {
    const g = new Graphics();
    drawSalvage(g, mulberry32(look + 1), radius);
    return g;
  });
}

/** Draw every look of a chunk now, while nothing is going on, so the first
 *  derelict to break up doesn't have to. */
export function warmSalvage() {
  for (let look = 0; look < SALVAGE_LOOKS; look++) salvageSprite(SALVAGE_RADIUS, look).destroy();
}

/** Stone in the tones of the rocks, from shadow (0) to light (1). */
function stone(t: number): number {
  const c = (from: number, to: number) => Math.round(255 * (from + (to - from) * Math.min(1, Math.max(0, t))));
  return (c(0.085, 0.5) << 16) | (c(0.085, 0.5) << 8) | c(0.105, 0.535);
}

/**
 * A piece broken off the derelict with the minerals still in it, cut like the
 * rocks are: a slab with its edges beveled to the light, and a bed sunk into
 * it that the gold lies in.
 */
function drawSalvage(g: Graphics, rng: () => number, radius: number) {
  const corners = 6;
  const turn = rng() * Math.PI * 2;
  const outline: [number, number][] = [];
  for (let i = 0; i < corners; i++) {
    const a = turn + ((i + (rng() - 0.5) * 0.5) / corners) * Math.PI * 2;
    const r = radius * (0.85 + rng() * 0.25);
    outline.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const ring = (scale: number) => outline.map(([x, y]) => [x * scale, y * scale] as const);
  // Bands between two rings, each lit by the way it faces.
  const bands = (outer: readonly (readonly [number, number])[], inner: readonly (readonly [number, number])[], tone: (light: number) => number) => {
    for (let i = 0; i < corners; i++) {
      const j = (i + 1) % corners;
      g.poly([...outer[i]!, ...outer[j]!, ...inner[j]!, ...inner[i]!]).fill({ color: tone(facing(outer[i]!, outer[j]!)) });
    }
  };
  const bevel = Math.max(0.78, 1 - 5 / radius);
  const bed = 0.6;
  const wall = Math.min(bed + 0.1, bed + 3.5 / radius);
  g.poly(ring(1).flat()).fill({ color: stone(0.3) });
  bands(ring(1), ring(bevel), (l) => stone(0.3 + 0.28 * l));
  g.poly(ring(bevel).flat()).fill({ color: stone(0.34) });
  // The bed: its walls are in shadow under the light and lit across from it.
  g.poly(ring(wall).flat()).fill({ color: 0x1a1410 });
  bands(ring(wall), ring(bed), (l) => stone(0.16 - 0.14 * l));
  g.poly(ring(bed).flat()).fill({ color: 0x1c140c });
  // A heap of gold in it, the big pieces in the middle and on top.
  const pieces = radius > 30 ? 6 : 4;
  for (let i = pieces - 1; i >= 0; i--) {
    const a = i * 2.4 + rng() * 6;
    const d = radius * bed * 0.42 * Math.sqrt(i / pieces) * (0.8 + 0.4 * rng());
    drawGem(g, Math.cos(a) * d, Math.sin(a) * d, radius * bed * (0.5 - 0.05 * i), rng);
  }
  // Its edge catches the light, as a rock's does.
  rim(g, outline, SCRAP_EDGE, 1.5);
}

interface MeterBar {
  container: Container;
  set: (frac: number) => void;
}

function createHealthBar(width: number): MeterBar {
  const container = new Container();
  const bg = new Graphics();
  const fg = new Graphics();
  container.addChild(bg);
  container.addChild(fg);
  let lastFrac = -1;
  return {
    container,
    set(frac) {
      const clamped = frac < 0 ? 0 : frac > 1 ? 1 : frac;
      if (clamped === lastFrac) return;
      lastFrac = clamped;
      bg.clear();
      fg.clear();
      // Hide the bar entirely on a pristine asteroid — keeps the field clean.
      if (clamped >= 1) return;
      bg.rect(-width / 2, 0, width, 3).fill({ color: VAGUE.bg, alpha: 0.7 });
      bg.stroke({ color: VAGUE.visual, width: 0.75, alpha: 0.8 });
      if (clamped <= 0) return;
      const color = clamped > 0.5 ? VAGUE.dim : clamped > 0.25 ? INK.warn : INK.danger;
      fg.rect(-width / 2, 0, width * clamped, 3).fill({ color, alpha: 0.95 });
    },
  };
}

/** Hash a string id into a 32-bit seed for the silhouette PRNG. */
export function asteroidSeed(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
