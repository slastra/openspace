import { type Container, Particle, ParticleContainer, Rectangle, Texture } from "pixi.js";
import { lighten } from "./colors.js";
import { VAGUE } from "./palette.js";

/** One thing thrown off by an effect: it drifts, slows, fades and is gone. */
export interface Mote {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  /** Seconds it lasts. */
  life: number;
  /** Radius at the start and at the end. */
  size: number;
  endSize?: number;
  color: number;
  alpha?: number;
  /** Share of its speed lost per second, roughly. */
  drag?: number;
  /** A line along its flight, this many times longer than it is wide. */
  stretch?: number;
}

/** A big fight stays under this; past it new motes are dropped. */
const MAX_MOTES = 1400;
const CELL = 64;

let shapes: { glow: Texture; streak: Texture } | null = null;

/** A soft dot and a soft line on one texture, so everything is one batch. */
function lightShapes() {
  if (shapes) return shapes;
  const canvas = document.createElement("canvas");
  canvas.width = CELL * 2;
  canvas.height = CELL;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(CELL * 2, CELL);
  const put = (x: number, y: number, a: number) => {
    const i = (y * CELL * 2 + x) * 4;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
    image.data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, a)));
  };
  const at = (i: number) => (i + 0.5 - CELL / 2) / (CELL / 2 - 1);
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const u = at(x);
      const v = at(y);
      const d = Math.min(1, Math.hypot(u, v));
      // A hot middle in a wide, soft falloff.
      put(x, y, 0.55 * (1 - d) ** 2 + 0.6 * Math.exp(-((d / 0.22) ** 2)) * (1 - d));
      const along = Math.max(0, 1 - Math.abs(u) ** 3);
      put(x + CELL, y, along * (0.35 * Math.max(0, 1 - Math.abs(v)) ** 2 + 0.9 * Math.exp(-((v / 0.2) ** 2))));
    }
  }
  ctx.putImageData(image, 0, 0);
  const { source } = Texture.from(canvas);
  shapes = {
    glow: new Texture({ source, frame: new Rectangle(0, 0, CELL, CELL) }),
    streak: new Texture({ source, frame: new Rectangle(CELL, 0, CELL, CELL) }),
  };
  return shapes;
}

/** Quads rewritten from scratch every frame. */
class Batch {
  private readonly pool: Particle[] = [];
  private used = 0;
  readonly container: ParticleContainer;

  constructor(label: string, blendMode: "add" | "normal") {
    this.container = new ParticleContainer({
      label,
      blendMode,
      dynamicProperties: { position: true, rotation: true, vertex: true, uvs: true, color: true },
    });
    this.container.eventMode = "none";
  }

  quad(texture: Texture, x: number, y: number, w: number, h: number, rotation: number, color: number, alpha: number) {
    let p = this.pool[this.used];
    if (!p) this.pool.push((p = new Particle({ texture, anchorX: 0.5, anchorY: 0.5 })));
    this.used++;
    p.texture = texture;
    p.x = x;
    p.y = y;
    p.scaleX = w / CELL;
    p.scaleY = h / CELL;
    p.rotation = rotation;
    p.tint = color;
    p.alpha = Math.min(1, alpha);
  }

  flush() {
    const shown = this.container.particleChildren;
    for (let i = shown.length; i < this.used; i++) shown.push(this.pool[i]!);
    shown.length = this.used;
    this.container.update();
    this.used = 0;
  }
}

/**
 * All the light in the world: glows on reactors, engines and shots, and the
 * sparks, embers and smoke that effects throw off. Two draw calls however
 * much is going on.
 *
 * `light` and `streak` last one frame, for things that are drawn anew each
 * time. `emit` and what is built on it live on by themselves.
 */
export class Fx {
  private readonly lights = new Batch("lights", "add");
  private readonly smokes = new Batch("smoke", "normal");
  private motes: (Mote & { age: number; smoke: boolean })[] = [];

  /** Smoke and light, in the order they go over the ships. */
  readonly layers: readonly Container[];

  constructor(parent: Container) {
    this.layers = [this.smokes.container, this.lights.container];
    parent.addChild(...this.layers);
  }

  light(x: number, y: number, radius: number, color: number, alpha: number) {
    if (alpha > 0.01) this.lights.quad(lightShapes().glow, x, y, radius * 2, radius * 2, 0, color, alpha);
  }

  /** A line of light centered on (x, y). */
  streak(x: number, y: number, angle: number, length: number, width: number, color: number, alpha: number) {
    if (alpha > 0.01) this.lights.quad(lightShapes().streak, x, y, length, width, angle, color, alpha);
  }

