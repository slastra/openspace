import { BufferImageSource, Container, GlProgram, Mesh, MeshGeometry, Shader, Sprite, Texture, UniformGroup, Graphics } from "pixi.js";
import { ROCK_CELL, ROCK_FULL, type RockGrid } from "@openspace/shared";
import { showBaked } from "./bake.js";
import { drawGem } from "./minerals.js";
import { mulberry32 } from "./random.js";

/**
 * A rock is one rectangle with its blocks as a small texture: red is what is
 * left of a block, green what is left of its ore, blue whether there is any.
 * The graphics card reads between the blocks just as the collisions do
 * (`RockGrid.at`), so the edge drawn is the edge there is, and a block dug
 * away costs no more than sending that texture again.
 */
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
uniform sampler2D uRock;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uAlpha;

const float CELL = ${ROCK_CELL}.0;
const vec3 LINE = vec3(0.663, 0.663, 0.690);
const vec3 EDGE = vec3(0.155, 0.155, 0.180);
const vec3 DARK = vec3(0.225, 0.225, 0.252);
const vec3 MID = vec3(0.305, 0.305, 0.335);
const vec3 BODY = vec3(0.392, 0.392, 0.420);
const vec3 PIT = vec3(0.318, 0.318, 0.345);
const vec3 FLOOR = vec3(0.360, 0.360, 0.388);
const vec3 BED = vec3(0.265, 0.172, 0.125);
const vec3 SEAM = vec3(0.910, 0.710, 0.537);
// Toward the light: top left.
const vec2 LIGHT = vec2(-0.6, -0.8);

vec4 rock(vec2 p) { return texture(uRock, (p / CELL + 0.5) / uSize); }

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x * 17.0);
}

// The mean of a ring: how far inside the rock a point is.
vec4 ring(vec2 p, float r) {
  float d = r * 0.7071;
  return (rock(p + vec2(r, 0.0)) + rock(p - vec2(r, 0.0)) + rock(p + vec2(0.0, r)) + rock(p - vec2(0.0, r))
    + rock(p + vec2(d, d)) + rock(p - vec2(d, d)) + rock(p + vec2(d, -d)) + rock(p - vec2(d, -d))) * 0.125;
}

float edge(float at, float v) {
  float w = fwidth(v) * 0.75 + 0.0001;
  return smoothstep(at - w, at + w, v);
}

