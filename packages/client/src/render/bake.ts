import { type Container, Rectangle, type Renderer as PixiRenderer, Sprite, type Texture } from "pixi.js";
import { WHOLE } from "./destroy.js";

/** Texture texels per world unit for ships and drones: max camera zoom (1.6)
 *  times the max render resolution (2), rounded up. */
const DETAIL = 4;

interface BakedTexture {
  texture: Texture;
  /** Sprite anchor that puts the source's local origin at the sprite's position. */
  anchorX: number;
  anchorY: number;
}

let pixi: PixiRenderer | null = null;
const baked = new Map<string, BakedTexture>();

/** Has to come before anything is baked. */
export function setBakeRenderer(renderer: PixiRenderer) {
  pixi = renderer;
}

function nextPow2(n: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(1, n)));
}

/**
 * Render `source` (local origin = rotation pivot) into a mipmapped texture
 * once. The frame is padded and sized to power-of-two texels so mipmaps
 * work everywhere: a swarm drawn zoomed out minifies these several times,
 * and without mipmaps the thin strokes shimmer as units turn.
 */
function bake(source: Container, resolution: number): BakedTexture {
  if (!pixi) throw new Error("setBakeRenderer first");
  const b = source.getLocalBounds();
  const x0 = Math.floor(b.minX) - 1;
  const y0 = Math.floor(b.minY) - 1;
  const w = nextPow2((Math.ceil(b.maxX) + 1 - x0) * resolution) / resolution;
  const h = nextPow2((Math.ceil(b.maxY) + 1 - y0) * resolution) / resolution;
  const texture = pixi.generateTexture({
    target: source,
    frame: new Rectangle(x0, y0, w, h),
    resolution,
    antialias: true,
    textureSourceOptions: { autoGenerateMipmaps: true },
  });
  source.destroy(WHOLE);
  return { texture, anchorX: -x0 / w, anchorY: -y0 / h };
}

/** Show the drawing named `key` on `sprite`, drawing it the first time only. */
export function showBaked(sprite: Sprite, key: string, draw: () => Container, resolution = DETAIL) {
  let b = baked.get(key);
  if (!b) baked.set(key, (b = bake(draw(), resolution)));
  sprite.texture = b.texture;
  sprite.anchor.set(b.anchorX, b.anchorY);
}

/**
 * A drawing as one sprite. Drawing the vectors live cost Pixi a transform
 * update and a vertex repack per Graphics per frame, several per unit or
 * module, which was most of the frame in a big fight.
 */
export function bakedSprite(key: string, draw: () => Container, resolution = DETAIL): Sprite {
  const sprite = new Sprite();
  showBaked(sprite, key, draw, resolution);
  return sprite;
}
