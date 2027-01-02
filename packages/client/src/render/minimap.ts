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

/** How much of the arena it can show across, from nearest to all of it: the
 *  part around the pilot. What was reported from beyond that is pinned to its
 *  border. */
export const MAP_SPANS = [12000, 24000, 48000, WORLD_WIDTH] as const;
/** The one it starts at. */
const FIRST_SPAN = 1;
/** Where the pilot's choice of them is kept. */
const SPAN_KEY = "openspace.map";
/** Seconds for most of the way from one to the next. */
const ZOOM_EASE = 0.09;
/** World units between its rules. */
const RULE = 6000;
/** How near its border a pinned mark sits. */
const PIN = 8;
/** The least a rock is drawn across, so a small one far out is still a dot. */
const ROCK_LEAST = 0.8;
/** A giant's disc, in shares of its reach: its arms are thin at their ends. */
const GIANT_SHARE = 0.85;
/** Drawing size; the container is scaled to the HUD's `.minimap-slot`. */
const MAP_SIZE = 168;
const ASTEROID_COLOR = VAGUE.comment;
const WRECK_COLOR = INK.mineral;
/** A rock as the map has it: where, how big, the ore of its own (0 for gold
 *  or none), and where gold shows on it. */
interface Mark extends Point {
  size: number;
  ore: number;
  gold: Point | null;
}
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
 * local fleet as faint dots. How much of the arena that is, is the pilot's to
 * say (`zoom`): from the rocks nearby to all of it.
 *
 * Server-side AOI already limits what's in local state to roughly vision
 * range, so there's no fog-of-war check here. A rock is drawn the same in
 * sight and out of it: once seen it stays where it was, and the giants are
 * there from the start.
 */