  emit(mote: Mote, smoke = false) {
    if (this.motes.length < MAX_MOTES) this.motes.push({ ...mote, age: 0, smoke });
  }

  /** Bright lines flying apart, or along `towards` within `spread`. */
  sparks(x: number, y: number, count: number, color: number, speed: number, towards?: number, spread = Math.PI) {
    for (let i = 0; i < count; i++) {
      const a = towards === undefined ? Math.random() * Math.PI * 2 : towards + (Math.random() * 2 - 1) * spread;
      const v = speed * (0.35 + 0.65 * Math.random());
      this.emit({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.18 + 0.3 * Math.random(),
        size: 1.6,
        endSize: 0.6,
        color: Math.random() < 0.4 ? lighten(color, 0.6) : color,
        drag: 3,
        stretch: 5,
      });
    }
  }

  /** Puffs of `size` that swell and thin out. */
  smoke(x: number, y: number, count: number, size: number, drift = 18) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = drift * Math.random();
      this.emit(
        {
          x: x + Math.cos(a) * size * 0.4 * Math.random(),
          y: y + Math.sin(a) * size * 0.4 * Math.random(),
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: 0.7 + 0.8 * Math.random(),
          size: size * (0.5 + 0.3 * Math.random()),
          endSize: size * (1.2 + 0.6 * Math.random()),
          color: Math.random() < 0.5 ? VAGUE.visual : 0x4a4a54,
          alpha: 0.45,
          drag: 1.5,
        },
        true,
      );
    }
  }

  /** A gun going off at (x, y). */
  muzzle(x: number, y: number, angle: number, size: number, color: number) {
    this.emit({ x, y, life: 0.09, size: size * 1.6, endSize: size * 0.6, color: lighten(color, 0.4), alpha: 0.9 });
    const reach = size * 1.1;
    this.emit({
      x: x + Math.cos(angle) * reach,
      y: y + Math.sin(angle) * reach,
      vx: Math.cos(angle) * 30,
      vy: Math.sin(angle) * 30,
      life: 0.08,
      size: size * 0.45,
      color: 0xffffff,
      stretch: 5,
    });
  }

  /** Something blowing up: a flash, embers, and smoke once it is big. */
  blast(x: number, y: number, radius: number, color: number) {
    const r = Math.max(12, radius);
    this.emit({ x, y, life: 0.12, size: r * 0.9, endSize: r * 0.5, color: 0xffffff, alpha: 0.9 });
    this.emit({ x, y, life: 0.45, size: r * 1.5, endSize: r * 0.7, color: lighten(color, 0.15), alpha: 0.75 });
    const n = Math.round(5 + Math.min(18, r * 0.25));
    this.sparks(x, y, n, VAGUE.amber, 90 + r * 3.2);
    this.sparks(x, y, Math.round(n / 2), color, 70 + r * 2.4);
    // Embers that hang around.
    for (let i = 0; i < n / 2; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (20 + r) * Math.random();
      this.emit({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.5 + 0.7 * Math.random(),
        size: 2.6,
        endSize: 0.8,
        color: Math.random() < 0.6 ? VAGUE.amber : VAGUE.salmon,
        drag: 1.2,
      });
    }
    if (r > 20) this.smoke(x, y, Math.min(9, Math.round(r / 9)), Math.min(34, r * 0.55), r * 0.7);
  }

  /** Move what is flying and hand the frame's lights to the GPU. */
  update(dt: number) {
    const { glow, streak } = lightShapes();
    let kept = 0;
    for (const m of this.motes) {
      m.age += dt;
      if (m.age >= m.life) continue;
      this.motes[kept++] = m;
      const slow = Math.exp(-(m.drag ?? 0) * dt);
      m.vx = (m.vx ?? 0) * slow;
      m.vy = (m.vy ?? 0) * slow;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      const t = m.age / m.life;
      const size = 2 * (m.size + ((m.endSize ?? m.size) - m.size) * t);
      const alpha = (m.alpha ?? 1) * (1 - t);
      const batch = m.smoke ? this.smokes : this.lights;
      if (m.stretch) {
        const length = size * m.stretch * (1.2 - t);
        batch.quad(streak, m.x, m.y, length, size * 1.6, Math.atan2(m.vy, m.vx), m.color, alpha);
      } else {
        batch.quad(glow, m.x, m.y, size, size, 0, m.color, m.smoke ? alpha * Math.min(1, t * 6) : alpha);
      }
    }
    this.motes.length = kept;
    this.lights.flush();
    this.smokes.flush();
  }
}
