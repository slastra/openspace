import { Container, Graphics, Text } from "pixi.js";
import {
  HullCell,
  MODULE_CELL,
  PLAYER_SPEED,
  hullDragFactor,
  hullRadius,
  hullWeight,
  engineThrust,
  type MassPart,
} from "@openspace/shared";
import { lighten, parseHexColor, shieldTint } from "./colors.js";
import type { Fx } from "./fx.js";
import { drawCorePlate, metal } from "./module-art.js";
import { CANVAS_FONT, INK, VAGUE } from "./palette.js";
import { createHealthBar, createShieldBar } from "./units.js";

export interface ShipView {
  /** Outer container: the game loop sets x/y but not rotation, so the
   *  HP and shield bars stay world-aligned. */
  container: Container;
  setColor: (hex: string) => void;
  setLocal: (isLocal: boolean) => void;
  /** Name tag over the hull. Your own ship goes without one. */
  setName: (name: string, color: number | string) => void;
  setRotation: (radians: number) => void;
  setHp: (frac: number) => void;
  setShield: (frac: number) => void;
  /** The modules around the core: they decide where the engines are and what
   *  counts as full speed. Cheap to call every frame. */
  setHull: (modules: readonly (HullCell & MassPart)[]) => void;
  /** How full a jump charge is (0 to 1), or null while not charging: a ring
   *  that draws in on the ship, for everyone to see. */
  setCharge: (frac: number | null) => void;
  /** Name and bars, for the layer over the drones. */
  marks: Container[];
  /** World-space engine trails. Add to the layer under the ships. */
  trail: Graphics;
  /** Per frame, after positioning `container`: feeds the engine flames and
   *  trails from how far the ship moved. */
  updateMotion: (dtSeconds: number) => void;
  /** How hard the engines push, 0 to about 1. */
  readonly burn: number;
}

const SIZE = MODULE_CELL;
const HALF = SIZE / 2;
/** Clipped corners set the core apart from the rounded module plates. */
const CLIP = 7;
const WELL_RADIUS = 10;
const REACTOR_RADIUS = 7.5;

/** Trails: recent poses, sampled by distance, aged out so they shrink when
 *  the ship stops. */
const TRAIL_MAX = 18;
const TRAIL_SPACING = 7;
const TRAIL_LIFE_S = 0.45;
/** Farther than this in one frame wasn't flown. */
const TELEPORT_DIST = 55;

/** How far out the charge ring starts. */
const CHARGE_RING_START = 80;

/** An upgraded engine burns bigger, but not by all it gains. */
const flameSize = (thrust: number) => (thrust > 1 ? Math.sqrt(thrust) : thrust);

/**
 * The core: a clipped plate around a reactor in the team color, the
 * brightest thing on the hull, with a notch toward the bow. The reactor
 * shrinks as the core loses HP. Also owns the engines, which sit on the
 * hull's rearmost modules (or on the core itself while it's bare).
 */
