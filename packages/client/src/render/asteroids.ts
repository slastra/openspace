import { Container, Graphics } from "pixi.js";
import { DERELICT_COLOR, asteroidRadius } from "@openspace/shared";
import { lighten, mix, parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";
import { INK, VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";

export interface AsteroidView {
  container: Container;
  /** Update the HP bar (only drawn when hp < max) and the rock's size: it
   *  shrinks as it is mined. Pass [0,1]. */
  setHp: (frac: number) => void;
  /** Let one of its crystals catch the light. */
  glint: (fx: Fx) => void;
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
/** How far the lit face sits toward the light, as a fraction of the radius. */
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
 * `radius` is the rock's full size. `setHp` scales the whole rock down as it
 * is mined, in step with the server's collider.
 */
export function createAsteroidView(radius: number, seed: number, salvage = false): AsteroidView {
  const rng = mulberry32(seed);
  const container = new Container();
  const rock = new Graphics();
  let seams: Crater[] = [{ x: 0, y: 0, r: radius * 0.4 }];
  if (salvage) drawSalvage(rock, rng, radius);
  else seams = drawRock(rock, rng, radius);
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

/** A lumpy body in three steps from light to dark, craters, and the seams of
 *  mineral that make it worth coming for. Returns where those are. */
function drawRock(rock: Graphics, rng: () => number, radius: number): Crater[] {
  const palette = pickPalette(rng());
  // A few slow waves around the edge: uneven, but close to the round collider.
  const waves = [2, 3, 5, 8].map((n) => ({ n, size: (rng() * 0.045) / Math.sqrt(n / 2), phase: rng() * Math.PI * 2 }));
  const count = Math.max(22, Math.min(90, Math.round(radius * 0.9)));
  const outline = (scale: number, shift: number) => {
    const pts: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = radius * scale * (0.985 + waves.reduce((sum, w) => sum + w.size * Math.sin(a * w.n + w.phase), 0));
      pts.push(Math.cos(a) * r + Math.cos(LIGHT) * shift * radius, Math.sin(a) * r + Math.sin(LIGHT) * shift * radius);
    }
    return pts;
  };
  rock.poly(outline(1, 0)).fill(mix(palette.shade, VAGUE.bg, 0.5));
  rock.poly(outline(0.93, 0.065)).fill(palette.shade);
  rock.poly(outline(0.8, 0.17)).fill(mix(palette.shade, palette.lit, 0.55));
  rock.poly(outline(0.58, 0.3)).fill({ color: palette.lit, alpha: 0.55 });
  // The edge that faces the light catches it.
  const rim = outline(0.975, 0);
  const first = Math.round(((LIGHT - 1.25 + Math.PI * 2) / (Math.PI * 2)) * count);
  const steps = Math.round((2.5 / (Math.PI * 2)) * count);
  for (let i = 0; i <= steps; i++) {
    const at = ((first + i) % count) * 2;
    if (i === 0) rock.moveTo(rim[at]!, rim[at + 1]!);
    else rock.lineTo(rim[at]!, rim[at + 1]!);
  }
  rock.stroke({ color: lighten(palette.lit, 0.35), width: Math.max(1, radius * 0.022), alpha: 0.45, cap: "round", join: "round" });

  const placed: Crater[] = [];
  placeCraters(placed, rng, radius * 0.92, Math.max(3, Math.min(13, Math.round(1 + Math.sqrt(radius) * 0.72))));
  drawCraters(rock, placed, palette);
  return drawSeams(rock, rng, radius, placed);
}

/** Clusters of crystal poking through the surface, clear of the craters. */
function drawSeams(g: Graphics, rng: () => number, radius: number, craters: Crater[]): Crater[] {
  const seams: Crater[] = [];
  const wanted = Math.max(2, Math.min(5, Math.round(radius / 22)));
  for (let tries = 0; tries < 60 && seams.length < wanted; tries++) {
    const a = rng() * Math.PI * 2;
    const d = radius * (0.2 + 0.55 * rng());
    const spot = { x: Math.cos(a) * d, y: Math.sin(a) * d, r: Math.max(3.5, Math.min(9, radius * 0.11)) };
    if ([...craters, ...seams].some((c) => Math.hypot(c.x - spot.x, c.y - spot.y) < c.r + spot.r * 1.3)) continue;
    seams.push(spot);
    g.ellipse(spot.x, spot.y, spot.r * 1.25, spot.r).fill({ color: VAGUE.bg, alpha: 0.35 });
    const shards = 3 + Math.floor(rng() * 2);
    for (let i = 0; i < shards; i++) {
      const dir = ((i + rng() * 0.6) / shards) * Math.PI * 2;
      const len = spot.r * (0.7 + 0.5 * rng());
      const w = spot.r * 0.34;
      const c = Math.cos(dir);
      const n = Math.sin(dir);
      const tip = [spot.x + c * len, spot.y + n * len] as const;
      const left = [spot.x + c * len * 0.4 - n * w, spot.y + n * len * 0.4 + c * w] as const;
      const right = [spot.x + c * len * 0.4 + n * w, spot.y + n * len * 0.4 - c * w] as const;
      g.poly([spot.x, spot.y, ...left, ...tip]).fill({ color: INK.mineralBright });
      g.poly([spot.x, spot.y, ...right, ...tip]).fill({ color: INK.mineral });
    }
  }
  return seams;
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
