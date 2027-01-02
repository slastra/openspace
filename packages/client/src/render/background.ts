import { Container, Graphics, Sprite, Texture } from "pixi.js";
import {
  GRID_SPACING,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@openspace/shared";
import { INK, VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";

/** Screen-space parallax layer: told where the camera is each frame. */
export interface ParallaxLayer {
  update(camX: number, camY: number, screenW: number, screenH: number): void;
}

interface StarLayerSpec {
  parallax: number;
  /** Stars per screen megapixel, so density is resolution-independent. */
  perMegapixel: number;
  minSize: number;
  maxSize: number;
  minA: number;
  maxA: number;
  seed: number;
}

// Far → near. Stars are small sprites that wrap around the screen, so the
// field is endless and costs a few hundred quads in one batch, with no
// full-screen fill passes (which hurt on weak GPUs).
const STAR_LAYERS: StarLayerSpec[] = [
  { parallax: 0.04, perMegapixel: 230, minSize: 2, maxSize: 3.5, minA: 0.25, maxA: 0.6, seed: 11 },
  { parallax: 0.1, perMegapixel: 70, minSize: 3, maxSize: 5, minA: 0.4, maxA: 0.85, seed: 23 },
  { parallax: 0.22, perMegapixel: 14, minSize: 5, maxSize: 9, minA: 0.6, maxA: 1, seed: 37 },
];

// Monochrome: light gray stars, with dimmer ones mixed in for depth.
const STAR_TINTS = [VAGUE.fg, VAGUE.fg, VAGUE.fg, VAGUE.dim, VAGUE.dim, VAGUE.comment, VAGUE.lavender];

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  draw(canvas.getContext("2d")!);
  return Texture.from(canvas);
}

/** A star: hard bright core with a soft halo. */
function starTexture(): Texture {
  return canvasTexture(16, (ctx) => {
    const g = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.9)");
    g.addColorStop(0.45, "rgba(255,255,255,0.2)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 16);
  });
}

// The nebula in "parallax space" (camera world position × NEBULA_PARALLAX, so
// a few hundred pixels across the whole map), baked into one opaque texture.
const NEBULA_PARALLAX = 720 / WORLD_WIDTH;
const NEBULA_MIN = -1600;
const NEBULA_SPAN = 3600;
const NEBULA_TEX = 1024;
/** The clouds are computed this coarsely and smoothed in between. */
const NEBULA_FIELD = 192;
/** Kept dark and far from any team color, so nothing gets lost against it. */
const CLOUDS = [
  { rgb: [34, 38, 66], scale: 7.5, seed: 5, gain: 0.6 },
  { rgb: [58, 36, 60], scale: 5.5, seed: 19, gain: 0.62 },
  { rgb: [20, 48, 54], scale: 9, seed: 31, gain: 0.6 },
] as const;

/** Smooth noise in several octaves, on a `size`² grid covering `scale` cells. */
function noiseField(size: number, scale: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const N = 64;
  const lattice = Float32Array.from({ length: N * N }, () => rng());
  const at = (x: number, y: number) => lattice[(y % N) * N + (x % N)]!;
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let sum = 0;
      let weight = 0.5;
      let f = scale / size;
      for (let o = 0; o < 5; o++, weight *= 0.52, f *= 2.03) {
        const x = i * f + o * 7.3;
        const y = j * f + o * 3.1;
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const u = (x - xi) ** 2 * (3 - 2 * (x - xi));
        const v = (y - yi) ** 2 * (3 - 2 * (y - yi));
        const top = at(xi, yi) * (1 - u) + at(xi + 1, yi) * u;
        const low = at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u;
        sum += weight * (top * (1 - v) + low * v);
      }
      out[j * size + i] = sum;
    }
  }
  return out;
}