export class Minimap {
  readonly container: Container;
  private readonly dots: Graphics;
  private readonly app: Application;
  private lastRenderAt = 0;
  private lastFrameAt = 0;
  /** Which of `MAP_SPANS` it shows, and how much it shows right now on the
   *  way there. */
  private level: number = FIRST_SPAN;
  private span: number = MAP_SPANS[FIRST_SPAN];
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
    const kept = readKept();
    if (kept !== null && /^\d$/.test(kept) && Number(kept) < MAP_SPANS.length) this.level = Number(kept);
    this.span = MAP_SPANS[this.level]!;
  }

  /** Show less of the arena (`by` under 0) or more of it, a step at a time. */
  zoom(by: number) {
    this.level = clamp(this.level + Math.sign(by), 0, MAP_SPANS.length - 1);
    try {
      localStorage.setItem(SPAN_KEY, String(this.level));
    } catch {
      // Blocked: it starts over next time.
    }
  }

  /** Whether it can show less, and more. */
  get zooms(): { in: boolean; out: boolean } {
    return { in: this.level > 0, out: this.level < MAP_SPANS.length - 1 };
  }

  /** Whether a point of the page is on it. */
  covers(clientX: number, clientY: number): boolean {
    const r = this.container.visible ? this.slot?.getBoundingClientRect() : null;
    return !!r && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  /** A ship jumped: leave a streak on the map. */
  jumped(from: Point, to: Point, color: string) {
    this.streaks.push({ from: { ...from }, to: { ...to }, color: parseHexColor(color), at: performance.now() });
  }

  /** Every rock seen, by id, as it was when last in sight. */
  private readonly known = new Map<string, Mark>();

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
    const goal = MAP_SPANS[this.level]!;
    const zooming = Math.abs(goal - this.span) > 1;
    // The same for a change of how much it shows.
    const interval = this.jump || this.streaks.length > 0 || zooming ? 0 : MIN_RENDER_INTERVAL_MS;
    const dt = Math.min(0.1, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    if (now - this.lastRenderAt < interval) return;
    this.lastRenderAt = now;
    this.followSlot();
    this.span = zooming ? this.span + (goal - this.span) * (1 - Math.exp(-dt / ZOOM_EASE)) : goal;

    const d = this.dots;
    d.clear();
    const span = this.span;
    const s = MAP_SIZE / span;
    // It stops at the edges of the arena, and the pilot goes on toward its own.
    const left = clamp(camera.x - span / 2, 0, Math.max(0, WORLD_WIDTH - span));
    const top = clamp(camera.y - span / 2, 0, Math.max(0, WORLD_HEIGHT - span));
    const mx = (x: number) => (x - left) * s;
    const my = (y: number) => (y - top) * s;
    const pinX = (x: number) => clamp(mx(x), PIN, MAP_SIZE - PIN);
    const pinY = (y: number) => clamp(my(y), PIN, MAP_SIZE - PIN);

    for (let x = Math.ceil(left / RULE) * RULE; x <= left + span; x += RULE) d.moveTo(mx(x), 0).lineTo(mx(x), MAP_SIZE);
    for (let y = Math.ceil(top / RULE) * RULE; y <= top + span; y += RULE) d.moveTo(0, my(y)).lineTo(MAP_SIZE, my(y));
    d.stroke({ color: VAGUE.line, width: 1 });
    // The deadly edge, where it is in reach.
    d.rect(mx(0), my(0), WORLD_WIDTH * s, WORLD_HEIGHT * s).stroke({ color: INK.danger, width: 2, alpha: 0.8 });

    // The giants are landmarks, known from anywhere. They are drawn from
    // what everyone is told of them, in sight too, so that coming up on one
    // changes nothing on the map.
    const giants = new Set(rocks.giants.map((g) => g.id));
    for (const [id, r] of rocks.byId) {
      if (giants.has(id)) continue;
      // A long jump streams rocks from beyond the pilot's sight, so prediction
      // lands where the server does. They would give the place away.
      if (local && Math.hypot(r.x - local.pose.x, r.y - local.pose.y) > AOI_RADIUS_U + r.size) continue;
      const gold = r.fine === 0 && r.ore.length > 0 ? r.ore[0]! : -1;
      this.known.set(id, { x: r.x, y: r.y, size: r.size, ore: r.fine, gold: gold < 0 ? null : { x: r.grid.cellX(gold), y: r.grid.cellY(gold) } });
    }
    for (const [id, k] of this.known) {
      // Where it was there is nothing now: dug out, and another put elsewhere.
      if (!rocks.byId.has(id) && local && Math.hypot(k.x - local.pose.x, k.y - local.pose.y) < AOI_RADIUS_U * FORGET_WITHIN) this.known.delete(id);
    }
    // One fill for the stone of them all, then what marks each.
    const onMap = (p: Point, pad: number) => p.x + pad >= left && p.x - pad <= left + span && p.y + pad >= top && p.y - pad <= top + span;
    let stones = 0;
    const stone = (p: Point, size: number) => {
      if (!onMap(p, size)) return;
      const r = Math.max(ROCK_LEAST, size * s);
      // A dot is a square: cheaper, and no different at this size.
      if (r < 1.5) d.rect(mx(p.x) - r, my(p.y) - r, r * 2, r * 2);
      else d.circle(mx(p.x), my(p.y), r);
      stones++;
    };
    for (const g of rocks.giants) stone(g, g.radius * GIANT_SHARE);
    for (const k of this.known.values()) stone(k, k.size);
    // With nothing to fill, Pixi fills the shape before: the whole arena.
    if (stones > 0) d.fill({ color: ASTEROID_COLOR, alpha: 0.8 });
    let flecks = 0;
    for (const k of this.known.values()) {
      if (!k.gold || !onMap(k.gold, 0)) continue;
      d.rect(mx(k.gold.x) - 0.75, my(k.gold.y) - 0.75, 1.5, 1.5);
      flecks++;
    }
    if (flecks > 0) d.fill({ color: INK.mineral });
    // A rock with an ore of its own wears that ore's color: a mark on a small
    // one, a line around a giant.
    for (const k of this.known.values()) {
      if (k.ore > 0 && onMap(k, 0)) d.rect(mx(k.x) - 1.25, my(k.y) - 1.25, 2.5, 2.5).fill({ color: oreInk(k.ore).main });
    }
    for (const g of rocks.giants) {
      if (g.ore > 0 && onMap(g, g.radius)) d.circle(mx(g.x), my(g.y), Math.max(2, g.radius * GIANT_SHARE * s)).stroke({ color: oreInk(g.ore).main, width: 1.25 });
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

function readKept(): string | null {
  try {
    return localStorage.getItem(SPAN_KEY);
  } catch {
    return null;
  }
}
