import { BufferImageSource, Container, GlProgram, Mesh, MeshGeometry, Shader, Texture, UniformGroup } from "pixi.js";
import { ROCK_CELL, ROCK_FULL, type RockGrid, oreGrade, oreShare } from "@openspace/shared";
import { mulberry32 } from "./random.js";

/**
 * Quarried stone and cut crystal. A rock is one rectangle with its blocks as a
 * small texture (see `describe`), and everything else is worked out per pixel:
 * square slabs lit from the top left, and ore as a block of its own: a panel
 * sunk into the stone with gold set in it, more and larger the richer it is.
 * Nothing lies on top of a rock or reaches past a block.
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
// In its upper half: left of the block, left of its ore, ore nearby, and how deep inside it lies.
// In the lower: whether it is part of a slab of sixteen, the grade of its ore, and which ore it or its neighbor is.
uniform sampler2D uRock;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uAlpha;

const float CELL = ${ROCK_CELL}.0;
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

// Where a vein or a deposit lies: one bed across all its blocks, with the
// square shoulders of the rock itself.
float lode(ivec2 at) {
  ivec2 c = clamp(at, ivec2(0), ivec2(uSize) - 1);
  return step(0.5, texelFetch(uRock, c + ivec2(0, int(uSize.y)), 0).g) * smoothstep(0.0, 0.12, texelFetch(uRock, c, 0).g);
}
float bed(vec2 p) {
  vec2 q = p / CELL;
  ivec2 a = ivec2(floor(q));
  vec2 t = clamp((fract(q) - 0.5) * 2.3 + 0.5, 0.0, 1.0);
  return mix(mix(lode(a), lode(a + ivec2(1, 0)), t.x), mix(lode(a + ivec2(0, 1)), lode(a + ivec2(1, 1)), t.x), t.y);
}

vec4 soft(vec2 p) { return texture(uRock, (p / CELL + 0.5) / vec2(uSize.x, uSize.y * 2.0)); }

// In blocks, from the open.
float depth(vec2 p) { return soft(p).a * 255.0 / ${DEPTH_STEPS}.0; }

// From shadow to light.
vec3 stone(float t) { return mix(vec3(0.085, 0.085, 0.105), vec3(0.50, 0.50, 0.535), t); }
// Each ore from its darkest to where the light glints off it: gold, jade,
// cobalt, ruby, iron.
const vec3 ORE[20] = vec3[20](
  vec3(0.123, 0.076, 0.018), vec3(0.448, 0.289, 0.092), vec3(0.953, 0.745, 0.486), vec3(0.987, 0.929, 0.856),
  vec3(0.066, 0.093, 0.047), vec3(0.266, 0.374, 0.186), vec3(0.498, 0.647, 0.388), vec3(0.859, 0.901, 0.829),
  vec3(0.043, 0.073, 0.097), vec3(0.173, 0.293, 0.387), vec3(0.431, 0.580, 0.698), vec3(0.841, 0.883, 0.915),
  vec3(0.122, 0.018, 0.041), vec3(0.489, 0.071, 0.165), vec3(0.847, 0.392, 0.494), vec3(0.957, 0.830, 0.858),
  vec3(0.046, 0.094, 0.086), vec3(0.185, 0.375, 0.345), vec3(0.706, 0.831, 0.812), vec3(0.918, 0.953, 0.947)
);
vec3 crystal(float t, int ore) {
  vec3 c = mix(ORE[ore * 4], ORE[ore * 4 + 1], smoothstep(0.0, 0.35, t));
  c = mix(c, ORE[ore * 4 + 2], smoothstep(0.35, 0.65, t));
  return mix(c, ORE[ore * 4 + 3], smoothstep(0.65, 1.0, t));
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
  int ore = int(texelFetch(uRock, ivec2(cell + vec2(0.0, uSize.y)), 0).b * 5.0 + 0.5);
  vec3 ours = ORE[ore * 4 + 2];
  color += ours * 1.07 * glow * 0.17;

  // Ore is the block itself, with gold set in it: a few chips in the stone
  // for a trace, nuggets in a dark bed for a vein, and a deposit nearly all
  // gold. Dug out, the pieces go one at a time. None changes size, and
  // nothing reaches past its block.
  float body = bed(vAt);
  if (body > 0.0) {
    vec2 lean = vec2(bed(vAt + vec2(1.0, 0.0)) - bed(vAt - vec2(1.0, 0.0)), bed(vAt + vec2(0.0, 1.0)) - bed(vAt - vec2(0.0, 1.0))) * 0.5;
    float per = max(length(lean), 0.012);
    float into = (body - 0.58) / per;
    vec3 dark = mix(vec3(0.045) + ours * 0.07, vec3(0.02) + ours * 0.17, smoothstep(0.5, 0.9, glow));
    // Sunk a little: its walls are in shadow under the light and lit across from it.
    dark *= 1.0 + (1.0 - smoothstep(1.2, 2.6 + unit, into)) * dot(lean / per, LIGHT) * 0.4 * fine;
    color = mix(color, dark, clamp(into / unit + 0.5, 0.0, 1.0));
  }
  float grade = floor(texelFetch(uRock, ivec2(cell + vec2(0.0, uSize.y)), 0).g * 3.0 + 0.5);
  float share = texelFetch(uRock, ivec2(cell), 0).g;
  if (grade > 0.5 && share > 0.0) {
    float here = smoothstep(0.0, 0.12, share);
    vec2 p = vAt - cell * CELL;
    // Two to a side, and this large.
    float pitch = 12.5;
    float big = grade < 1.5 ? 0.22 : grade < 2.5 ? 0.42 : 0.64;
    float first = floor(hash(world + 3.0) * 4.0);
    vec2 slot = clamp(floor(p / pitch + 1.0), 0.0, 1.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 t = slot + vec2(x, y);
      if (t.x < 0.0 || t.y < 0.0 || t.x > 1.0 || t.y > 1.0) continue;
      vec2 key = world * 7.0 + t;
      // Each has its turn to go, at a share of the ore that it never rests
      // on. A trace has three at most.
      float turnOf = mod(t.x + t.y * 2.0 + first, 4.0);
      float goes = turnOf < 0.5 ? 0.0 : turnOf < 1.5 ? 0.3 : turnOf < 2.5 ? (grade < 1.5 ? 0.7 : 0.5) : grade < 1.5 ? 2.0 : 0.9;
      float there = smoothstep(goes, goes + 0.06, share) * here;
      if (there <= 0.0) continue;
      vec2 stray = (vec2(hash(key + 2.0), hash(key + 61.0)) - 0.5) * (grade < 1.5 ? 0.9 : 0.45);
      vec2 middle_ = (t - 0.5 + stray) * pitch;
      // No larger than fits in its block.
      float size = min(pitch * big * (0.7 + 0.5 * hash(key + 23.0)), CELL * 0.5 - 0.6 - max(abs(middle_.x), abs(middle_.y)));
      vec2 from = p - middle_;
      float turn = hash(key + 31.0) * 6.2832;
      vec2 q = abs(vec2(cos(turn) * from.x - sin(turn) * from.y, sin(turn) * from.x + cos(turn) * from.y));
      float d = size - max(max(q.x, q.y * 1.25), (q.x + q.y) * 0.78);
      // Cut faces around a point, each lit by the way it leans.
      vec2 o = from - (vec2(hash(key + 41.0), hash(key + 43.0)) - 0.5) * size * 0.6;
      float sides = 4.0 + floor(hash(key + 53.0) * 3.0);
      float k = floor((atan(o.y, o.x) + turn) / 6.2832 * sides + 0.5);
      float leans = k / sides * 6.2832 - turn;
      float lit = 0.52 + 0.36 * dot(vec2(cos(leans), sin(leans)), LIGHT) + 0.16 * (hash(key + mod(k, sides) * 7.0 + 59.0) - 0.5);
      // Worn bright along its edge where the light falls.
      lit += 0.25 * (1.0 - smoothstep(0.5, 1.1 + unit, d)) * max(dot(normalize(from + 0.001), LIGHT), 0.0) * fine;
      color *= 1.0 - 0.6 * smoothstep(-1.5, 0.0, d) * there * fine;
      color = mix(color, crystal(clamp(lit, 0.0, 1.0), ore), clamp(d / unit + 0.5, 0.0, 1.0) * there);
    }
    // From far off the pieces are too small to see: the block is as gold as it is rich.
    color = mix(color, crystal(0.62, ore), (1.0 - fine) * here * (0.3 + 0.7 * share) * (grade < 1.5 ? 0.2 : grade < 2.5 ? 0.45 : 0.8));
  }

  // The edge of it all: a cut face, and a line brightest where the light falls.
  float face = 1.0 - smoothstep(6.0 - unit * 0.5, 6.0 + unit * 0.5, inward);
  color = mix(color, color * (1.0 + 0.55 * lit) + 0.035 * max(lit, 0.0), face);
  color = mix(vec3(0.40, 0.40, 0.43) + 0.34 * max(lit, 0.0), color, smoothstep(1.7, 1.7 + unit, inward));
  float alpha = solid * uAlpha;
  finalColor = vec4(color * alpha, alpha);
}`;

let program: GlProgram | null = null;

/** Which ore a block is, as the shader reads it: fifths of a byte. */
const ORE_STEP = 51;

