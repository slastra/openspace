import { asteroidRadius } from "@openspace/shared";
import type { Fx } from "../render/fx.js";
import { Renderer } from "../render/renderer.js";
import { AsteroidView, asteroidSeed, createAsteroidView } from "../render/asteroids.js";
import { AsteroidSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

/**
 * Client-side mirror of a server Asteroid. Static — no interpolation
 * needed; position is set once on add and never changes server-side.
 * Visible state is just hp, which drives the damage bar and the rock's size:
 * it shrinks as it is mined (`asteroidRadius`, same as the server collider).
 */
export class Asteroid {
  readonly id: string;
  readonly view: AsteroidView;
  /** A chunk of the derelict: ships fly over it. */
  readonly salvage: boolean;
  /** Radius when fresh; what the view was built at. */
  readonly fullRadius: number;
  /** Current radius, shrinking with hp. */
  radius: number;
  hp: number;
  maxHp: number;
  /** Seconds since spawn; drives the fade-in. */
  private age = 0;

  constructor(snap: AsteroidSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.salvage = snap.salvage;
    this.fullRadius = snap.radius;
    this.radius = asteroidRadius(snap.radius, snap.hp, snap.maxHp);
    this.view = createAsteroidView(snap.radius, asteroidSeed(snap.id), snap.salvage);
    this.view.container.x = snap.x;
    this.view.container.y = snap.y;
    // Start invisible and small; tick() ramps both up over FADE_IN.
    this.view.container.alpha = 0;
    this.view.container.scale.set(0.7);
    this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    // Asteroids sit at the very back of the entity layer so ships and units
    // visibly read on top of them.
    renderer.entities.addChildAt(this.view.container, 0);

    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
  }

  applyServerUpdate(snap: AsteroidSnapshot) {
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.radius = asteroidRadius(this.fullRadius, this.hp, this.maxHp);
    this.view.setHp(this.maxHp > 0 ? this.hp / this.maxHp : 0);
  }

  /** Per-frame: advance the spawn-in fade. No-op once at full opacity. */
  tick(dt: number, fx: Fx) {
    if (Math.random() < dt * GLINTS_PER_SECOND) this.view.glint(fx);
    if (this.age >= FADE_IN_SECONDS) return;
    this.age = Math.min(FADE_IN_SECONDS, this.age + dt);
    const t = this.age / FADE_IN_SECONDS;
    // Ease-out so the asteroid arrives gently rather than snapping in.
    const eased = 1 - Math.pow(1 - t, 2);
    this.view.container.alpha = eased;
    this.view.container.scale.set(0.7 + 0.3 * eased);
  }

  destroy(renderer: Renderer) {
    renderer.entities.removeChild(this.view.container);
    this.view.container.destroy(WHOLE);
  }
}

const FADE_IN_SECONDS = 0.6;
/** How often its crystals sparkle. */
const GLINTS_PER_SECOND = 0.35;

export function tickAsteroids(asteroids: Map<string, Asteroid>, dt: number, fx: Fx) {
  for (const a of asteroids.values()) a.tick(dt, fx);
}