export function createShipView(fx: Fx): ShipView {
  const container = new Container({ zIndex: 10 });
  const body = new Container();
  const flames = new Container();
  const plate = new Graphics();
  const reactor = new Graphics();
  body.addChild(flames, plate, reactor);
  const chargeRing = new Graphics({ blendMode: "add" });
  container.addChild(chargeRing, body);
  const trail = new Graphics({ blendMode: "add", zIndex: -10 });

  const hpBar = createHealthBar(SIZE * 0.75);
  hpBar.container.y = -HALF + 3;
  const shieldBar = createShieldBar(SIZE * 0.75);
  shieldBar.container.y = -HALF;
  container.addChild(hpBar.container, shieldBar.container);

  const tag = new Text({
    text: "",
    style: { fontFamily: CANVAS_FONT, fontSize: 11, fill: VAGUE.fg, letterSpacing: 1 },
  });
  tag.anchor.set(0.5, 1);
  tag.alpha = 0.8;
  container.addChild(tag);

  let tagColor: number | string = VAGUE.fg;
  let tint = 0xffffff;
  let hp = 1;
  let charge: number | null = null;
  let reach = HALF;

  const redraw = () => {
    const h = HALF - 1;
    drawCorePlate(plate.clear(), tint, CLIP, 1.75);
    plate
      .circle(0, 0, WELL_RADIUS)
      .fill({ color: VAGUE.bg })
      .stroke({ color: metal(tint).edge, width: 1.25, alpha: 0.7 })
      // Bow notch: the one mark that says which way the ship points.
      .poly([h - 2.5, -5, h + 3.5, 0, h - 2.5, 5])
      .fill({ color: lighten(tint, 0.35) });

    reactor
      .clear()
      .circle(0, 0, REACTOR_RADIUS)
      .fill({ color: tint })
      .circle(0, 0, REACTOR_RADIUS * 0.5)
      .fill({ color: lighten(tint, 0.7) });

    for (const f of flames.children) drawFlame(f as Graphics, tint);
    shieldBar.setTint(shieldTint(tint));
  };

  let engines: (HullCell & MassPart)[] = [];
  /** Engines with a module right behind them: they push, but show no flame. */
  let covered = new Set<HullCell>();
  let hull: readonly MassPart[] = [];
  let seenModules: readonly HullCell[] | null = null;
  let seenCount = -1;
  const setHull: ShipView["setHull"] = (modules) => {
    if (modules === seenModules && modules.length === seenCount) return;
    seenModules = modules;
    seenCount = modules.length;
    // Clear of the hull whichever way it turns.
    reach = hullRadius(modules);
    tag.y = -reach - 8;
    hull = modules;
    // The core's own thrusters come first, and burn when no engine does.
    engines = [{ gx: 0, gy: 0, kind: "core" }, ...modules.filter((m) => m.kind === "engine")];
    covered = new Set(engines.filter((e) => modules.some((m) => m.gx === e.gx - 1 && m.gy === e.gy)));
    for (const old of flames.removeChildren()) old.destroy();
    for (const e of engines) {
      const flame = new Graphics({ blendMode: "add", visible: false });
      drawFlame(flame, tint);
      flame.position.set(e.gx * SIZE - HALF + 1, e.gy * SIZE);
      flames.addChild(flame);
    }
  };
  setHull([]);

  const pts: { x: number; y: number; cos: number; sin: number; age: number }[] = [];
  let speedSmoothed = 0;
  let burning = 0;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let clock = 0;

  const updateMotion = (dt: number) => {
    const { x, y } = container;
    if (Number.isNaN(lastX) || !container.visible) {
      lastX = x;
      lastY = y;
      pts.length = 0;
      trail.clear();
      return;
    }
    const moved = Math.hypot(x - lastX, y - lastY);
    lastX = x;
    lastY = y;
    // A jump, respawn or reconcile snap is a teleport, not motion.
    const teleported = moved > TELEPORT_DIST;
    if (teleported) pts.length = 0;
    const speed = dt > 0 && !teleported ? Math.min(moved / dt, PLAYER_SPEED * 2.5) : 0;
    speedSmoothed += (speed - speedSmoothed) * Math.min(1, dt * 10);
    clock += dt;

    // Near death the reactor stutters.
    reactor.alpha = hp > 0.25 ? 1 : 0.65 + 0.35 * Math.sin(clock * 14);
    const presence = container.alpha;
    const beat = 0.85 + 0.15 * Math.sin(clock * 2.4);
    fx.light(x, y, 34 + 6 * beat, tint, 0.38 * beat * reactor.alpha * presence);
    if (hp < 0.35) {
      fx.light(x, y, 40, INK.danger, (0.3 + 0.3 * Math.sin(clock * 9)) * presence);
      if (Math.random() < dt * 5) fx.smoke(x, y, 1, 13, 20);
    }

    chargeRing.clear();
    if (charge !== null) {
      const flicker = charge < 1 ? 1 : 0.75 + 0.25 * Math.sin(clock * 22);
      chargeRing
        .circle(0, 0, reach + 10)
        .fill({ color: tint, alpha: 0.1 * charge * flicker })
        .circle(0, 0, reach + 10 + CHARGE_RING_START * (1 - charge))
        .stroke({ color: lighten(tint, 0.5), width: 1.5 + 1.5 * charge, alpha: (0.35 + 0.55 * charge) * flicker });
      // Light gathers on it from all around.
      fx.light(x, y, reach * (0.8 + 0.7 * charge), tint, 0.5 * charge * flicker);
      if (Math.random() < dt * (20 + 50 * charge)) {
        const a = Math.random() * Math.PI * 2;
        const far = reach + 40 + 60 * Math.random();
        const life = 0.35;
        fx.emit({
          x: x + Math.cos(a) * far,
          y: y + Math.sin(a) * far,
          vx: (-Math.cos(a) * far) / life,
          vy: (-Math.sin(a) * far) / life,
          life: life * 0.9,
          size: 1.8,
          color: lighten(tint, 0.5),
          stretch: 7,
        });
      }
    }

    // Full burn at the hull's own top speed.
    const burn = Math.min(1.7, speedSmoothed / (PLAYER_SPEED * hullDragFactor(hullWeight(hull))));
    burning = burn;
    const limping = !hull.some((m) => engineThrust(m) > 0);
    const push = engines.map((e) => (e.kind === "core" ? (limping ? 0.35 : 0) : flameSize(engineThrust(e))));
    flames.children.forEach((flame, i) => {
      const p = push[i]!;
      // A hurt engine cuts in and out.
      const coughing = p > 0 && p < 0.8 && Math.sin(clock * 23 + i * 1.7) + Math.sin(clock * 9.1 + i) > 2 * p - 0.4;
      flame.visible = !covered.has(engines[i]!) && p > 0 && burn >= 0.05 && !coughing;
      flame.scale.set((4 + burn * 13 * (1 + 0.12 * Math.sin(clock * 40 + i * 2.1))) * p, (0.8 + 0.2 * burn) * p);
    });

    // Their light, on the hull around them and in what they throw out.
    const cos = Math.cos(body.rotation);
    const sin = Math.sin(body.rotation);
    engines.forEach((e, i) => {
      if (!flames.children[i]!.visible) return;
      const p = push[i]!;
      const nx = x + (e.gx * SIZE - HALF) * cos - e.gy * SIZE * sin;
      const ny = y + (e.gx * SIZE - HALF) * sin + e.gy * SIZE * cos;
      const reach = (10 + 26 * burn) * p;
      fx.streak(nx - cos * reach * 0.45, ny - sin * reach * 0.45, body.rotation, reach * 2, 15 * p, tint, 0.75 * presence);
      fx.light(nx, ny, (9 + 9 * burn) * p, lighten(tint, 0.4), 0.8 * presence);
      if (Math.random() < dt * 16 * burn * p) {
        const back = body.rotation + Math.PI + (Math.random() - 0.5) * 0.5;
        const v = 60 + 90 * Math.random();
        fx.emit({
          x: nx,
          y: ny + (Math.random() - 0.5) * 6,
          vx: Math.cos(back) * v,
          vy: Math.sin(back) * v,
          life: 0.3 + 0.3 * Math.random(),
          size: 2.2,
          endSize: 0.7,
          color: lighten(tint, 0.3),
          drag: 1.5,
        });
      }
    });

    for (const p of pts) p.age += dt;
    while (pts.length > 0 && pts[0]!.age > TRAIL_LIFE_S) pts.shift();
    const head = pts[pts.length - 1];
    if (!head || Math.hypot(head.x - x, head.y - y) >= TRAIL_SPACING) {
      pts.push({ x, y, cos: Math.cos(body.rotation), sin: Math.sin(body.rotation), age: 0 });
      if (pts.length > TRAIL_MAX) pts.shift();
    }

    trail.clear();
    for (const [n, e] of engines.entries()) {
      if (!push[n] || covered.has(e)) continue;
      const ex = e.gx * SIZE - HALF;
      const ey = e.gy * SIZE;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!;
        const b = pts[i]!;
        const life = 1 - b.age / TRAIL_LIFE_S;
        const along = i / pts.length;
        trail
          .moveTo(a.x + ex * a.cos - ey * a.sin, a.y + ex * a.sin + ey * a.cos)
          .lineTo(b.x + ex * b.cos - ey * b.sin, b.y + ex * b.sin + ey * b.cos)
          .stroke({ color: tint, width: 1 + along * 4, alpha: 0.28 * life * along, cap: "butt" });
      }
    }
  };

  return {
    container,
    setColor(hex) {
      tint = parseHexColor(hex);
      redraw();
    },
    setLocal(value) {
      container.zIndex = value ? 11 : 10;
    },
    setName(name, color) {
      if (tag.text !== name) tag.text = name;
      if (tagColor === color) return;
      tagColor = color;
      tag.style.fill = color;
    },
    setRotation(r) {
      body.rotation = r;
    },
    setHp(frac) {
      hp = frac;
      hpBar.set(frac);
      reactor.scale.set(0.45 + 0.55 * Math.max(0, Math.min(1, frac)));
    },
    setShield(frac) {
      shieldBar.set(frac);
    },
    setHull,
    setCharge(frac) {
      charge = frac;
    },
    marks: [hpBar.container, shieldBar.container, tag],
    trail,
    updateMotion,
    get burn() {
      return burning;
    },
  };
}

/** A unit-length flame pointing astern, scaled each frame by speed.
 *  Additive, so it reads as light over anything. */
function drawFlame(g: Graphics, tint: number) {
  const w = 5.5;
  g.clear()
    .poly([0, -w, -1, 0, 0, w])
    .fill({ color: lighten(tint, 0.35), alpha: 0.55 })
    .poly([0, -w * 0.5, -0.75, 0, 0, w * 0.5])
    .fill({ color: VAGUE.fg, alpha: 0.6 });
}
