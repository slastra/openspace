import { Application, Container, Graphics } from "pixi.js";
import { clamp, isDerelict, AOI_RADIUS_U, JUMP_RANGE_MAX, WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";
import type { Rocks } from "../entities/rocks.js";
import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Unit } from "../entities/units.js";
import type { Wreckage } from "../entities/wreckages.js";
import type { Camera } from "./camera.js";
import { parseHexColor } from "./colors.js";
import { mostOre } from "./loot.js";
import { INK, VAGUE, oreInk } from "./palette.js";

interface Point {
  x: number;
  y: number;
}

/** How much of the arena it shows across: the part around the pilot. What was
 *  reported from beyond that is pinned to its border. */
const SPAN = 24000;
/** World units between its rules. */
const RULE = 6000;
/** How near its border a pinned mark sits. */
const PIN = 8;
/** The small one in the corner, with all of the arena on it. */
const WHOLE = 34;
/** Drawing size; the container is scaled to the HUD's `.minimap-slot`. */
const MAP_SIZE = 168;
const ASTEROID_COLOR = VAGUE.comment;
const WRECK_COLOR = INK.mineral;
/** A remembered rock is forgotten when the pilot is this near, in shares of
 *  their sight, and it isn't there. */
const FORGET_WITHIN = 0.7;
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
 * camera-transformed world). Shows the part of the arena around the pilot: its edge, the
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

  private giants: readonly (Point & { ore: number })[] = [];
  /** Rocks seen that hold an ore of their own, by id: where, and which ore. */
  private readonly known = new Map<string, Point & { ore: number }>();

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
    rocks: Rocks,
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
    const s = MAP_SIZE / SPAN;
    // It stops at the edges of the arena, and the pilot goes on toward its own.
    const left = clamp(camera.x - SPAN / 2, 0, WORLD_WIDTH - SPAN);
    const top = clamp(camera.y - SPAN / 2, 0, WORLD_HEIGHT - SPAN);
    const mx = (x: number) => (x - left) * s;
    const my = (y: number) => (y - top) * s;
    const pinX = (x: number) => clamp(mx(x), PIN, MAP_SIZE - PIN);
    const pinY = (y: number) => clamp(my(y), PIN, MAP_SIZE - PIN);

    for (let x = Math.ceil(left / RULE) * RULE; x <= left + SPAN; x += RULE) d.moveTo(mx(x), 0).lineTo(mx(x), MAP_SIZE);
    for (let y = Math.ceil(top / RULE) * RULE; y <= top + SPAN; y += RULE) d.moveTo(0, my(y)).lineTo(MAP_SIZE, my(y));
    d.stroke({ color: VAGUE.line, width: 1 });
    // The deadly edge, where it is in reach.
    d.rect(mx(0), my(0), WORLD_WIDTH * s, WORLD_HEIGHT * s).stroke({ color: INK.danger, width: 2, alpha: 0.8 });

    // The giants are landmarks: known from anywhere, and an outline until
    // seen, in the color of the ore they hold.
    for (const g of rocks.giants) {
      if (!rocks.byId.has(g.id)) d.circle(mx(g.x), my(g.y), g.radius * s * 0.85).stroke({ color: g.ore > 0 ? oreInk(g.ore).main : ASTEROID_COLOR, width: 1, alpha: 0.8 });
    }
    const inSight = [...rocks.byId].filter(
      // A long jump streams rocks from beyond the pilot's sight, so prediction
      // lands where the server does. They would give the place away.
      ([, r]) => !local || Math.hypot(r.x - local.pose.x, r.y - local.pose.y) <= AOI_RADIUS_U + r.size,
    );
    for (const [, r] of inSight) d.circle(mx(r.x), my(r.y), Math.max(1, r.size * s * 1.1));
    // With nothing to fill, Pixi fills the shape before: the whole arena.
    if (inSight.length > 0) d.fill({ color: ASTEROID_COLOR, alpha: 0.8 });
    const rich = inSight.filter(([, r]) => r.fine === 0 && r.ore.length > 0);
    for (const [, r] of rich) {
      const i = r.ore[0]!;
      d.rect(mx(r.grid.cellX(i)) - 0.75, my(r.grid.cellY(i)) - 0.75, 1.5, 1.5);
    }
    if (rich.length > 0) d.fill({ color: INK.mineral });
    // A rock with an ore of its own is marked in that ore's color, and stays
    // on the map once seen, for the way back to it.
    for (const [id, r] of inSight) if (r.fine > 0) this.known.set(id, { x: r.x, y: r.y, ore: r.fine });
    for (const [id, k] of this.known) {
      const seen = rocks.byId.has(id);
      // Where it was there is nothing now: dug out, and another put elsewhere.
      if (!seen && local && Math.hypot(k.x - local.pose.x, k.y - local.pose.y) < AOI_RADIUS_U * FORGET_WITHIN) {
        this.known.delete(id);
        continue;
      }
      const half = seen ? 1.25 : 1;
      d.rect(mx(k.x) - half, my(k.y) - half, half * 2, half * 2).fill({ color: oreInk(k.ore).main, alpha: seen ? 1 : 0.75 });
    }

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
      // In the color of what there is most of in it.
      const color = w.held.some((n) => n > 0) ? oreInk(mostOre(w.held)).main : WRECK_COLOR;
      d.poly([px, py - 3, px + 3, py, px, py + 3, px - 3, py]).fill({ color, alpha: 0.9 });
      if (w.core) d.circle(px, py, 5).stroke({ color: WRECK_COLOR, width: 1 });
    }

    for (const r of remotes) {
      if (r.hp <= 0 || r.ally || isDerelict(r.id)) continue; // those have marks of their own
      d.circle(mx(r.renderedX), my(r.renderedY), 2.5).fill({ color: parseHexColor(r.color), alpha: r.peaceful ? 0.45 : 0.95 });
    }

    for (const a of this.allies) {
      d.circle(pinX(a.x), pinY(a.y), 2.75).fill({ color: parseHexColor(a.color) });
      d.circle(pinX(a.x), pinY(a.y), 5).stroke({ color: INK.ok, width: 1.25, alpha: 0.9 });
    }

    if (this.derelict) {
      const lx = pinX(this.derelict.x);
      const ly = pinY(this.derelict.y);
      const pulse = 0.5 + 0.5 * Math.sin(now / 420);
      d.circle(lx, ly, 6 + pulse * 1.5).stroke({ color: INK.mineral, width: 1.25, alpha: 0.95 - pulse * 0.35 });
      d.poly([lx, ly - 3.2, lx + 3.2, ly, lx, ly + 3.2, lx - 3.2, ly]).fill({ color: INK.mineral });
    }

    if (this.boss && now - this.boss.at < BOSS_STALE_MS) {
      const bx = pinX(this.boss.x);
      const by = pinY(this.boss.y);
      // A slow pulse, so it reads as an event rather than another ship.
      const pulse = 0.5 + 0.5 * Math.sin(now / 260);
      const size = 2 + this.boss.cores * 0.5;
      d.circle(bx, by, size + 2.5 + pulse * 2.5).stroke({ color: INK.danger, width: 1.25, alpha: 0.9 - pulse * 0.4 });
      d.circle(bx, by, size).fill({ color: INK.danger });
    }

    if (this.wanted && now - this.wanted.at < WANTED_STALE_MS) {
      const own = this.wanted.own && local ? local.prediction.position : this.wanted;
      const x = pinX(own.x);
      const y = pinY(own.y);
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
    const vh = (sh / camera.zoom) * s;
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
      const fresh = 1 - (now - j.at) / STREAK_MS;
      const x = mx(j.to.x);
      const y = my(j.to.y);
      d.moveTo(mx(j.from.x), my(j.from.y)).lineTo(x, y).stroke({ color: j.color, width: 2.5 * fresh, alpha: fresh });
      d.circle(x, y, 4 + 7 * (1 - fresh)).stroke({ color: j.color, width: 1.25, alpha: fresh });
    }

    if (local && local.hp > 0) {
      d.circle(mx(local.prediction.position.x), my(local.prediction.position.y), 3.25)
        .fill({ color: fleetColor, alpha: 1 })
        .stroke({ color: VAGUE.fg, width: 1, alpha: 0.95 });
    }
    this.giants = rocks.giants;
    this.drawWhole(d, camera, now);
  }

  /** All of the arena in a corner: where this part of it is, and where things are. */
  private drawWhole(d: Graphics, camera: Camera, now: number) {
    const y0 = MAP_SIZE - WHOLE;
    const at = (x: number, y: number): [number, number] => [(x / WORLD_WIDTH) * WHOLE, y0 + (y / WORLD_HEIGHT) * WHOLE];
    d.rect(0, y0, WHOLE, WHOLE).fill({ color: VAGUE.bg, alpha: 0.92 }).stroke({ color: VAGUE.line, width: 1 });
    const dot = (p: Point, color: number) => {
      const [x, y] = at(p.x, p.y);
      d.rect(x - 1, y - 1, 2, 2).fill({ color });
    };
    for (const g of this.giants) dot(g, g.ore > 0 ? oreInk(g.ore).main : ASTEROID_COLOR);
    if (this.derelict) dot(this.derelict, INK.mineral);
    if (this.boss && now - this.boss.at < BOSS_STALE_MS) dot(this.boss, INK.danger);
    for (const a of this.allies) dot(a, parseHexColor(a.color));
    const [x, y] = at(camera.x, camera.y);
    d.circle(x, y, 1.75).fill({ color: VAGUE.fg });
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
