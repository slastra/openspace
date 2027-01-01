import { BufferImageSource, Container, Graphics, Sprite, GlProgram, Mesh, MeshGeometry, Shader, Texture, UniformGroup } from "pixi.js";
import { ROCK_CELL, ROCK_FULL, type RockGrid, oreGrade, oreShare } from "@openspace/shared";
import { showBaked } from "./bake.js";
import { drawGem } from "./minerals.js";
import { mulberry32 } from "./random.js";

/**
 * Quarried stone and cut crystal. A rock is one rectangle with its blocks as a
 * small texture (see `describe`), and everything else is worked out per pixel:
 * square slabs lit from the top left, and ore as a dark bed of shards that
 * draws back from the stone around it as it is dug out. Nuggets lie in the bed.
 *
 * The edge is the one ships touch (`RockGrid.at`), squared up toward the grid:
 * 5 units off it in the middle case, 14 at worst. Ships still slide along the
 * smooth one. A block dug away costs no more than sending the texture again.
 */
/** Depth is sent in this many steps to a block. */
const DEPTH_STEPS = 24;

const VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vAt;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  vAt = aPosition;
  gl_Position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
in vec2 vAt;
out vec4 finalColor;
// In its upper half: left of the block, left of its ore (under a quarter: a trace), ore nearby, and how deep inside it lies.
// In the lower: whether it is part of a slab of sixteen.
uniform sampler2D uRock;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uAlpha;

const float CELL = ${ROCK_CELL}.0;
// How far apart the flecks of a trace are, and the shards of a bed.
const float FLECK = 6.5;
const float SHARD = 17.0;
// They all grow about this way, and are this much longer than they are wide.
const vec2 GROWN = vec2(0.5, -0.866);
const float LONG = 2.1;
// Toward the light.
const vec2 LIGHT = vec2(-0.6, -0.8);

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float block(ivec2 at) {
  float v = texelFetch(uRock, clamp(at, ivec2(0), ivec2(uSize) - 1), 0).r;
  return mix(v, smoothstep(0.42, 0.58, v), 0.4);
}

// How solid it is there: flat on a block and steep between two, which is what
// gives a rock its square shoulders and cut corners.
float solidity(vec2 p) {
  vec2 q = p / CELL;
  ivec2 a = ivec2(floor(q));
  vec2 t = clamp((fract(q) - 0.5) * 1.75 + 0.5, 0.0, 1.0);
  return mix(mix(block(a), block(a + ivec2(1, 0)), t.x), mix(block(a + ivec2(0, 1)), block(a + ivec2(1, 1)), t.x), t.y);
}

// The bed of a vein or a deposit: less of it as it is dug out. Traces have none.
float crystals(ivec2 at) {
  float v = texelFetch(uRock, clamp(at, ivec2(0), ivec2(uSize) - 1), 0).g;
  return smoothstep(0.25, 0.42, v) * (0.4 + 0.6 * v);
}
float ore(vec2 p) {
  vec2 q = p / CELL;
  ivec2 a = ivec2(floor(q));
  vec2 t = clamp((fract(q) - 0.5) * 2.3 + 0.5, 0.0, 1.0);
  return mix(mix(crystals(a), crystals(a + ivec2(1, 0)), t.x), mix(crystals(a + ivec2(0, 1)), crystals(a + ivec2(1, 1)), t.x), t.y);
}

vec4 soft(vec2 p) { return texture(uRock, (p / CELL + 0.5) / vec2(uSize.x, uSize.y * 2.0)); }

// In blocks, from the open.
float depth(vec2 p) { return soft(p).a * 255.0 / ${DEPTH_STEPS}.0; }

// From shadow to light.
vec3 stone(float t) { return mix(vec3(0.085, 0.085, 0.105), vec3(0.50, 0.50, 0.535), t); }
vec3 crystal(float t) {
  vec3 c = mix(vec3(0.11, 0.06, 0.02), vec3(0.45, 0.28, 0.08), smoothstep(0.0, 0.35, t));
  c = mix(c, vec3(0.85, 0.63, 0.27), smoothstep(0.35, 0.65, t));
  return mix(c, vec3(1.0, 0.93, 0.72), smoothstep(0.65, 1.0, t));
}

