import type { Graphics } from "pixi.js";
import { mix } from "./colors.js";
import { INK, VAGUE } from "./palette.js";

type Vec = readonly [x: number, y: number, z: number];

/** A face by how squarely it meets the light, from none to full. */
const TONES = [0x6d3f2b, 0xa96f4b, INK.mineral, INK.mineralBright, 0xfff4e4] as const;
const EDGE = mix(0x6d3f2b, VAGUE.bg, 0.6);
/** Toward the light: top left, as on rocks, and well in front. */
const LIGHT = unit([-0.55, -0.62, 0.56]);
/** Where the points of a crystal start, along its axis, and how thick it is. */
const SHOULDER = 0.36;
const GIRTH = 0.42;

function unit([x, y, z]: Vec): Vec {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function tone(light: number): number {
  const at = Math.max(0, Math.min(1, light)) * (TONES.length - 1);
  const i = Math.min(TONES.length - 2, Math.floor(at));
  return mix(TONES[i]!, TONES[i + 1]!, at - i);
}

/** Any way at all: nothing in space has an up. */
function anyDirection(rng: () => number): Vec {
  const z = rng() * 1.5 - 0.75;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return [Math.cos(a) * r, Math.sin(a) * r, z];
}

/**
 * One crystal of raw mineral: a rough column with a point at each end, `size`
 * from its middle to a point. It is a solid turned along `axis` (z is toward
 * the viewer) and lit face by face, so any two look alike but never the same.
 */
export function drawGem(g: Graphics, x: number, y: number, size: number, rng: () => number, axis: Vec = anyDirection(rng)) {
  const up = unit(axis);
  const side = unit(cross(up, Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const other = cross(up, side);
  const place = (along: number, out: number, turn: number): Vec => {
    const s = Math.cos(turn) * out;
    const o = Math.sin(turn) * out;
    return [0, 1, 2].map((i) => (up[i]! * along + side[i]! * s + other[i]! * o) * size) as unknown as Vec;
  };
  const n = 5 + Math.floor(rng() * 2);
  const spin = rng() * Math.PI * 2;
  const ribs = Array.from({ length: n }, (_, i) => ({
    turn: spin + ((i + 0.35 * (rng() - 0.5)) / n) * Math.PI * 2,
    out: GIRTH * (0.85 + 0.3 * rng()),
    top: SHOULDER + 0.16 * (rng() - 0.5),
    bottom: -SHOULDER + 0.16 * (rng() - 0.5),
  }));
  const head = place(1, 0.1 * rng(), spin);
  const tail = place(-0.95, 0.1 * rng(), spin);
  const top = ribs.map((r) => place(r.top, r.out, r.turn));
  const bottom = ribs.map((r) => place(r.bottom, r.out, r.turn));

  const faces: Vec[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([head, top[i]!, top[j]!], [top[i]!, bottom[i]!, bottom[j]!, top[j]!], [tail, bottom[j]!, bottom[i]!]);
  }
  const seen = faces
    .map((f) => ({ f, normal: unit(cross(minus(f[1]!, f[0]!), minus(f[f.length - 1]!, f[0]!))) }))
    .filter((s) => s.normal[2] > 0);
  const path = (f: Vec[]) => g.poly(f.flatMap((p) => [x + p[0], y + p[1]]));
  for (const { f } of seen) path(f).stroke({ color: EDGE, width: Math.max(1.5, size * 0.2), join: "round" });
  for (const { f, normal } of seen) {
    const lit = normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2];
    const color = tone(0.2 + 0.84 * Math.max(0, lit) ** 1.1);
    // The hairline closes the gap between two faces.
    path(f).fill({ color }).stroke({ color, width: 0.4, join: "round" });
  }
}

/**
 * A vein of crystal breaking through a surface: a jagged crack about `size`
 * from middle to end, with crystals of every size strewn along it, no two
 * turned the same way.
 */
export function drawVein(g: Graphics, x: number, y: number, size: number, rng: () => number, count = 6) {
  const run = rng() * Math.PI * 2;
  const bend = (rng() - 0.5) * 1.6;
  const spots = Array.from({ length: count }, (_, i) => {
    const t = (i / (count - 1)) * 2 - 1;
    const a = run + bend * t;
    const off = (rng() - 0.5) * 0.45;
    return {
      x: x + (Math.cos(a) * t - Math.sin(a) * off) * size * 0.85,
      y: y + (Math.sin(a) * t + Math.cos(a) * off) * size * 0.85,
      // Biggest in the middle, tapering out to chips.
      size: size * (0.62 - 0.36 * Math.abs(t)) * (0.75 + 0.5 * rng()),
    };
  });
  // The crack itself, wider where there is more in it.
  const edge = (side: 1 | -1) =>
    spots.map((s) => [s.x - Math.sin(run) * side * s.size * 0.8, s.y + Math.cos(run) * side * s.size * 0.8] as const);
  const ends = [-1.25, 1.25].map((t) => [x + Math.cos(run + bend * t) * t * size, y + Math.sin(run + bend * t) * t * size] as const);
  g.poly([...ends[0]!, ...edge(1).flat(), ...ends[1]!, ...edge(-1).reverse().flat()]).fill({ color: VAGUE.bg, alpha: 0.55 });
  // Small ones first, so the big ones stand in front.
  for (const s of spots.sort((a, b) => a.size - b.size)) drawGem(g, s.x, s.y, s.size, rng);
}
