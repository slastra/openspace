import { Container, FillGradient, Graphics } from "pixi.js";
import { lighten } from "./colors.js";
import { INK, VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";

export interface AsteroidView {
  container: Container;
  /** Update the HP bar (only drawn when hp < max) and the damage cracks. Pass [0,1]. */
  setHp: (frac: number) => void;
}

/** Rock family: body tones from shadow to highlight, plus its mineral color. */
interface RockPalette {
  shadow: number;
  body: number;
  lit: number;
  highlight: number;
  crystal: number;
}

/** Weighted rock families: three grays that differ only in temperature, so
 *  the field stays monochrome. Every family carries the same sand-colored
 *  mineral seams, the color of credits in the HUD and the one warm note on
 *  the rock. */
const PALETTES: { weight: number; palette: RockPalette }[] = [
  // Neutral charcoal, the common rock.
  { weight: 5, palette: { shadow: 0x0c0c0d, body: 0x2e2e33, lit: 0x56565f, highlight: 0x9c9ca6, crystal: INK.mineral } },
  // Cool, toward the palette's lavender gray.
  { weight: 2.5, palette: { shadow: 0x0b0b10, body: 0x2c2c3b, lit: 0x54546c, highlight: 0x9494b4, crystal: INK.mineral } },
  // Slightly green-gray, like weathered stone.
  { weight: 2.5, palette: { shadow: 0x0c0d0d, body: 0x333738, lit: 0x5b6163, highlight: 0xa1a9ab, crystal: INK.mineral } },
];
const PALETTE_WEIGHT = PALETTES.reduce((s, p) => s + p.weight, 0);

/** Direction toward the light (top-left), unit length. */
const LIGHT_X = -0.6;
const LIGHT_Y = -0.8;

/**
 * Body shading per palette, shared by every asteroid of that palette. The
 * gradient is in the shape's local box, so one texture serves every size: a
 * bright spot toward the light falling off to shadow on the far limb.
 */
const bodyGradients = new Map<RockPalette, FillGradient>();
function bodyGradient(p: RockPalette): FillGradient {
  let g = bodyGradients.get(p);
  if (!g) {
    g = new FillGradient({
      type: "radial",
      center: { x: 0.36, y: 0.32 },
      innerRadius: 0,
      outerCenter: { x: 0.47, y: 0.45 },
      outerRadius: 0.6,
      colorStops: [
        { offset: 0, color: p.lit },
        { offset: 0.35, color: p.body },
        { offset: 0.72, color: mix(p.body, p.shadow, 0.55) },
        { offset: 1, color: p.shadow },
      ],
      textureSpace: "local",
    });
    bodyGradients.set(p, g);
  }
  return g;
}

/**
 * Build an asteroid view. Everything is generated once from `seed` (a hash
 * of the asteroid id, so the same rock always looks the same):
 *
 *  - a lumpy silhouette from a few low harmonics, so rocks read as potatoes
 *    rather than stars, staying close to the circular collider;
 *  - radial shading lit from the top-left, a dark outline and a lit rim on
 *    the edges that face the light;
 *  - shaded craters, fine grain and clusters of gold mineral crystals;
 *  - two stages of cracks that appear as the rock is mined down.
 */
export function createAsteroidView(radius: number, seed: number): AsteroidView {
  const rng = mulberry32(seed);
  const palette = pickPalette(rng());
  const container = new Container();

  const outline = silhouette(radius, rng);
  const flat = outline.flatMap((p) => [p.x, p.y]);
  // Detail stays inside the narrowest part of the rock.
  const inner = Math.min(...outline.map((p) => Math.hypot(p.x, p.y)));

  const rock = new Graphics();
  rock.poly(flat).fill(bodyGradient(palette));
  rock.poly(flat).stroke({ color: palette.shadow, width: Math.max(1.5, Math.min(5, radius * 0.03)), alpha: 0.9 });
  litRim(rock, outline, palette, radius);
  container.addChild(rock);

  const surface = new Graphics();
  grain(surface, rng, inner, palette, radius);
  craters(surface, rng, inner, palette, radius);
  crystals(surface, rng, inner, palette, radius);
  container.addChild(surface);

  const crackStages = [cracks(rng, inner, palette, radius, 2), cracks(rng, inner, palette, radius, 3)];
  for (const c of crackStages) {
    c.visible = false;
    container.addChild(c);
  }

  const hpBar = createHealthBar(Math.min(radius * 1.5, 160));
  hpBar.container.position.set(0, -radius - 8);
  container.addChild(hpBar.container);

  return {
    container,
    setHp(frac) {
      hpBar.set(frac);
      crackStages[0]!.visible = frac < 0.66;
      crackStages[1]!.visible = frac < 0.33;
    },
  };
}

function pickPalette(roll: number): RockPalette {
  let r = roll * PALETTE_WEIGHT;
  for (const p of PALETTES) {
    r -= p.weight;
    if (r <= 0) return p.palette;
  }
  return PALETTES[0]!.palette;
}

/** Closed outline: radius modulated by three low harmonics plus a little
 *  per-vertex jitter. Bigger rocks get more vertices so they stay smooth. */
function silhouette(radius: number, rng: () => number): { x: number; y: number }[] {
  const n = Math.max(12, Math.min(110, Math.round(10 + radius * 0.4)));
  const p9 = rng() * Math.PI * 2;
  const p13 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const p5 = rng() * Math.PI * 2;
  const a2 = 0.05 + rng() * 0.05;
  const a3 = 0.03 + rng() * 0.04;
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const k =
      0.94 +
      a2 * Math.sin(2 * t + p2) +
      a3 * Math.sin(3 * t + p3) +
      0.025 * Math.sin(5 * t + p5) +
      0.012 * Math.sin(9 * t + p9) +
      0.008 * Math.sin(13 * t + p13) +
      (rng() - 0.5) * (radius > 120 ? 0.02 : 0.05);
    points.push({ x: Math.cos(t) * radius * k, y: Math.sin(t) * radius * k });
  }
  return points;
}

