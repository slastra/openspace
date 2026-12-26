import { Container, Graphics } from "pixi.js";
import { DERELICT_COLOR, asteroidRadius } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import { INK, VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";

export interface AsteroidView {
  container: Container;
  /** Update the HP bar (only drawn when hp < max) and the rock's size: it
   *  shrinks as it is mined. Pass [0,1]. */
  setHp: (frac: number) => void;
}

/** The three flat tones a rock is painted in. */
interface RockPalette {
  /** Sunlit surface. */
  lit: number;
  /** The night-side crescent, and crater floors. */
  shade: number;
  /** The shadowed wall inside a crater. */
  pit: number;
}

/** Weighted rock families: three grays that differ only in temperature, so
 *  the field stays monochrome. */
const PALETTES: { weight: number; palette: RockPalette }[] = [
  // Neutral gray, the common rock.
  { weight: 5, palette: { lit: 0x9c9ca2, shade: 0x6c6c73, pit: 0x55555c } },
  // Cool, toward the palette's lavender gray.
  { weight: 2.5, palette: { lit: 0x9696ad, shade: 0x66667d, pit: 0x505064 } },
  // Slightly green-gray, like weathered stone.
  { weight: 2.5, palette: { lit: 0x99a2a3, shade: 0x687173, pit: 0x52595b } },
];
/** Torn edge of a piece of the derelict. */
const SCRAP_EDGE = parseHexColor(DERELICT_COLOR);
const PALETTE_WEIGHT = PALETTES.reduce((s, p) => s + p.weight, 0);

/** Angle toward the light (top-left). */
const LIGHT = Math.atan2(-0.8, -0.6);
/** How far the lit disc sits toward the light, as a fraction of the radius.
 *  The part of the rock it leaves uncovered is the night-side crescent. */
const TERMINATOR_SHIFT = 0.2;
/** Same idea inside a crater: how far its floor sits away from the light,
 *  leaving a crescent of shadowed wall on the near side. */
const CRATER_SHIFT = 0.14;
/** Width of a crater's sunlit rim, as a fraction of its radius. It only
 *  shows where the crater reaches into the night side. */
const CRATER_RIM = 0.16;

interface Crater {
  x: number;
  y: number;
  r: number;
}

/**
 * Build the view of a chunk of `salvage` or of an asteroid: a flat, vector-style rock, generated once from
 * `seed` (a hash of the asteroid id, so the same rock always looks the same).
 *
 *  - a round body the size of the collider, in one flat tone;
 *  - a crescent of shade on the side away from the light;
 *  - flat craters, each with a sliver of shadowed wall toward the light and a
 *    sunlit rim where it crosses into the shade.
 *
 * `radius` is the rock's full size. `setHp` scales the whole rock down as it
 * is mined, in step with the server's collider.
 */
export function createAsteroidView(radius: number, seed: number, salvage = false): AsteroidView {
  const rng = mulberry32(seed);
  const container = new Container();
  const rock = new Graphics();
  if (salvage) drawSalvage(rock, rng, radius);
  else drawRock(rock, rng, radius);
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
  };
}

function drawRock(rock: Graphics, rng: () => number, radius: number) {
  const palette = pickPalette(rng());
  rock.circle(0, 0, radius).fill(palette.shade);
  rock.poly(lens(0, 0, radius, LIGHT, radius * TERMINATOR_SHIFT)).fill(palette.lit);
  const count = Math.max(3, Math.min(13, Math.round(1 + Math.sqrt(radius) * 0.72)));
  const placed: Crater[] = [];
  placeCraters(placed, rng, radius, count);
  drawCraters(rock, placed, palette);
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
  const s = radius * 0.5;
  g.poly([0, -s, s * 0.85, -s * 0.2, s * 0.55, s * 0.9, -s * 0.55, s * 0.9, -s * 0.85, -s * 0.2])
    .fill({ color: INK.mineral })
    .stroke({ color: INK.mineralBright, width: 1.25 });
}

function pickPalette(roll: number): RockPalette {
  let r = roll * PALETTE_WEIGHT;
  for (const p of PALETTES) {
    r -= p.weight;
    if (r <= 0) return p.palette;
  }
  return PALETTES[0]!.palette;
}

/**
 * Outline of the area shared by two equal circles: one at (cx, cy) and one
 * shifted `shift` along `dir`. Used for the lit face of the rock (the body
 * circle ∩ a circle nudged toward the light) and for crater floors.
 */
function lens(cx: number, cy: number, r: number, dir: number, shift: number): number[] {
  // Half-angle, seen from the first center, of the arc inside the other circle.
  const phi = Math.acos(Math.min(1, shift / (2 * r)));
  const ox = cx + Math.cos(dir) * shift;
  const oy = cy + Math.sin(dir) * shift;
  const n = Math.max(10, Math.min(96, Math.round(r * 0.6)));
  const pts: number[] = [];
  // Arc of the first circle on the side the other one covers.
  for (let i = 0; i <= n; i++) {
    const t = dir - phi + (2 * phi * i) / n;
    pts.push(cx + Math.cos(t) * r, cy + Math.sin(t) * r);
  }
  // Back along the far side of the shifted circle, which lies inside the first.
  for (let i = 1; i < n; i++) {
    const t = dir + (Math.PI - phi) + (2 * phi * i) / n;
    pts.push(ox + Math.cos(t) * r, oy + Math.sin(t) * r);
  }
  return pts;
}

/**
 * Add up to `count` craters to `placed`, clear of the rim and of each other.
 * Centers stay on the lit face, so a crater at most straddles the edge of
 * the shade. The first two are large; the rest are small.
 */
function placeCraters(placed: Crater[], rng: () => number, radius: number, count: number) {
  const litX = Math.cos(LIGHT) * radius * TERMINATOR_SHIFT;
  const litY = Math.sin(LIGHT) * radius * TERMINATOR_SHIFT;
  for (let i = 0, tries = 0; i < count && tries < count * 14; tries++) {
    const size =
      i === 0 ? 0.19 + rng() * 0.06 : i === 1 ? 0.12 + rng() * 0.05 : 0.045 + rng() * 0.065;
    const r = Math.max(1.3, radius * size);
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * (radius - r * (1 + CRATER_RIM) - 1.5);
    if (d <= 0) continue;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    if (Math.hypot(x - litX, y - litY) > radius) continue;
    if (placed.some((c) => Math.hypot(c.x - x, c.y - y) < (c.r + r) * 1.3 + 1)) continue;
    placed.push({ x, y, r });
    i++;
  }
}

function drawCraters(g: Graphics, craters: Crater[], p: RockPalette) {
  // Rims first, so one crater's rim never paints over a neighbor.
  for (const c of craters) g.circle(c.x, c.y, c.r * (1 + CRATER_RIM)).fill(p.lit);
  for (const c of craters) {
    if (c.r < 2.5) {
      // Too small for a wall shadow to read: just the floor.
      g.circle(c.x, c.y, c.r).fill(p.shade);
      continue;
    }
    g.circle(c.x, c.y, c.r).fill(p.pit);
    g.poly(lens(c.x, c.y, c.r, LIGHT + Math.PI, c.r * CRATER_SHIFT)).fill(p.shade);
  }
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