// Inside a rectangle with its corners cut off: how far from the edge, and the
// way the nearest edge faces.
float cut(vec2 p, vec2 size, float corner, out vec2 facing) {
  vec2 a = abs(p);
  vec2 side = vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
  vec2 d = size - a;
  float c = (size.x + size.y - corner - a.x - a.y) * 0.7071;
  if (c < min(d.x, d.y)) { facing = side * 0.7071; return c; }
  facing = d.x < d.y ? vec2(side.x, 0.0) : vec2(0.0, side.y);
  return min(d.x, d.y);
}

// The two shards nearest to a point, and which ones they are.
void shards(vec2 ground, out vec2 best, out vec2 next, out vec2 id, out vec2 beside) {
  vec2 shard = vec2(dot(ground, vec2(-GROWN.y, GROWN.x)), dot(ground, GROWN) / LONG);
  vec2 tile = floor(shard / SHARD);
  float nearest = 1e9;
  float second = 1e9;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 t = tile + vec2(x, y);
    vec2 to = (t + 0.5 + (vec2(hash(t + 2.0), hash(t + 61.0)) - 0.5) * 0.85) * SHARD - shard;
    float d = dot(to, to);
    if (d < nearest) { second = nearest; next = best; beside = id; nearest = d; best = to; id = t; }
    else if (d < second) { second = d; next = to; beside = t; }
  }
}

