import { Application, Container, Graphics } from "pixi.js";
import { isDerelict, AOI_RADIUS_U, WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";
import type { Asteroid } from "../entities/asteroids.js";
import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Unit } from "../entities/units.js";
import type { Wreckage } from "../entities/wreckages.js";
import type { Camera } from "./camera.js";
import { parseHexColor } from "./colors.js";
import { INK, VAGUE } from "./palette.js";

/** Drawing size; the container is scaled to the HUD's `.minimap-slot`. */
const MAP_SIZE = 168;
const INSET = 8;
const INNER = MAP_SIZE - INSET * 2;
/** Matches the HUD panel tokens in hud/theme.css. */
const CORNER_RADIUS = 6;
const ASTEROID_COLOR = VAGUE.comment;
const WRECK_COLOR = INK.mineral;
/** Minimum interval (ms) between minimap redraws. 10 Hz looks identical
 *  to per-frame for map-scale motion and skips most Graphics rebuilds. */
const MIN_RENDER_INTERVAL_MS = 100;
/** Without a fresh report for this long, the Dreadnought is gone. */
const BOSS_STALE_MS = 5000;

/**
 * Bottom-right minimap, pinned to screen space (on app.stage, not the
 * camera-transformed world). Shows the arena edge, the
 * camera's view rectangle, asteroids, wrecks, ships, and the
 * local fleet as faint dots.
 *
 * Server-side AOI already limits what's in local state to roughly vision
 * range, so there's no fog-of-war check here.
 */
export class Minimap {
  readonly container: Container;
  private readonly dots: Graphics;
  private readonly app: Application;
  private lastRenderAt = 0;
  private boss: { x: number; y: number; at: number } | null = null;
  private slot: Element | null = null;
  /** Where the jump being charged would come down, or when it is a blind one,
   *  a point on the way. */
  jump: { x: number; y: number; blind: boolean } | null = null;

  constructor(app: Application) {
    this.app = app;
    this.container = new Container({ label: "minimap" });
    const frame = new Graphics();
    this.dots = new Graphics();
    this.container.addChild(frame);
    this.container.addChild(this.dots);
    app.stage.addChild(this.container);
    // Hidden until the first layout read places it.
    this.container.visible = false;

    frame
      .roundRect(0, 0, MAP_SIZE, MAP_SIZE, CORNER_RADIUS)
      .fill({ color: VAGUE.surface, alpha: 0.9 })
      .stroke({ color: VAGUE.line, width: 1, alpha: 1 })
      // Arena: faint grid quarters + edge.
      .rect(INSET, INSET, INNER, INNER)
      .fill({ color: VAGUE.bg, alpha: 0.7 })
      .moveTo(INSET + INNER / 2, INSET)
      .lineTo(INSET + INNER / 2, INSET + INNER)
      .moveTo(INSET, INSET + INNER / 2)
      .lineTo(INSET + INNER, INSET + INNER / 2)
      .stroke({ color: VAGUE.line, width: 1, alpha: 0.9 })
      .rect(INSET, INSET, INNER, INNER)
      .stroke({ color: VAGUE.visual, width: 1, alpha: 1 });
  }

  /** The derelict, or null while there is none. */
  derelict: { x: number; y: number } | null = null;

  /** Note where the Dreadnought was just reported. */
  markBoss(x: number, y: number) {
    this.boss = { x, y, at: performance.now() };
  }