function nebulaTexture(): Texture {
  const F = NEBULA_FIELD;
  const fields = CLOUDS.map((c) => noiseField(F, c.scale, c.seed));
  const base = [(VAGUE.bg >> 16) & 0xff, (VAGUE.bg >> 8) & 0xff, VAGUE.bg & 0xff];
  return canvasTexture(NEBULA_TEX, (ctx) => {
    const image = ctx.createImageData(NEBULA_TEX, NEBULA_TEX);
    const k = (F - 1) / NEBULA_TEX;
    for (let y = 0, p = 0; y < NEBULA_TEX; y++) {
      const fy = y * k;
      const yi = Math.floor(fy);
      const v = fy - yi;
      for (let x = 0; x < NEBULA_TEX; x++, p += 4) {
        const fx = x * k;
        const xi = Math.floor(fx);
        const u = fx - xi;
        let r = base[0]! * 0.8;
        let g = base[1]! * 0.8;
        let b = base[2]! * 0.85;
        const i = yi * F + xi;
        for (let c = 0; c < fields.length; c++) {
          const f = fields[c]!;
          const n = (f[i]! * (1 - u) + f[i + 1]! * u) * (1 - v) + (f[i + F]! * (1 - u) + f[i + F + 1]! * u) * v;
          // Only the peaks show, so there is dark sky between the clouds.
          const a = Math.max(0, n - 0.4) * 2.1;
          const w = a * a * CLOUDS[c]!.gain * 2.2;
          r += CLOUDS[c]!.rgb[0] * w;
          g += CLOUDS[c]!.rgb[1] * w;
          b += CLOUDS[c]!.rgb[2] * w;
        }
        // Grain: shades this close together would show as bands without it.
        const grain = Math.random() * 1.6 - 0.8;
        image.data[p] = r + grain;
        image.data[p + 1] = g + grain;
        image.data[p + 2] = b + grain;
        image.data[p + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
}

/** Worlds a long way off. Each comes into view over its own part of the map,
 *  which makes them something to steer by. */
const PLANET_PARALLAX = 0.09;
const PLANETS = [
  { at: [0.4, 0.43], radius: 210, rgb: [92, 98, 140], ring: true },
  { at: [0.6, 0.56], radius: 130, rgb: [128, 92, 104], ring: false },
  { at: [0.56, 0.38], radius: 60, rgb: [96, 120, 122], ring: false },
  { at: [0.14, 0.18], radius: 170, rgb: [132, 104, 82], ring: false },
  { at: [0.36, 0.09], radius: 80, rgb: [88, 112, 138], ring: false },
  { at: [0.84, 0.16], radius: 240, rgb: [98, 122, 104], ring: true },
  { at: [0.12, 0.58], radius: 100, rgb: [120, 96, 132], ring: false },
  { at: [0.3, 0.74], radius: 190, rgb: [126, 88, 88], ring: false },
  { at: [0.52, 0.86], radius: 110, rgb: [134, 122, 92], ring: true },
  { at: [0.88, 0.5], radius: 90, rgb: [84, 118, 126], ring: false },
  { at: [0.8, 0.84], radius: 220, rgb: [106, 92, 142], ring: false },
] as const;

function planetTexture(rgb: readonly [number, number, number], ring: boolean): Texture {
  const S = 512;
  const R = ring ? S * 0.27 : S * 0.42;
  const mid = S / 2;
  const css = (k: number, a = 1) => `rgba(${rgb.map((c) => Math.round(c * k)).join(",")},${a})`;
  return canvasTexture(S, (ctx) => {
    const halo = ctx.createRadialGradient(mid, mid, R * 0.9, mid, mid, R * 1.18);
    halo.addColorStop(0, css(1, 0.3));
    halo.addColorStop(1, css(1, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, S, S);
    const rings = (back: boolean) => {
      if (!ring) return;
      ctx.save();
      ctx.translate(mid, mid);
      ctx.rotate(-0.42);
      ctx.beginPath();
      ctx.rect(-S, back ? -S : 0, S * 2, S);
      ctx.clip();
      for (const [r, w, a] of [[1.42, 0.07, 0.4], [1.56, 0.11, 0.55], [1.72, 0.04, 0.3]] as const) {
        ctx.beginPath();
        ctx.ellipse(0, 0, R * r, R * r * 0.24, 0, 0, Math.PI * 2);
        ctx.lineWidth = R * w;
        ctx.strokeStyle = css(0.95, a);
        ctx.stroke();
      }
      ctx.restore();
    };
    rings(true);
    ctx.save();
    ctx.beginPath();
    ctx.arc(mid, mid, R, 0, Math.PI * 2);
    ctx.clip();
    // Lit from the top left, like the rocks.
    const day = ctx.createRadialGradient(mid - R * 0.75, mid - R * 0.85, R * 0.1, mid - R * 0.4, mid - R * 0.45, R * 1.75);
    day.addColorStop(0, css(0.95));
    day.addColorStop(0.45, css(0.55));
    day.addColorStop(0.8, css(0.18));
    day.addColorStop(1, css(0.1));
    ctx.fillStyle = day;
    ctx.fillRect(0, 0, S, S);
    ctx.translate(mid, mid);
    ctx.rotate(-0.42);
    const rng = mulberry32(rgb[0] * 7);
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = rng() < 0.5 ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.035)";
      ctx.fillRect(-R, -R + rng() * R * 2, R * 2, R * (0.05 + 0.14 * rng()));
    }
    ctx.restore();
    rings(false);
  });
}

/** View movement in one frame that counts as a jump, and past which it was a
 *  cut to somewhere else. */
const WARP_FROM = 14;
const WARP_TO = 900;

interface Star {
  sprite: Sprite;
  size: number;
  /** Position in [0,1) of the wrap box. */
  u: number;
  v: number;
}

/**
 * Deep-space backdrop: one nebula sprite, a few far planets and three wrapping star layers at
 * increasing parallax. Lives in screen space (the `background` container is
 * never moved by the camera); `update` pans it.
 */
export function buildStarfield(parent: Container): ParallaxLayer {
  const nebula = new Sprite(nebulaTexture());
  nebula.width = nebula.height = NEBULA_SPAN;
  parent.addChild(nebula);
  const planets = PLANETS.map((p) => {
    const sprite = new Sprite(planetTexture(p.rgb, p.ring));
    sprite.anchor.set(0.5);
    sprite.width = sprite.height = p.radius * (p.ring ? 3.7 : 2.4);
    sprite.alpha = 0.6;
    return { sprite, x: p.at[0] * WORLD_WIDTH * PLANET_PARALLAX, y: p.at[1] * WORLD_HEIGHT * PLANET_PARALLAX };
  });

  const tex = starTexture();
  const layers = STAR_LAYERS.map((spec) => {
    const container = new Container();
    parent.addChild(container);
    return { spec, container, stars: [] as Star[] };
  });
  parent.addChild(...planets.map((p) => p.sprite));
  let lastW = 0;
  let lastH = 0;
  let lastX = 0;
  let lastY = 0;
  let stretched = false;

  // (Re)seed each layer for the screen size. Same seed → same sky.
  const populate = (w: number, h: number) => {
    for (const layer of layers) {
      const { spec } = layer;
      layer.container.removeChildren().forEach((c) => c.destroy());
      layer.stars = [];
      const rng = mulberry32(spec.seed);
      const count = Math.round(((w * h) / 1e6) * spec.perMegapixel);
      for (let i = 0; i < count; i++) {
        const sprite = new Sprite(tex);
        sprite.anchor.set(0.5);
        const size = spec.minSize + rng() * (spec.maxSize - spec.minSize);
        sprite.width = sprite.height = size;
        sprite.alpha = spec.minA + rng() * (spec.maxA - spec.minA);
        sprite.tint = STAR_TINTS[Math.floor(rng() * STAR_TINTS.length)]!;
        layer.container.addChild(sprite);
        layer.stars.push({ sprite, size, u: rng(), v: rng() });
      }
    }
  };

  const wrap = (v: number, m: number) => ((v % m) + m) % m;

  return {
    update(camX, camY, w, h) {
      if (w !== lastW || h !== lastH) {
        populate(w, h);
        lastW = w;
        lastH = h;
      }
      nebula.position.set(
        w / 2 - camX * NEBULA_PARALLAX + NEBULA_MIN,
        h / 2 - camY * NEBULA_PARALLAX + NEBULA_MIN,
      );
      for (const p of planets) {
        p.sprite.position.set(w / 2 + p.x - camX * PLANET_PARALLAX, h / 2 + p.y - camY * PLANET_PARALLAX);
        p.sprite.visible = Math.abs(p.sprite.x - w / 2) < (w + p.sprite.width) / 2 && Math.abs(p.sprite.y - h / 2) < (h + p.sprite.height) / 2;
      }
      // A jump sweeps the view along: the stars draw out into lines.
      const swept = Math.hypot(camX - lastX, camY - lastY);
      const heading = Math.atan2(camY - lastY, camX - lastX);
      const warp = swept > WARP_FROM && swept < WARP_TO ? swept : 0;
      lastX = camX;
      lastY = camY;
      if (warp > 0 || stretched) {
        stretched = warp > 0;
        for (const { spec, stars } of layers) {
          for (const s of stars) {
            s.sprite.width = s.size + warp * (0.12 + spec.parallax * 1.6);
            s.sprite.rotation = heading;
          }
        }
      }
      for (const { spec, stars } of layers) {
        const ox = -camX * spec.parallax;
        const oy = -camY * spec.parallax;
        for (const s of stars) {
          s.sprite.x = wrap(s.u * w + ox, w);
          s.sprite.y = wrap(s.v * h + oy, h);
        }
      }
    },
  };
}

/**
 * Screen-space red edge flash above the world for when the local ship
 * takes damage. Hidden (no fill cost) except while a pulse is fading.
 */
export interface Vignette {
  container: Container;
  resize(w: number, h: number): void;
  /** Kick a red damage pulse (0..1 strength). */
  hit(strength: number): void;
  /** `danger` (0..1) keeps the edges beating while the core is close to going. */
  tick(dtSeconds: number, danger: number): void;
}

export function buildVignette(parent: Container): Vignette {
  const container = new Container({ label: "damage-vignette" });
  container.eventMode = "none";
  const red = new Sprite(
    canvasTexture(256, (ctx) => {
      const g = ctx.createRadialGradient(128, 128, 256 * 0.3, 128, 128, 256 * 0.72);
      g.addColorStop(0, "rgba(216,100,126,0)");
      g.addColorStop(1, "rgba(216,100,126,0.5)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
    }),
  );
  red.alpha = 0;
  red.visible = false;
  container.addChild(red);
  parent.addChild(container);
  let pulse = 0;
  let clock = 0;
  return {
    container,
    resize(w, h) {
      red.width = w;
      red.height = h;
    },
    hit(strength) {
      pulse = Math.min(1, Math.max(pulse, strength));
      red.visible = true;
    },
    tick(dt, danger) {
      clock += dt;
      pulse = Math.max(0, pulse - dt * 2.5);
      const beat = danger > 0 ? danger * (0.35 + 0.35 * Math.max(0, Math.sin(clock * 5.5)) ** 3) : 0;
      red.alpha = Math.max(pulse, beat);
      red.visible = red.alpha > 0;
    },
  };
}

const MAJOR_EVERY = 5;
/** How far out the hatching beyond the arena's edge goes, and its lines apart. */
const EDGE_HATCH_DEPTH = 360;
const EDGE_HATCH_SPACING = 60;

export function buildGrid(parent: Container) {
  // Grid lives in world space so it aligns with player movement and gives a
  // strong sense of motion as you fly across it. Minor lines every cell,
  // brighter major lines every MAJOR_EVERY cells.
  const grid = new Graphics();
  for (let x = 0, i = 0; x <= WORLD_WIDTH; x += GRID_SPACING, i++) {
    if (i % MAJOR_EVERY !== 0) grid.moveTo(x, 0).lineTo(x, WORLD_HEIGHT);
  }
  for (let y = 0, i = 0; y <= WORLD_HEIGHT; y += GRID_SPACING, i++) {
    if (i % MAJOR_EVERY !== 0) grid.moveTo(0, y).lineTo(WORLD_WIDTH, y);
  }
  grid.stroke({ color: VAGUE.line, width: 1, alpha: 0.4 });
  for (let x = 0; x <= WORLD_WIDTH; x += GRID_SPACING * MAJOR_EVERY) {
    grid.moveTo(x, 0).lineTo(x, WORLD_HEIGHT);
  }
  for (let y = 0; y <= WORLD_HEIGHT; y += GRID_SPACING * MAJOR_EVERY) {
    grid.moveTo(0, y).lineTo(WORLD_WIDTH, y);
  }
  grid.stroke({ color: VAGUE.visual, width: 1, alpha: 0.42 });

  // Outside the arena: a dark wash so the playable area reads as lit.
  const PAD = 6000;
  grid
    .rect(-PAD, -PAD, WORLD_WIDTH + PAD * 2, PAD)
    .rect(-PAD, WORLD_HEIGHT, WORLD_WIDTH + PAD * 2, PAD)
    .rect(-PAD, 0, PAD, WORLD_HEIGHT)
    .rect(WORLD_WIDTH, 0, PAD, WORLD_HEIGHT)
    .fill({ color: 0x0a0a0b, alpha: 0.7 });

  // The edge destroys whatever touches it, so it is drawn as a hazard: a band
  // of hatching outside, and a line in the color of danger.
  const W = WORLD_WIDTH;
  const H = WORLD_HEIGHT;
  const D = EDGE_HATCH_DEPTH;
  for (let y = -D; y < H; y += EDGE_HATCH_SPACING) {
    grid.moveTo(-D, y).lineTo(0, y + D);
    grid.moveTo(W, y).lineTo(W + D, y + D);
  }
  for (let x = 0; x < W - D; x += EDGE_HATCH_SPACING) {
    grid.moveTo(x, -D).lineTo(x + D, 0);
    grid.moveTo(x, H).lineTo(x + D, H + D);
  }
  grid.stroke({ color: INK.danger, width: 2, alpha: 0.3 });
  grid.rect(0, 0, W, H).stroke({ color: INK.danger, width: 14, alpha: 0.12 });
  grid.rect(0, 0, W, H).stroke({ color: INK.danger, width: 3, alpha: 0.85 });

  parent.addChild(grid);
  return grid;
}
