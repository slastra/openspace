import type { Application, Container } from "pixi.js";
import { AOI_RADIUS_U } from "@openspace/shared";

/**
 * Owns the camera position, zoom and the screen↔world transforms.
 *
 * The world container is positioned and scaled each frame so the camera's
 * world point lands at canvas center, and `onApply` hands the camera
 * position and screen size to the screen-space layers (parallax backdrop,
 * vignette). Game code only sets `target` and calls `apply()`.
 */
export interface Camera {
  x: number;
  y: number;
  /** World-to-screen scale (1 = one world unit per CSS pixel). */
  readonly zoom: number;
  setTarget(x: number, y: number): void;
  apply(): void;
  /** The ship jumped by (dx, dy): sweep after it instead of cutting. */
  glide(dx: number, dy: number): void;
  /** Pull back until a point this far from the ship is in view, and look
   *  toward it if that isn't enough. (0, 0) eases back. */
  setReach(dx: number, dy: number): void;
  /** Kick a screen shake (world units of peak offset); decays quickly. */
  shake(amount: number): void;
  /** Multiply the player's zoom preference (wheel, pinch), clamped. */
  zoomBy(factor: number): void;
  /** How far the ship's hull extends, so a big one still fits the view. */
  setHull(radius: number): void;
  /** Zoom in for building on a touch screen, and ease back out after. */
  setCloseUp(on: boolean): void;
  /** Where a screen point is once the view is back on the ship, so that
   *  steering always aims from the middle of the screen. */
  screenToWorld(screenX: number, screenY: number): { x: number; y: number };
}

/** The server only streams entities within AOI_RADIUS_U of the ship, so the
 *  view's half-extent must stay inside it (minus a margin) or the edges
 *  would show things popping in and out. */
const MAX_VIEW_HALF_EXTENT = AOI_RADIUS_U - 100;
const MAX_ZOOM = 1.6;
/** Makes a hull cell 40px, big enough for a thumb. Less for a ship that
 *  wouldn't fit across a phone at that size. */
const CLOSE_UP_ZOOM = 1.25;
/** Small screens zoom out so a phone sees about as much as a laptop. */
const COMFORT_SHORT_SIDE_U = 620;
/** A big ship pulls the view back until it and this much around it take up no
 *  more than this share of the short side, from the middle out. */
const HULL_MARGIN = 130;
const HULL_SHARE = 0.42;
/** Room beyond the hull for the cells around it, when building on a phone. */
const CLOSE_UP_MARGIN = 40;
/** Decay per second of the view's lag behind a jump: nearly there in 0.2 s. */
const GLIDE_RATE = 16;
/** Share of the screen kept clear beyond a point the camera went to show, so
 *  that it isn't under the HUD. */
const REACH_MARGIN = 0.2;
/** The same across a phone held upright, where the minimap takes more. */
const REACH_MARGIN_NARROW = 0.3;
/** Easing per second of that pull. */
const REACH_RATE = 7;