  render(
    asteroids: Iterable<Asteroid>,
    units: Iterable<Unit>,
    wreckages: Iterable<Wreckage>,
    local: LocalPlayer | null,
    localSessionId: string,
    remotes: Iterable<RemotePlayer>,
    camera: Camera,
  ) {
    // Rate-limit both the layout read and the Graphics rebuild.
    const { width: sw, height: sh } = this.app.screen;
    const now = performance.now();
    if (now - this.lastRenderAt < MIN_RENDER_INTERVAL_MS) return;
    this.lastRenderAt = now;
    this.followSlot();

    const d = this.dots;
    d.clear();
    const s = INNER / WORLD_WIDTH;
    const sy = INNER / WORLD_HEIGHT;
    const mx = (x: number) => INSET + x * s;
    const my = (y: number) => INSET + y * sy;

    for (const a of asteroids) {
      // A long jump streams rocks from beyond the pilot's sight, so prediction
      // lands where the server does. They would give the place away.
      if (local && Math.hypot(a.view.container.x - local.pose.x, a.view.container.y - local.pose.y) > AOI_RADIUS_U + a.radius) continue;
      const r = Math.max(1, a.radius * s * 1.1);
      d.circle(mx(a.view.container.x), my(a.view.container.y), r);
    }
    d.fill({ color: ASTEROID_COLOR, alpha: 0.8 });

    // Own fleet: one batched fill of tiny squares.
    let fleetColor: number = VAGUE.fg;
    if (local) fleetColor = parseHexColor(local.color);
    let anyUnit = false;
    for (const u of units) {
      if (u.docked || u.ownerId !== localSessionId) continue;
      d.rect(mx(u.view.container.x) - 0.5, my(u.view.container.y) - 0.5, 1, 1);
      anyUnit = true;
    }
    if (anyUnit) d.fill({ color: fleetColor, alpha: 0.55 });

    for (const w of wreckages) {
      const px = mx(w.view.container.x);
      const py = my(w.view.container.y);
      d.poly([px, py - 3, px + 3, py, px, py + 3, px - 3, py]).fill({ color: WRECK_COLOR, alpha: 0.9 });
      if (w.core) d.circle(px, py, 5).stroke({ color: WRECK_COLOR, width: 1 });
    }

    for (const r of remotes) {
      if (r.hp <= 0 || isDerelict(r.id)) continue; // that has a mark of its own
      d.circle(mx(r.renderedX), my(r.renderedY), 2.5).fill({ color: parseHexColor(r.color), alpha: r.peaceful ? 0.45 : 0.95 });
    }

    if (this.derelict) {
      const lx = mx(this.derelict.x);
      const ly = my(this.derelict.y);
      const pulse = 0.5 + 0.5 * Math.sin(now / 420);
      d.circle(lx, ly, 6 + pulse * 1.5).stroke({ color: INK.mineral, width: 1.25, alpha: 0.95 - pulse * 0.35 });
      d.poly([lx, ly - 3.2, lx + 3.2, ly, lx, ly + 3.2, lx - 3.2, ly]).fill({ color: INK.mineral });
    }

    if (this.boss && now - this.boss.at < BOSS_STALE_MS) {
      const bx = mx(this.boss.x);
      const by = my(this.boss.y);
      // A slow pulse, so it reads as an event rather than another ship.
      const pulse = 0.5 + 0.5 * Math.sin(now / 260);
      d.circle(bx, by, 5 + pulse * 2.5).stroke({ color: VAGUE.rose, width: 1.25, alpha: 0.9 - pulse * 0.4 });
      d.circle(bx, by, 2.5).fill({ color: VAGUE.rose });
    }

    // Camera view rectangle.
    const vw = (sw / camera.zoom) * s;
    const vh = (sh / camera.zoom) * sy;
    d.rect(mx(camera.x) - vw / 2, my(camera.y) - vh / 2, vw, vh).stroke({
      color: VAGUE.fg,
      width: 1,
      alpha: 0.35,
    });

    if (local && this.jump) {
      const lx = mx(this.jump.x);
      const ly = my(this.jump.y);
      d.moveTo(mx(local.prediction.position.x), my(local.prediction.position.y)).lineTo(lx, ly);
      d.stroke({ color: VAGUE.fg, width: 1, alpha: 0.5 });
      if (!this.jump.blind) d.circle(lx, ly, 3).stroke({ color: VAGUE.fg, width: 1.25 });
    }

    if (local && local.hp > 0) {
      d.circle(mx(local.prediction.position.x), my(local.prediction.position.y), 3.25)
        .fill({ color: fleetColor, alpha: 1 })
        .stroke({ color: VAGUE.fg, width: 1, alpha: 0.95 });
    }
  }

  /** Match the HUD's `.minimap-slot` box (position + size), or hide when
   *  the layout has no room for a map. */
  private followSlot() {
    if (!this.slot || !this.slot.isConnected) this.slot = document.querySelector(".minimap-slot");
    const canvasRect = this.app.canvas.getBoundingClientRect();
    const r = this.slot?.getBoundingClientRect();
    if (!r || r.width < 40) {
      this.container.visible = false;
      return;
    }
    this.container.visible = true;
    this.container.position.set(r.left - canvasRect.left, r.top - canvasRect.top);
    this.container.scale.set(r.width / MAP_SIZE);
  }
}