void main() {
  // A little of what is around it rounds off the corners between blocks.
  vec4 here = (rock(vAt + vec2(9.0, 9.0)) + rock(vAt + vec2(-9.0, 9.0)) + rock(vAt + vec2(9.0, -9.0)) + rock(vAt - vec2(9.0, 9.0))) * 0.25;
  float unit = fwidth(vAt.x) + fwidth(vAt.y);
  float soft = fwidth(here.r) + 0.0001;
  float solid = clamp((here.r - 0.5) / soft + 0.5, 0.0, 1.0);

  vec4 near = ring(vAt, 13.0);
  float deep = (near.r + ring(vAt + LIGHT * 7.0, 27.0).r + ring(vAt + LIGHT * 12.0, 44.0).r) / 3.0;

  // Craters, one to a square of ground at most, in the flat of the rock.
  vec2 ground = vAt + uOrigin;
  vec3 top = BODY;
  for (int layer = 0; layer < 2; layer++) {
    float span = layer == 0 ? 190.0 : 84.0;
    vec2 tile = floor(ground / span);
    float luck = hash(tile + float(layer) * 31.0);
    if (luck > 0.55) continue;
    float r = span * (0.1 + 0.17 * hash(tile + 7.7));
    vec2 middle = (tile + 0.5 + (vec2(hash(tile + 3.1), hash(tile + 5.3)) - 0.5) * 0.4) * span;
    vec2 d = ground - middle;
    top = mix(top, PIT, 1.0 - smoothstep(r - unit, r, length(d)));
    top = mix(top, FLOOR, 1.0 - smoothstep(r * 0.86 - unit, r * 0.86, length(d + LIGHT * r * 0.13)));
  }

  vec3 color = EDGE;
  color = mix(color, DARK, edge(0.66, deep));
  color = mix(color, MID, edge(0.79, deep));
  color = mix(color, top, edge(0.91, deep));

  // Ore: a dark bed with a bright seam around it.
  float ore = (here.b * 2.0 + near.b * 3.0) / 5.0;
  float slope = fwidth(ore) + 0.0001;
  color = mix(color, SEAM, 0.16 * smoothstep(0.02, 0.36, ore));
  color = mix(color, BED, edge(0.38, ore));
  color = mix(color, SEAM, clamp(1.5 - abs(ore - 0.38) / slope * unit * 0.45, 0.0, 1.0) * 0.9 * step(0.001, ore));

  // The line around all of it.
  float inward = (here.r - 0.5) / soft * unit * 0.5;
  color = mix(LINE, color, smoothstep(1.6, 1.6 + unit, inward));
  float alpha = solid * uAlpha;
  finalColor = vec4(color * alpha, alpha);
}`;

let program: GlProgram | null = null;

/** Crystals are drawn once in a few shapes, and shared. */
const GEMS = 7;
const GEM_SIZE = 12;

export interface RockView {
  container: Container;
  /** Show its blocks as they are now. */
  refresh: () => void;
  setAlpha: (alpha: number) => void;
  destroy: () => void;
}

export function createRockView(grid: RockGrid): RockView {
  const { w, h } = grid;
  const pixels = new Uint8Array(w * h * 4);
  const source = new BufferImageSource({ resource: pixels, width: w, height: h, format: "rgba8unorm", alphaMode: "no-premultiply-alpha", scaleMode: "linear" });
  const width = (w - 1) * ROCK_CELL;
  const height = (h - 1) * ROCK_CELL;
  const geometry = new MeshGeometry({
    positions: new Float32Array([0, 0, width, 0, width, height, 0, height]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });
  const look = new UniformGroup({
    uSize: { value: new Float32Array([w, h]), type: "vec2<f32>" },
    // Small numbers, so that a phone's graphics card can still tell them apart.
    uOrigin: { value: new Float32Array([(((grid.gx % 500) + 500) % 500) * ROCK_CELL, (((grid.gy % 500) + 500) % 500) * ROCK_CELL]), type: "vec2<f32>" },
    uAlpha: { value: 1, type: "f32" },
  });
  program ??= GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: "rock", preferredFragmentPrecision: "highp" });
  const shader = new Shader({ glProgram: program, resources: { uRock: source, uRockSampler: source.style, look } });
  const mesh = new Mesh<MeshGeometry, Shader>({ geometry, shader, texture: Texture.WHITE });
  const gems = new Container();
  const byBlock = new Map<number, Sprite>();
  const container = new Container({ label: "rock", zIndex: -1 });
  container.position.set(grid.gx * ROCK_CELL, grid.gy * ROCK_CELL);
  container.addChild(mesh, gems);

  function refresh() {
    for (let i = 0; i < grid.fill.length; i++) {
      const ore = grid.ore[i]!;
      pixels[i * 4] = grid.fill[i]! * 17;
      pixels[i * 4 + 1] = ore * 17;
      pixels[i * 4 + 2] = ore > 0 ? 255 : 0;
      pixels[i * 4 + 3] = 255;
      let gem = byBlock.get(i);
      if (ore === 0) {
        if (!gem) continue;
        gem.destroy();
        byBlock.delete(i);
        continue;
      }
      if (!gem) {
        const rng = mulberry32((grid.gx + (i % w)) * 7919 + (grid.gy + Math.floor(i / w)) * 104_729);
        gem = new Sprite();
        const shape = Math.floor(rng() * GEMS);
        showBaked(gem, `gem ${shape}`, () => {
          const g = new Graphics();
          drawGem(g, 0, 0, GEM_SIZE, mulberry32(shape * 977 + 5));
          return g;
        });
        gem.position.set((i % w) * ROCK_CELL + (rng() - 0.5) * 14, Math.floor(i / w) * ROCK_CELL + (rng() - 0.5) * 14);
        gem.rotation = rng() * Math.PI * 2;
        gem.label = String(0.75 + rng() * 0.5);
        gems.addChild(gem);
        byBlock.set(i, gem);
      }
      // They shrink as the ore goes.
      gem.scale.set(Number(gem.label) * (0.45 + 0.55 * (ore / ROCK_FULL)));
    }
    source.update();
  }
  refresh();

  return {
    container,
    refresh,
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