/** How much light each grade of ore sheds, from none. */
const GLOW = [0, 0.16, 0.45, 1] as const;

/** How fast what is drawn follows what is there, per second: the stone, which
 *  ships touch, sooner than the ore. */
const STONE_PACE = 16;
const ORE_PACE = 6;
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
    goal[i * 4] = fill[i]! * (255 / ROCK_FULL);
    goal[i * 4 + 1] = oreShare(ore[i]!) * 255;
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
  let moving = false;
  const container = new Container({ label: "rock", zIndex: -1 });
  container.position.set(grid.gx * ROCK_CELL, grid.gy * ROCK_CELL);
  container.addChild(mesh);

  function refresh() {
    describe(grid, goal);
    // Its grade and which ore it is stay with a block, so that the last of it
    // can fade. The stone beside it is lit in its color.
    const lower = w * h;
    for (let i = 0; i < grid.ore.length; i++) {
      const grade = oreGrade(grid.ore[i]!);
      if (grade === 0) continue;
      pixels[(lower + i) * 4 + 1] = grade * 85;
      pixels[(lower + i) * 4 + 2] = grid.kind[i]! * ORE_STEP;
    }
    for (let i = 0; i < grid.ore.length; i++) {
      if (pixels[(lower + i) * 4 + 1] !== 0) continue;
      for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) {
        if (!grid.ore[j]) continue;
        pixels[(lower + i) * 4 + 2] = grid.kind[j]! * ORE_STEP;
        break;
      }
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
    },
    destroy() {
      container.removeFromParent();
      mesh.destroy();
      geometry.destroy();
      shader.destroy();
      source.destroy();
      container.destroy();
    },
  };
}