/**
 * Rim light on the edges that face the light. Edges are grouped into runs
 * by how squarely they face it, and each run is stroked as one polyline
 * (round joins), so the rim fades in steps without beads at the vertices.
 */
function litRim(g: Graphics, outline: { x: number; y: number }[], p: RockPalette, radius: number) {
  const BAND_ALPHA = [0, 0.18, 0.4, 0.68];
  const n = outline.length;
  const facing = outline.map((a, i) => {
    const b = outline[(i + 1) % n]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey) || 1;
    // Outward normal for this winding (angle increasing, y down) is (ey, -ex).
    return (ey / len) * LIGHT_X + (-ex / len) * LIGHT_Y;
  });
  // Average over neighbors so small bumps don't flicker between bands.
  const w = Math.max(1, Math.round(n / 24));
  const bands = facing.map((_, i) => {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += facing[(i + k + n) % n]!;
    const f = sum / (2 * w + 1);
    return f > 0.7 ? 3 : f > 0.42 ? 2 : f > 0.15 ? 1 : 0;
  });
  // Start at a band change so no run wraps around the end of the array.
  let start = bands.findIndex((b, i) => b !== bands[(i + n - 1) % n]);
  if (start < 0) start = 0;
  const width = Math.max(1.25, Math.min(6, radius * 0.035));
  for (let k = 0; k < n; ) {
    const i0 = (start + k) % n;
    const level = bands[i0]!;
    const pts = [outline[i0]!.x, outline[i0]!.y];
    while (k < n && bands[(start + k) % n] === level) {
      const next = outline[(start + k + 1) % n]!;
      pts.push(next.x, next.y);
      k++;
    }
    if (level === 0) continue;
    g.poly(pts, false).stroke({ color: p.highlight, width, alpha: BAND_ALPHA[level]!, join: "round", cap: "round" });
  }
}

/** Light and dark flecks so the surface doesn't read as flat paint. */
function grain(g: Graphics, rng: () => number, inner: number, p: RockPalette, radius: number) {
  const count = Math.min(140, Math.round(radius * 1.1));
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * inner * 0.92;
    const r = 0.5 + rng() * Math.max(0.8, radius * 0.025);
    const light = rng() < 0.45;
    g.circle(Math.cos(a) * d, Math.sin(a) * d, r).fill({
      color: light ? p.highlight : p.shadow,
      alpha: light ? 0.12 + rng() * 0.1 : 0.2 + rng() * 0.15,
    });
  }
}

/**
 * Craters lit from the top-left: a dark bowl, a floor shifted away from the
 * light (leaving a shadowed crescent on the near wall) and a lit lip on the
 * far rim. Placed to stay inside the rock and to avoid overlapping much.
 */
function craters(g: Graphics, rng: () => number, inner: number, p: RockPalette, radius: number) {
  const giant = radius > 120;
  const count = Math.min(giant ? 16 : 6, 1 + Math.floor(radius / (giant ? 16 : 12) + rng() * 2));
  const placed: { x: number; y: number; r: number }[] = [];
  for (let i = 0, tries = 0; i < count && tries < count * 8; tries++) {
    const cr = radius * (giant ? 0.035 + rng() * 0.11 : 0.1 + rng() * 0.12);
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * Math.max(0, inner * 0.88 - cr);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    if (placed.some((c) => Math.hypot(c.x - x, c.y - y) < (c.r + cr) * 0.9)) continue;
    placed.push({ x, y, r: cr });
    i++;
    // Light on the rock falls off toward the far limb; craters there are dimmer.
    const lit = 0.55 + 0.45 * Math.min(1, Math.max(0, (x * LIGHT_X + y * LIGHT_Y) / radius + 0.5));
    g.circle(x, y, cr).fill({ color: p.shadow, alpha: 0.5 });
    g.circle(x - LIGHT_X * cr * 0.18, y - LIGHT_Y * cr * 0.18, cr * 0.84).fill({
      color: mix(p.body, p.shadow, 0.2),
      alpha: 0.9,
    });
    const far = Math.atan2(-LIGHT_Y, -LIGHT_X);
    g.moveTo(x + Math.cos(far - 1.1) * cr, y + Math.sin(far - 1.1) * cr)
      .arc(x, y, cr, far - 1.1, far + 1.1)
      .stroke({
      color: p.highlight,
      width: Math.max(1, cr * 0.16),
      alpha: 0.38 * lit,
      cap: "round",
    });
  }
}

