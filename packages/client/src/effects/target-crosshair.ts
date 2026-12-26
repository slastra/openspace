import { Container, Graphics } from "pixi.js";
import type { Effect } from "./manager.js";

const FADE_IN_SECONDS = 0.18;
const LOCK_SECONDS = 0.35;
const FADE_OUT_SECONDS = 0.35;
/** Anchor briefly returns null while AOI streams a target re-add. The
 *  grace period rides those out so a transient null doesn't trigger
 *  a permanent fade. */
const ANCHOR_LOST_GRACE_SECONDS = 0.4;
const PULSE_PERIOD_SECONDS = 1.0;

/** Returned by `createTargetCrosshair` so the caller can cancel mid-life. */
export interface TargetCrosshair extends Effect {
  /** Trigger an immediate fade-out. The effect self-destructs once
   *  alpha reaches zero. Idempotent. */
  requestFadeOut(): void;
}

/**
 * Pulsing crosshair that follows a designated target. `anchor()` returns
 * the target's CURRENT world position each frame, or null when the
 * target has dropped from AOI / been removed. After a short grace
 * period of consecutive nulls, the crosshair fades and self-destructs.
 *
 * `radius` is the visual reach of the ring (~1.5× the target's hit
 * radius reads naturally). `color` should be the local player color.
 */
export function createTargetCrosshair(
  anchor: () => { x: number; y: number } | null,
  radius: number,
  color: number,
): TargetCrosshair {
  const container = new Container();
  const ring = new Graphics();
  container.addChild(ring);
  container.alpha = 0;

  const initial = anchor();
  let lastX = initial?.x ?? 0;
  let lastY = initial?.y ?? 0;
  container.x = lastX;
  container.y = lastY;

  let elapsed = 0;
  let fadeOutAt: number | null = null;
  let anchorLostFor = 0;

  // Four corners closing on the target and a pointer on each side, clear of
  // its middle so what is being shot at stays readable.
  const c = radius * 1.05;
  const arm = Math.max(5, radius * 0.4);
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    ring.moveTo(sx * c, sy * (c - arm)).lineTo(sx * c, sy * c).lineTo(sx * (c - arm), sy * c);
  }
  ring.stroke({ width: 2, color, alpha: 0.95 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const at = (out: number, side: number) =>
      [Math.cos(a) * out - Math.sin(a) * side, Math.sin(a) * out + Math.cos(a) * side] as const;
    ring.poly([...at(c * 0.98, 0), ...at(c * 0.98 + 6, -3.5), ...at(c * 0.98 + 6, 3.5)]);
  }
  ring.fill({ color, alpha: 0.95 });

  return {
    container,
    requestFadeOut() {
      if (fadeOutAt === null) fadeOutAt = elapsed;
    },
    update(dt: number) {
      elapsed += dt;

      const a = anchor();
      if (a) {
        lastX = a.x;
        lastY = a.y;
        anchorLostFor = 0;
      } else {
        anchorLostFor += dt;
        if (
          anchorLostFor > ANCHOR_LOST_GRACE_SECONDS &&
          fadeOutAt === null
        ) {
          fadeOutAt = elapsed;
        }
      }

      const pulse = 0.5 + 0.5 * Math.sin((elapsed / PULSE_PERIOD_SECONDS) * Math.PI * 2);
      const steadyAlpha = 0.55 + 0.35 * pulse;

      let envelope: number;
      if (fadeOutAt !== null) {
        const t = (elapsed - fadeOutAt) / FADE_OUT_SECONDS;
        if (t >= 1) return false;
        envelope = 1 - t;
      } else if (elapsed < FADE_IN_SECONDS) {
        envelope = elapsed / FADE_IN_SECONDS;
      } else {
        envelope = 1;
      }

      container.x = lastX;
      container.y = lastY;
      // It swings in from wide and locks on.
      const settle = Math.max(0, 1 - elapsed / LOCK_SECONDS) ** 3;
      container.scale.set(1 + 0.05 * pulse + 1.4 * settle);
      ring.rotation = settle * 1.6;
      container.alpha = steadyAlpha * envelope;
      return true;
    },
  };
}
