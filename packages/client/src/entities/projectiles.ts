import { PROJECTILE_RADIUS } from "@openspace/shared";
import { lighten, parseHexColor } from "../render/colors.js";
import type { Fx } from "../render/fx.js";
import { ProjectileSnapshot } from "../net/client.js";

/** Damage from which a shot counts as a shell. */
const HEAVY_DAMAGE = 30;

/**
 * Client-side mirror of a server Projectile. Constant-velocity, so we
 * extrapolate position from the latest snapshot anchor instead of
 * snapshot-interpolating with a buffer delay (which would render the
 * bullet an interpolation delay behind the server's hit, producing visible gaps where
 * the projectile pops out before reaching its target).
 *
 * Re-anchored on every server update so any clock drift between client
 * and server gets corrected without visible jumps.
 */
export class Projectile {
  readonly id: string;
  /** A cannon shell rather than a drone's shot. */
  readonly heavy: boolean;
  /** The radius a gunner's flak bursts in, 0 with none. */
  readonly flak: number;
  /** Where it was last drawn. */
  x: number;
  y: number;
  private readonly tint: number;
  private anchorX: number;
  private anchorY: number;
  private anchorTime: number;
  private vx: number;
  private vy: number;

  constructor(snap: ProjectileSnapshot) {
    this.id = snap.id;
    this.heavy = snap.damage >= HEAVY_DAMAGE;
    this.flak = snap.flak;
    this.tint = parseHexColor(snap.color);
    this.x = snap.x;
    this.y = snap.y;

    this.anchorX = snap.x;
    this.anchorY = snap.y;
    this.anchorTime = snap.serverTime;
    this.vx = snap.vx;
    this.vy = snap.vy;
  }

  applyServerUpdate(snap: ProjectileSnapshot) {
    this.anchorX = snap.x;
    this.anchorY = snap.y;
    this.anchorTime = snap.serverTime;
    this.vx = snap.vx;
    this.vy = snap.vy;
  }

  /** Position at server-time `t` (ms). */
  positionAt(t: number): { x: number; y: number } {
    const dt = (t - this.anchorTime) / 1000;
    return { x: this.anchorX + this.vx * dt, y: this.anchorY + this.vy * dt };
  }

  /** A tracer: a bright slug with a tail, wider for a shell. */
  render(serverNow: number, fx: Fx) {
    const { x, y } = this.positionAt(serverNow);
    this.x = x;
    this.y = y;
    const angle = Math.atan2(this.vy, this.vx);
    const size = PROJECTILE_RADIUS * (this.heavy ? 1.9 : 1);
    const length = size * 9;
    const back = length * 0.36;
    fx.streak(x - Math.cos(angle) * back, y - Math.sin(angle) * back, angle, length, size * 3.4, this.tint, 0.95);
    fx.streak(x, y, angle, size * 4.4, size * 2.4, lighten(this.tint, 0.75), 1);
    fx.light(x, y, size * 5, this.tint, 0.5);
  }

  get angle(): number {
    return Math.atan2(this.vy, this.vx);
  }
}

export function renderProjectiles(projectiles: Map<string, Projectile>, serverNow: number, fx: Fx) {
  for (const p of projectiles.values()) p.render(serverNow, fx);
}
