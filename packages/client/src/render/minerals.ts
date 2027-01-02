import type { Graphics } from "pixi.js";
import { mix } from "./colors.js";

type Vec = readonly [x: number, y: number, z: number];

/** Each ore by how squarely it meets the light, from none to full, and the
 *  line around a piece of it: gold, jade, cobalt, ruby, iron, as `oreIndex`
 *  numbers them. The rock shader (rocks.ts) has the same. */
const TONES: readonly (readonly number[])[] = [
  [0x1f1304, 0x52340f, 0xa56d27, 0xf3be7c, 0xf9debe, 0xfdf6ed],
  [0x11180c, 0x304422, 0x668d49, 0x7fa563, 0xbfd2b1, 0xedf2e9],
  [0x0b1319, 0x1f3547, 0x447092, 0x6e94b2, 0xb6cad8, 0xebf0f4],
  [0x1f050a, 0x590d1e, 0xb71f41, 0xd8647e, 0xecb2be, 0xfae9ed],
  [0x0c1816, 0x22443f, 0x498e83, 0xb4d4cf, 0xdaeae7, 0xf4f9f8],
];
const EDGES = [0x100a02, 0x080c06, 0x06090c, 0x100205, 0x060c0b] as const;
let tones = TONES[0]!;
/** Toward the light: top left, as on rocks, and well in front. */
const LIGHT = unit([-0.55, -0.62, 0.56]);
/** Each face is this many strips of small triangles, each a shade of its own. */
const GRAIN = 4;

function unit([x, y, z]: Vec): Vec {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function tone(light: number): number {
  const at = Math.max(0, Math.min(1, light)) * (tones.length - 1);
  const i = Math.min(tones.length - 2, Math.floor(at));
  return mix(tones[i]!, tones[i + 1]!, at - i);
}

/** Points spread over a ball, no two close together, each a bit in or out. */
function corners(count: number, rng: () => number): Vec[] {
  const points: Vec[] = [];
  const turn = rng() * Math.PI * 2;
  const lean = rng() * Math.PI;
  for (let i = 0; i < count; i++) {
    const z = 1 - (2 * (i + 0.5)) / count + (rng() - 0.5) * 0.24;
    const a = turn + i * 2.4 + (rng() - 0.5) * 0.6;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    const far = 0.9 + 0.2 * rng();
    const [x, y] = [Math.cos(a) * r, Math.sin(a) * r];
    points.push([x * far, (y * Math.cos(lean) - z * Math.sin(lean)) * far, (y * Math.sin(lean) + z * Math.cos(lean)) * far]);
  }
  return points;
}

/** The faces of the solid these are the corners of, those toward the viewer. */
function facesOf(points: readonly Vec[]): { face: [Vec, Vec, Vec]; normal: Vec }[] {
  const faces: { face: [Vec, Vec, Vec]; normal: Vec }[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      for (let k = j + 1; k < points.length; k++) {
        const a = points[i]!;
        const face: [Vec, Vec, Vec] = [a, points[j]!, points[k]!];
        let normal = unit(cross(minus(face[1], a), minus(face[2], a)));
        if (dot(normal, a) < 0) normal = [-normal[0], -normal[1], -normal[2]];
        if (normal[2] <= 0.02 || points.some((p) => dot(minus(p, a), normal) > 1e-6)) continue;
        faces.push({ face, normal });
      }
    }
  }
  return faces;
}

/**
 * One nugget of raw mineral, `size` from its middle to a corner: a solid of a
 * few large flat faces, metal bright where they meet the light and nearly
 * black where they don't, and worn. Any two look alike but never the same.
 */
export function drawGem(g: Graphics, x: number, y: number, size: number, rng: () => number, ore = 0) {
  tones = TONES[ore] ?? TONES[0]!;
  const EDGE = EDGES[ore] ?? EDGES[0];
  const faces = facesOf(corners(9 + Math.floor(rng() * 4), rng));
  const flat = (f: readonly Vec[]) => f.flatMap((p) => [x + p[0] * size, y + p[1] * size]);
  for (const { face } of faces) g.poly(flat(face)).stroke({ color: EDGE, width: Math.max(1.4, size * 0.13), join: "round" });
  for (const { face, normal } of faces) {
    const [a, b, c] = face;
    const lit = Math.max(0, dot(normal, LIGHT));
    const base = 0.1 + 0.66 * lit ** 1.5 + 0.1 * rng();
    const at = (u: number, v: number): Vec => [0, 1, 2].map((i) => a[i]! + ((b[i]! - a[i]!) * u + (c[i]! - a[i]!) * v) / GRAIN) as unknown as Vec;
    const fill = (p: Vec, q: Vec, r: Vec) => {
      // A sheen across the face, and the unevenness of worn metal.
      const sheen = -(p[0] + q[0] + r[0] + p[1] + q[1] + r[1]) / 6;
      const color = tone(base + sheen * (0.08 + 0.26 * lit) + (rng() - 0.5) * 0.075);
      g.poly(flat([p, q, r])).fill({ color }).stroke({ color, width: size * 0.02, join: "round" });
    };
    for (let u = 0; u < GRAIN; u++) {
      for (let v = 0; u + v < GRAIN; v++) {
        fill(at(u, v), at(u + 1, v), at(u, v + 1));
        if (u + v < GRAIN - 1) fill(at(u + 1, v), at(u + 1, v + 1), at(u, v + 1));
      }
    }
    // Pits, each with a lip that catches the light, clear of the edges.
    const broad = Math.sqrt(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])));
    for (let n = broad > 0.45 ? Math.floor(rng() * 3.4) : 0; n > 0; n--) {
      const u = 0.24 + 0.28 * rng();
      const middle = at(u * GRAIN, (0.24 + (0.52 - u) * rng()) * GRAIN);
      const wide = broad * (0.05 + 0.055 * rng());
      const pit = Array.from({ length: 5 }, (_, i): Vec => {
        const turn = (i / 5) * Math.PI * 2 + rng();
        return [middle[0] + Math.cos(turn) * wide * (0.7 + 0.8 * rng()), middle[1] + Math.sin(turn) * wide * (0.5 + 0.5 * rng()), 0];
      });
      g.poly(flat(pit.map(([px, py]): Vec => [px + 0.025, py + 0.03, 0]))).fill({ color: tone(base + 0.22) });
      g.poly(flat(pit)).fill({ color: tone(base - 0.3) });
    }
  }
  // Corners worn bright where they face the light.
  for (const { face, normal } of faces) {
    const lit = dot(normal, LIGHT);
    if (lit < 0.35) continue;
    for (const [p, q] of [[face[0], face[1]], [face[1], face[2]], [face[2], face[0]]] as const) {
      g.moveTo(x + p[0] * size, y + p[1] * size).lineTo(x + q[0] * size, y + q[1] * size);
    }
    g.stroke({ color: tone(0.45 + 0.5 * lit), width: size * 0.035, cap: "round" });
  }
}