/** Clusters of gold shards: the minerals mining pays out. Each shard is a
 *  long diamond with a bright facet down one side. */
function crystals(g: Graphics, rng: () => number, inner: number, p: RockPalette, radius: number) {
  const clusters = Math.min(12, 1 + Math.floor(radius / 26 + rng() * 1.5));
  const bright = lighten(p.crystal, 0.6);
  const deep = mix(p.crystal, 0x2a1608, 0.5);
  for (let c = 0; c < clusters; c++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * inner * 0.7;
    const cx = Math.cos(a) * d;
    const cy = Math.sin(a) * d;
    const shards = 2 + Math.floor(rng() * 3);
    const heading = rng() * Math.PI * 2;
    for (let s = 0; s < shards; s++) {
      const dir = heading + (s - (shards - 1) / 2) * (0.22 + rng() * 0.22);
      const len = Math.min(30, Math.max(5, radius * (0.1 + rng() * 0.12))) * (s === 0 ? 1 : 0.6 + rng() * 0.4);
      const w = len * (0.2 + rng() * 0.08);
      const ux = Math.cos(dir);
      const uy = Math.sin(dir);
      const tipX = cx + ux * len;
      const tipY = cy + uy * len;
      const midX = cx + ux * len * 0.45;
      const midY = cy + uy * len * 0.45;
      const lx = midX - uy * w;
      const ly = midY + ux * w;
      const rx = midX + uy * w;
      const ry = midY - ux * w;
      g.poly([cx, cy, lx, ly, tipX, tipY, rx, ry]).fill({ color: deep, alpha: 0.95 });
      g.poly([cx, cy, lx, ly, tipX, tipY, midX, midY]).fill({ color: p.crystal, alpha: 0.95 });
      g.moveTo(cx + ux * len * 0.2, cy + uy * len * 0.2)
        .lineTo(tipX - ux * len * 0.12, tipY - uy * len * 0.12)
        .stroke({ color: bright, width: Math.max(0.75, w * 0.35), alpha: 0.8, cap: "round" });
    }
    // A soft glint where the cluster meets the rock.
    g.circle(cx, cy, Math.min(10, Math.max(2.5, radius * 0.05))).fill({ color: p.crystal, alpha: 0.18 });
  }
}

/** One stage of damage: `n` jagged fractures running in from the rim, each
 *  a dark line with a faint lit edge. */
function cracks(rng: () => number, inner: number, p: RockPalette, radius: number, n: number): Graphics {
  const g = new Graphics();
  const width = Math.max(1.2, Math.min(3, radius * 0.03));
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    let x = Math.cos(a) * inner * 0.95;
    let y = Math.sin(a) * inner * 0.95;
    let heading = a + Math.PI + (rng() - 0.5) * 0.8;
    const pts = [x, y];
    const segments = 4 + Math.floor(rng() * 4);
    const step = (inner * (0.5 + rng() * 0.35)) / segments;
    for (let s = 0; s < segments; s++) {
      heading += (rng() - 0.5) * 1.3;
      x += Math.cos(heading) * step;
      y += Math.sin(heading) * step;
      pts.push(x, y);
    }
    g.poly(pts, false).stroke({ color: p.shadow, width, alpha: 0.9, join: "round", cap: "round" });
    g.poly(
      pts.map((v, k) => v + (k % 2 === 0 ? -LIGHT_X : -LIGHT_Y) * width * 0.8),
      false,
    ).stroke({ color: p.highlight, width: width * 0.5, alpha: 0.22, join: "round", cap: "round" });
  }
  return g;
}

/** Linear blend of two 0xRRGGBB colors; t=0 gives a, t=1 gives b. */
function mix(a: number, b: number, t: number): number {
  const ch = (shift: number) => {
    const ca = (a >> shift) & 0xff;
    const cb = (b >> shift) & 0xff;
    return Math.round(ca + (cb - ca) * t) << shift;
  };
  return ch(16) | ch(8) | ch(0);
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