void main() {
  float unit = max(fwidth(vAt.x), fwidth(vAt.y));
  // Fine lines go before they would shimmer, seen from far off.
  float fine = 1.0 - smoothstep(1.8, 4.5, unit);

  float v = solidity(vAt);
  vec2 slope = vec2(solidity(vAt + vec2(1.0, 0.0)) - solidity(vAt - vec2(1.0, 0.0)), solidity(vAt + vec2(0.0, 1.0)) - solidity(vAt - vec2(0.0, 1.0))) * 0.5;
  float steep = max(length(slope), 0.004);
  float inward = (v - 0.5) / steep;
  float solid = clamp(inward / unit + 0.5, 0.0, 1.0);
  if (solid <= 0.0) { finalColor = vec4(0.0); return; }
  float lit = dot(-slope / steep, LIGHT);

  vec2 cell = floor(vAt / CELL + 0.5);
  vec2 world = cell + uOrigin;

  // Which slab this is. Out at the edge they are small, one, two or four
  // blocks, and deep inside some are sixteen.
  vec2 span = vec2(4.0);
  if (texelFetch(uRock, ivec2(cell + vec2(0.0, uSize.y)), 0).r < 0.5) {
    float luck = hash(floor(world / 2.0));
    span = luck < 0.42 ? vec2(2.0) : luck < 0.62 ? vec2(2.0, 1.0) : luck < 0.82 ? vec2(1.0, 2.0) : vec2(1.0);
  }
  vec2 first = floor(world / span) * span;
  vec2 middle = (first - uOrigin + (span - 1.0) * 0.5) * CELL;
  vec2 half_ = span * CELL * 0.5;
  vec2 at = vAt - middle;
  vec2 facing;
  float rim = cut(at, half_, 5.0, facing);
  float own = hash(first + 17.0);

  // Lighter the deeper inside, a step at a time, and no two slabs quite alike.
  float deep = depth(middle);
  float tone = 0.17 + 0.17 * smoothstep(0.6, 1.6, deep) + 0.15 * smoothstep(1.6, 2.8, deep) + 0.15 * smoothstep(2.8, 4.6, deep);
  tone += (own - 0.5) * 0.09;
  // Here and there one has a square sunk into it.
  if (hash(first + 5.0) < 0.09) {
    vec2 f;
    float pit = cut(at, half_ * 0.52, 4.0, f);
    float into = smoothstep(-unit, unit, pit);
    tone -= into * 0.055;
    tone -= into * (1.0 - smoothstep(2.5, 2.5 + unit, pit)) * dot(f, LIGHT) * 0.10 * fine;
  }
  float bevel = 1.0 - smoothstep(3.2 - unit * 0.5, 3.2 + unit * 0.5, rim);
  tone += bevel * dot(facing, LIGHT) * 0.085 * fine;
  float seam = 1.0 - smoothstep(0.7, 0.9 + unit, rim);
  tone -= seam * 0.10 * fine;
  vec3 color = stone(tone);

  // Ore lights up the stone around it.
  float glow = soft(vAt).b;
  color += vec3(0.90, 0.68, 0.30) * glow * 0.17;

  // Traces: flecks of gold in the stone, fewer as it is dug out.
  float trace = texelFetch(uRock, ivec2(cell), 0).g;
  if (trace > 0.0 && trace < 0.25) {
    float many = 0.3 + 0.45 * clamp((trace - 0.05) / 0.19, 0.0, 1.0);
    vec2 ground = vAt + uOrigin * CELL;
    vec2 tile = floor(ground / FLECK);
    vec2 in_ = CELL * 0.5 - abs(vAt - cell * CELL);
    float inside = smoothstep(0.5, 3.5, min(in_.x, in_.y));
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 t = tile + vec2(x, y);
      float there = smoothstep(1.0 - many - 0.06, 1.0 - many, hash(t + 9.0));
      if (there <= 0.0) continue;
      vec2 p = ground - (t + 0.5 + (vec2(hash(t + 2.0), hash(t + 61.0)) - 0.5) * 0.9) * FLECK;
      float turn = hash(t + 31.0) * 6.2832;
      vec2 q = vec2(cos(turn) * p.x - sin(turn) * p.y, sin(turn) * p.x + cos(turn) * p.y);
      // A chip with corners, a little longer than wide, half of it to the light.
      float size = FLECK * (0.2 + 0.26 * hash(t + 23.0)) * there;
      float d = size - (abs(q.x) * 0.8 + abs(q.y) * 1.25);
      float lit = 0.5 + 0.3 * hash(t + 47.0) + 0.2 * sign(dot(p, LIGHT));
      color *= 1.0 - 0.5 * smoothstep(-1.6, 0.0, d) * inside * fine;
      color = mix(color, crystal(lit), clamp(d / unit + 0.5, 0.0, 1.0) * inside);
    }
  }

  // The ore: one body of shards across all its blocks, drawing back from the
  // stone as it goes.
  float body = ore(vAt);
  if (body > 0.0) {
    vec2 lean = vec2(ore(vAt + vec2(1.0, 0.0)) - ore(vAt - vec2(1.0, 0.0)), ore(vAt + vec2(0.0, 1.0)) - ore(vAt - vec2(0.0, 1.0))) * 0.5;
    float per = max(length(lean), 0.012);
    // The socket it lies in, and how far inside the crystal this is.
    color = mix(color, vec3(0.075, 0.05, 0.03), clamp((body - 0.30) / per / unit + 0.5, 0.0, 1.0));
    vec2 best;
    vec2 next;
    vec2 id;
    vec2 beside;
    shards(vAt + uOrigin * CELL, best, next, id, beside);
    // A ridge runs along each, one side to the light and one away from it, and
    // at the end of it a facet falls off.
    float turn = (hash(id + 23.0) - 0.5) * 0.5;
    float side = -best.x + best.y * turn;
    float ridge = smoothstep(-0.5 * unit, 0.5 * unit, side + SHARD * 0.12) * 2.0 - 1.0;
    float tip = smoothstep(-0.5 * unit, 0.5 * unit, -best.y - SHARD * 0.16 - abs(side) * 0.55);
    float shine = 0.37 - 0.17 * ridge + 0.22 * (hash(id + 31.0) - 0.5);
    shine = mix(shine, shine + 0.16, tip);
    // A few catch it full on.
    shine += step(0.84, hash(id + 47.0)) * 0.3 * (0.6 - 0.4 * ridge);
    float between = dot((best + next) * 0.5, normalize(next - best));
    float gap = 1.0 - smoothstep(0.35, 0.6 + unit, between);
    vec3 gem = crystal(clamp(shine, 0.0, 1.0)) * (1.0 - 0.5 * gap * fine);
    float into = (body - 0.42) / per;
    gem *= 1.0 - 0.3 * (1.0 - smoothstep(1.0, 2.5 + unit, into)) * (1.0 - dot(lean / per, -LIGHT)) * fine;
    // It is the bed that the nuggets lie in. Deposits glow.
    gem *= mix(vec3(0.36, 0.30, 0.24), vec3(0.62, 0.50, 0.34), smoothstep(0.55, 0.9, glow));
    color = mix(color, gem, clamp(into / unit + 0.5, 0.0, 1.0));
  }

  // The edge of it all: a cut face, and a line brightest where the light falls.
  float face = 1.0 - smoothstep(6.0 - unit * 0.5, 6.0 + unit * 0.5, inward);
  color = mix(color, color * (1.0 + 0.55 * lit) + 0.035 * max(lit, 0.0), face);
  color = mix(vec3(0.40, 0.40, 0.43) + 0.34 * max(lit, 0.0), color, smoothstep(1.7, 1.7 + unit, inward));
  float alpha = solid * uAlpha;
  finalColor = vec4(color * alpha, alpha);
}`;

let program: GlProgram | null = null;

/** How much light each grade of ore sheds, from none. */
const GLOW = [0, 0.16, 0.45, 1] as const;

/** Nuggets are drawn once in this many shapes, and shared. */
const SHAPES = 12;
const NUGGET = 17;
/** Share of the squares of four blocks whose ore is all one nugget. */
const LARGE = { 1: 0, 2: 0.3, 3: 0.85 } as const;
/** Small ones to a block of trace ore, at most. */
const CRUMBS = 3;

interface Nugget {
  x: number;
  y: number;
  size: number;
  shape: number;
}

/** Where the nuggets in a rock lie, by what stays the same as long as one is
 *  there: crumbs in a trace, one to a block in a vein, and in a deposit mostly
 *  one to a square of four. That one draws together as its blocks go, toward
 *  what is left of them, and is never swapped for others. */
function nuggetsIn({ ore, w, gx, gy }: RockGrid): Map<number, Nugget> {
  const out = new Map<number, Nugget>();
  for (let i = 0; i < ore.length; i++) {
    const grade = oreGrade(ore[i]!);
    if (grade === 0) continue;
    const column = i % w;
    const row = Math.floor(i / w);
    const put = (at: number, slot: number, x: number, y: number, stray: number, size: number) => {
      const rng = mulberry32((gx + (at % w)) * 7919 + (gy + Math.floor(at / w)) * 104_729 + slot * 31 + 1);
      out.set(at * 8 + slot, {
        x: x * ROCK_CELL + (rng() - 0.5) * stray,
        y: y * ROCK_CELL + (rng() - 0.5) * stray,
        size: size * (0.86 + 0.28 * rng()),
        shape: Math.floor(rng() * SHAPES),
      });
    };
    if (grade === 1) {
      // Fewer as it goes, not smaller.
      const count = Math.ceil(oreShare(ore[i]!) * CRUMBS);
      for (let n = 0; n < count; n++) put(i, n, column, row, 20, 0.46 - n * 0.09);
      continue;
    }
    const full = grade === 3 ? 1.12 : 0.92;
    const luck = mulberry32(((gx + column) >> 1) * 7919 + ((gy + row) >> 1) * 104_729 + grade)();
    if (luck >= LARGE[grade]) {
      put(i, 6, column, row, 8, full * (0.45 + 0.55 * oreShare(ore[i]!)));
      continue;
    }
    const first = i - ((gx + column) & 1) - ((gy + row) & 1) * w;
    const slot = 5 + Number(grade === 3) * 2;
    if (out.has(first * 8 + slot)) continue;
    let sum = 0;
    let x = 0;
    let y = 0;
    for (const j of [first, first + 1, first + w, first + w + 1]) {
      if (oreGrade(ore[j]!) !== grade) continue;
      const share = 0.3 + 0.7 * oreShare(ore[j]!);
      sum += share;
      x += share * (j % w);
      y += share * Math.floor(j / w);
    }
    put(first, slot, x / sum, y / sum, 6, full * 1.85 * Math.sqrt(sum / 4));
  }
  return out;
}

/** How fast what is drawn follows what is there, per second: the stone, which
 *  ships touch, sooner than the ore. */
const STONE_PACE = 16;
const ORE_PACE = 6;
const NUGGET_PACE = 5;
/** One that is going goes faster, so that it is gone when its block is. */
const LEAVING_PACE = 14;
/** Smaller than this, a nugget that is going is gone. */
const GONE = 0.04;

/** What the shader needs to know of each block. */
function describe({ fill, ore, w }: RockGrid, goal: Float32Array) {
  const n = fill.length;
  const deep = new Float32Array(n);
  const reach = (i: number, j: number, far: number) => {
    const d = (deep[j] ?? 0) + far;
    if (d < deep[i]!) deep[i] = d;
  };
  // How far it is to open space, in two sweeps.
  for (let i = 0; i < n; i++) {
    if (fill[i]! * 2 <= ROCK_FULL) continue;
    deep[i] = 99;
    reach(i, i - 1, 1);
    reach(i, i - w, 1);
    reach(i, i - w - 1, 1.41);
    reach(i, i - w + 1, 1.41);
  }
  for (let i = n - 1; i >= 0; i--) {
    if (deep[i] === 0) continue;
    reach(i, i + 1, 1);
    reach(i, i + w, 1);
    reach(i, i + w + 1, 1.41);
    reach(i, i + w - 1, 1.41);
  }
  for (let i = 0; i < n; i++) {
    let near = 0;
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) near += GLOW[oreGrade(ore[i + y * w + x] ?? 0)] * (x === 0 && y === 0 ? 4 : x === 0 || y === 0 ? 2 : 1);
    }
    const grade = oreGrade(ore[i]!);
    const share = oreShare(ore[i]!);
    goal[i * 4] = fill[i]! * (255 / ROCK_FULL);
    goal[i * 4 + 1] = grade === 0 ? 0 : (grade === 1 ? 0.05 + 0.19 * share : 0.3 + 0.7 * share) * 255;
    goal[i * 4 + 2] = (near / 16) * 255;
    goal[i * 4 + 3] = Math.min(255, deep[i]! * DEPTH_STEPS);
  }
}

export interface RockView {
  container: Container;
  /** Show its blocks as they are now. */
  refresh: () => void;
  /** Glide toward that. */
  tick: (dt: number) => void;
  setAlpha: (alpha: number) => void;
  destroy: () => void;
}

export function createRockView(grid: RockGrid): RockView {
  const { w, h } = grid;
  // What is drawn now, and what it is on its way to.
  const pixels = new Uint8Array(w * h * 2 * 4);
  const shown = new Float32Array(w * h * 4);
  const goal = new Float32Array(w * h * 4);
  const source = new BufferImageSource({ resource: pixels, width: w, height: h * 2, format: "rgba8unorm", alphaMode: "no-premultiply-alpha", scaleMode: "linear" });
  const width = (w - 1) * ROCK_CELL;
  const height = (h - 1) * ROCK_CELL;
  const geometry = new MeshGeometry({
    positions: new Float32Array([0, 0, width, 0, width, height, 0, height]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });
  const look = new UniformGroup({
    uSize: { value: new Float32Array([w, h]), type: "vec2<f32>" },
    // In blocks. Small numbers, so that a phone's graphics card can still tell them apart.
    uOrigin: { value: new Float32Array([((grid.gx % 500) + 500) % 500, ((grid.gy % 500) + 500) % 500]), type: "vec2<f32>" },
    uAlpha: { value: 1, type: "f32" },
  });
  program ??= GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: "rock", preferredFragmentPrecision: "highp" });
  const shader = new Shader({ glProgram: program, resources: { uRock: source, uRockSampler: source.style, look } });
  const mesh = new Mesh<MeshGeometry, Shader>({ geometry, shader, texture: Texture.WHITE });
  const gems = new Container();
  const nuggets = new Map<number, { sprite: Sprite; size: number; goal: Nugget }>();
  let moving = false;
  const container = new Container({ label: "rock", zIndex: -1 });
  container.position.set(grid.gx * ROCK_CELL, grid.gy * ROCK_CELL);
  container.addChild(mesh, gems);

  function refresh() {
    describe(grid, goal);
    const wanted = nuggetsIn(grid);
    for (const [key, n] of nuggets) if (!wanted.has(key)) n.goal = { ...n.goal, size: 0 };
    for (const [key, to] of wanted) {
      const known = nuggets.get(key);
      if (known) {
        known.goal = to;
        continue;
      }
      const sprite = new Sprite();
      showBaked(sprite, `nugget ${to.shape}`, () => {
        const g = new Graphics();
        drawGem(g, 0, 0, NUGGET, mulberry32(to.shape * 977 + 5));
        return g;
      });
      sprite.position.set(to.x, to.y);
      sprite.scale.set(0);
      gems.addChild(sprite);
      nuggets.set(key, { sprite, size: 0, goal: to });
    }
    moving = true;
  }

  function tick(dt: number) {
    if (!moving) return;
    moving = false;
    const stone = 1 - Math.exp(-dt * STONE_PACE);
    const ore = 1 - Math.exp(-dt * ORE_PACE);
    for (let i = 0; i < goal.length; i++) {
      const gap = goal[i]! - shown[i]!;
      if (gap === 0) continue;
      const channel = i & 3;
      if (Math.abs(gap) < 1) shown[i] = goal[i]!;
      else {
        shown[i]! += gap * (channel === 1 || channel === 2 ? ore : stone);
        moving = true;
      }
      pixels[i] = shown[i]!;
    }
    source.update();
    const staying = 1 - Math.exp(-dt * NUGGET_PACE);
    const leaving = 1 - Math.exp(-dt * LEAVING_PACE);
    for (const [key, n] of nuggets) {
      const { sprite, goal: to } = n;
      const pace = to.size === 0 ? leaving : staying;
      n.size += (to.size - n.size) * pace;
      if (to.size === 0 && n.size < GONE) {
        sprite.destroy();
        nuggets.delete(key);
        continue;
      }
      if (Math.abs(to.size - n.size) > 0.003 || Math.abs(to.x - sprite.x) + Math.abs(to.y - sprite.y) > 0.1) moving = true;
      sprite.scale.set(n.size);
      sprite.x += (to.x - sprite.x) * pace;
      sprite.y += (to.y - sprite.y) * pace;
    }
  }

  // As it is from the start, and how it is laid in slabs, which stays.
  refresh();
  tick(Infinity);
  for (let i = 0; i < w * h; i++) {
    const great = (at: number) => Math.floor(at / 4) * 4 + 1;
    const x = great(grid.gx + (i % w)) - grid.gx;
    const y = great(grid.gy + Math.floor(i / w)) - grid.gy;
    const deep = x >= 0 && y >= 0 && x < w && y < h ? goal[(y * w + x) * 4 + 3]! / DEPTH_STEPS : 0;
    const luck = mulberry32((grid.gx + x) * 7919 + (grid.gy + y) * 104_729 + 3)();
    pixels[(w * h + i) * 4] = deep > 4.2 && luck < 0.5 ? 255 : 0;
  }

  return {
    container,
    refresh,
    tick,
    setAlpha(alpha) {
      look.uniforms.uAlpha = alpha;
      gems.alpha = alpha;
    },
    destroy() {
      container.removeFromParent();
      gems.destroy({ children: true });
      mesh.destroy();
      geometry.destroy();
      shader.destroy();
      source.destroy();
      container.destroy();
    },
  };
}