export function createCamera(
  app: Application,
  world: Container,
  onApply: (x: number, y: number, screenW: number, screenH: number) => void,
): Camera {
  let x = 0;
  let y = 0;
  let zoom = 1;
  /** Player's wheel/pinch adjustment on top of the screen-size default. */
  let userZoom = 1;
  /** Eases, so a hull growing or breaking apart doesn't jerk the view. */
  let hullTarget = 0;
  let hull = 0;
  let closeUp = false;
  /** 0 to 1: how far the close-up has eased in. */
  let closeUpMix = 0;
  let shakeMag = 0;
  /** How far the view still trails a jump. */
  let glideX = 0;
  let glideY = 0;
  let reachX = 0;
  let reachY = 0;
  /** Zoom factor for the pull-back, easing toward what the reach needs. */
  let pull = 1;
  /** How far the view has moved off the ship to show the reach. */
  let panX = 0;
  let panY = 0;
  let lastApply = performance.now();

  // Read from the canvas's actual rendered CSS rect — Pixi's renderer.width
  // can drift from this when DPR doesn't match what was set at init.
  const screen = () => {
    const r = app.canvas.getBoundingClientRect();
    return { w: r.width, h: r.height };
  };

  const zoomLimits = (w: number, h: number) => {
    const min = Math.max(w, h) / 2 / MAX_VIEW_HALF_EXTENT;
    const base = Math.max(min, Math.min(1, Math.min(w, h) / COMFORT_SHORT_SIDE_U, (Math.min(w, h) * HULL_SHARE) / (hull + HULL_MARGIN)));
    return { min, base };
  };

  const apply = () => {
    const { w, h } = screen();
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastApply) / 1000);
    lastApply = now;
    hull += (hullTarget - hull) * (1 - Math.exp(-dt * 3));
    const { min, base } = zoomLimits(w, h);
    zoom = Math.max(min, Math.min(MAX_ZOOM, base * userZoom));
    closeUpMix += ((closeUp ? 1 : 0) - closeUpMix) * (1 - Math.exp(-dt * 14));
    zoom += Math.max(0, Math.min(CLOSE_UP_ZOOM, w / 2 / (hull + CLOSE_UP_MARGIN)) - zoom) * closeUpMix;
    const fit = Math.min(
      (w * (0.5 - (w < h ? REACH_MARGIN_NARROW : REACH_MARGIN))) / Math.max(1, Math.abs(reachX)),
      (h * (0.5 - REACH_MARGIN)) / Math.max(1, Math.abs(reachY)),
    );
    const want = Math.min(1, Math.max(min, fit) / zoom);
    pull += (want - pull) * (1 - Math.exp(-dt * REACH_RATE));
    zoom *= pull;
    const beyond = (d: number, size: number, margin: number) =>
      Math.sign(d) * Math.max(0, Math.abs(d) - (size * (0.5 - margin)) / zoom);
    const ease = 1 - Math.exp(-dt * REACH_RATE);
    panX += (beyond(reachX, w, w < h ? REACH_MARGIN_NARROW : REACH_MARGIN) - panX) * ease;
    panY += (beyond(reachY, h, REACH_MARGIN) - panY) * ease;
    let sx = 0;
    let sy = 0;
    if (shakeMag > 0.05) {
      shakeMag *= Math.exp(-dt * 14);
      sx = (Math.random() * 2 - 1) * shakeMag;
      sy = (Math.random() * 2 - 1) * shakeMag;
    } else {
      shakeMag = 0;
    }
    const settle = Math.exp(-dt * GLIDE_RATE);
    glideX *= settle;
    glideY *= settle;
    if (Math.hypot(glideX, glideY) < 0.5) glideX = glideY = 0;
    const vx = x + panX + glideX;
    const vy = y + panY + glideY;
    world.scale.set(zoom);
    world.position.set(w / 2 - vx * zoom + sx, h / 2 - vy * zoom + sy);
    onApply(vx, vy, w, h);
  };

  app.renderer.on("resize", apply);

  return {
    get x() {
      return x + panX + glideX;
    },
    get y() {
      return y + panY + glideY;
    },
    get zoom() {
      return zoom;
    },
    setTarget(nx, ny) {
      x = nx;
      y = ny;
    },
    apply,
    glide(dx, dy) {
      // Whatever it had moved ahead already counts toward the jump.
      glideX += panX - dx;
      glideY += panY - dy;
      panX = panY = 0;
      reachX = reachY = 0;
    },
    setReach(dx, dy) {
      reachX = dx;
      reachY = dy;
    },
    shake(amount) {
      shakeMag = Math.min(14, Math.max(shakeMag, amount));
    },
    zoomBy(factor) {
      const { w, h } = screen();
      const { min, base } = zoomLimits(w, h);
      // Clamp the preference itself so zooming past a limit doesn't bank
      // invisible "extra" zoom that must be scrolled back first.
      userZoom = Math.max(min / base, Math.min(MAX_ZOOM / base, userZoom * factor));
    },
    setHull(radius) {
      hullTarget = radius;
    },
    setCloseUp(on) {
      closeUp = on;
    },
    screenToWorld(screenX, screenY) {
      const { w, h } = screen();
      return { x: (screenX - w / 2) / zoom + x, y: (screenY - h / 2) / zoom + y };
    },
  };
}
