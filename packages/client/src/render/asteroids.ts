import { Container, Graphics } from "pixi.js";
import { DERELICT_COLOR, asteroidRadius } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";
import { INK, VAGUE } from "./palette.js";
import { drawVein } from "./minerals.js";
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
  const rng = mulberry32(seed);
  const container = new Container();
  const rock = new Graphics();
  const seams: Seam[] = [{ x: 0, y: 0, r: radius * 0.4 }];
  drawSalvage(rock, rng, radius);
  container.addChild(rock);

  const hpBar = createHealthBar(Math.min(radius * 1.5, 160));
  hpBar.container.position.set(0, -radius - 8);
  container.addChild(hpBar.container);

  return {
    container,
    setHp(frac) {
      hpBar.set(frac);
      const scale = asteroidRadius(1, frac, 1);
      rock.scale.set(scale);
      hpBar.container.y = -radius * scale - 8;
    },
    glint(fx) {
      const at = seams[Math.floor(Math.random() * seams.length)];
      if (!at) return;
      const x = container.x + at.x * rock.scale.x;
      const y = container.y + at.y * rock.scale.y;
      fx.emit({ x, y, life: 0.5, size: at.r * 1.6, endSize: at.r * 0.5, color: INK.mineral, alpha: 0.7 });
      fx.emit({ x, y, vx: 0.01, life: 0.35, size: 1.4, color: INK.mineralBright, stretch: 9 });
    },
  };
}

/** A torn piece of hull plate with the minerals still in it. */
function drawSalvage(g: Graphics, rng: () => number, radius: number) {
  const corners = 6;
  const turn = rng() * Math.PI * 2;
  const outline: number[] = [];
  for (let i = 0; i < corners; i++) {
    const a = turn + ((i + (rng() - 0.5) * 0.5) / corners) * Math.PI * 2;
    const r = radius * (0.85 + rng() * 0.25);
    outline.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.poly(outline).fill({ color: VAGUE.visual }).stroke({ color: SCRAP_EDGE, width: 1.75 });
  drawVein(g, 0, 0, radius * 0.66, rng, 6);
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
