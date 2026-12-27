import { Application, Container, Graphics } from "pixi.js";
import { isDerelict, AOI_RADIUS_U, JUMP_RANGE_MAX, WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";
import type { Asteroid } from "../entities/asteroids.js";
import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Unit } from "../entities/units.js";
import type { Wreckage } from "../entities/wreckages.js";
import type { Camera } from "./camera.js";
import { parseHexColor } from "./colors.js";
import { INK, VAGUE } from "./palette.js";

interface Point {
  x: number;
  y: number;
}

/** Drawing size; the container is scaled to the HUD's `.minimap-slot`. */
const MAP_SIZE = 168;
const ASTEROID_COLOR = VAGUE.comment;
const WRECK_COLOR = INK.mineral;
/** Minimum interval (ms) between minimap redraws. 10 Hz looks identical
 *  to per-frame for map-scale motion and skips most Graphics rebuilds. */
const MIN_RENDER_INTERVAL_MS = 100;
/** How long a jump's streak stays. */
const STREAK_MS = 900;
/** Without a fresh report for this long, the Dreadnought is gone. */
const BOSS_STALE_MS = 5000;
/** The same for the pilot with the bounty, reported every three seconds. */
const WANTED_STALE_MS = 8000;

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
  private boss: { x: number; y: number; cores: number; at: number } | null = null;
  private slot: Element | null = null;
  /** The spot the jump being charged is aimed at. A blind one gets no more
   *  than that: rocks there may push the landing aside. */
  jump: { x: number; y: number; ready: boolean } | null = null;
  /** Jumps just made, fading out. */
  private streaks: { from: Point; to: Point; color: number; at: number }[] = [];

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
      .rect(0, 0, MAP_SIZE, MAP_SIZE)
      .fill({ color: VAGUE.bg, alpha: 0.88 });
    for (let i = 1; i < 4; i++) {
      const at = (i * MAP_SIZE) / 4;
      frame.moveTo(at, 0).lineTo(at, MAP_SIZE).moveTo(0, at).lineTo(MAP_SIZE, at);
    }
    frame.stroke({ color: VAGUE.line, width: 1 });
    // The map runs to its edges, so what sits near one is cut there. The
    // line around it is the HUD's (.minimap-slot).
    const edge = new Graphics().rect(0, 0, MAP_SIZE, MAP_SIZE).fill({ color: 0xffffff });
    this.container.addChild(edge);
    this.dots.mask = edge;
  }

  /** A ship jumped: leave a streak on the map. */
  jumped(from: Point, to: Point, color: string) {
    this.streaks.push({ from: { ...from }, to: { ...to }, color: parseHexColor(color), at: performance.now() });
  }

  /** The derelict, or null while there is none. */
  derelict: { x: number; y: number } | null = null;

  /** The living ones, wherever they are. */
  allies: readonly { x: number; y: number; color: string }[] = [];

  /** Where the pilot with the bounty was last reported. */
  wanted: { x: number; y: number; own: boolean; at: number } | null = null;

  /** Note where the Dreadnought was just reported. */
  markBoss(x: number, y: number, cores: number) {
    this.boss = { x, y, cores, at: performance.now() };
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
    // Aiming a jump and the streak it leaves have to be smooth.
    this.streaks = this.streaks.filter((j) => now - j.at < STREAK_MS);
    const interval = this.jump || this.streaks.length > 0 ? 0 : MIN_RENDER_INTERVAL_MS;
    if (now - this.lastRenderAt < interval) return;
    this.lastRenderAt = now;
    this.followSlot();

    const d = this.dots;
    d.clear();
    const s = MAP_SIZE / WORLD_WIDTH;
    const sy = MAP_SIZE / WORLD_HEIGHT;
    const mx = (x: number) => x * s;
    const my = (y: number) => y * sy;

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
      if (r.hp <= 0 || r.ally || isDerelict(r.id)) continue; // those have marks of their own
      d.circle(mx(r.renderedX), my(r.renderedY), 2.5).fill({ color: parseHexColor(r.color), alpha: r.peaceful ? 0.45 : 0.95 });
    }

    for (const a of this.allies) {
      d.circle(mx(a.x), my(a.y), 2.75).fill({ color: parseHexColor(a.color) });
      d.circle(mx(a.x), my(a.y), 5).stroke({ color: INK.ok, width: 1.25, alpha: 0.9 });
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
      const size = 2 + this.boss.cores * 0.5;
      d.circle(bx, by, size + 2.5 + pulse * 2.5).stroke({ color: VAGUE.rose, width: 1.25, alpha: 0.9 - pulse * 0.4 });
      d.circle(bx, by, size).fill({ color: VAGUE.rose });
    }

    if (this.wanted && now - this.wanted.at < WANTED_STALE_MS) {
      const own = this.wanted.own && local ? local.prediction.position : this.wanted;
      const x = mx(own.x);
      const y = my(own.y);
      // Sights on them: it closes in with each report, and stays put between.
      const r = 5.5 + 5 * Math.max(0, 1 - (now - this.wanted.at) / 350);
      d.circle(x, y, r).stroke({ color: INK.mineral, width: 1.25 });
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        d.moveTo(x + dx * (r - 2), y + dy * (r - 2)).lineTo(x + dx * (r + 3), y + dy * (r + 3));
      }
      d.stroke({ color: INK.mineral, width: 1.25 });
      if (!this.wanted.own) d.circle(x, y, 1.5).fill({ color: INK.mineral });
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
      const color = this.jump.ready ? VAGUE.fg : INK.danger;
      const x = mx(local.prediction.position.x);
      const y = my(local.prediction.position.y);
      const lx = mx(this.jump.x);
      const ly = my(this.jump.y);
      // As far as a full charge goes.
      d.circle(x, y, JUMP_RANGE_MAX * s).fill({ color, alpha: 0.07 }).stroke({ color, width: 1, alpha: 0.4 });
      d.moveTo(x, y).lineTo(lx, ly).stroke({ color, width: 1.75, alpha: 0.9 });
      d.circle(lx, ly, 3.5).fill({ color: VAGUE.bg }).stroke({ color, width: 1.5 });
    }

    for (const j of this.streaks) {
      const left = 1 - (now - j.at) / STREAK_MS;
      const x = mx(j.to.x);
      const y = my(j.to.y);
      d.moveTo(mx(j.from.x), my(j.from.y)).lineTo(x, y).stroke({ color: j.color, width: 2.5 * left, alpha: left });
      d.circle(x, y, 4 + 7 * (1 - left)).stroke({ color: j.color, width: 1.25, alpha: left });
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
