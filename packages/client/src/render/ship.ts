import { Container, Graphics, Text } from "pixi.js";
import {
  HullCell,
  MODULE_CELL,
  PLAYER_SPEED,
  hullDragFactor,
  hullRadius,
  hullWeight,
  sternCells,
} from "@openspace/shared";
import { lighten, parseHexColor, shieldTint } from "./colors.js";
import { CANVAS_FONT, VAGUE } from "./palette.js";
import { createHealthBar, createShieldBar } from "./units.js";

export interface ShipView {
  /** Outer container: the game loop sets x/y but not rotation, so the
   *  HP and shield bars stay world-aligned. */
  container: Container;
  setColor: (hex: string) => void;
  setLocal: (isLocal: boolean) => void;
  /** Name tag over the hull. Your own ship goes without one. */
  setName: (name: string) => void;
  setRotation: (radians: number) => void;
  setHp: (frac: number) => void;
  setShield: (frac: number) => void;
  /** The modules around the core: they decide where the engines are and what
   *  counts as full speed. Cheap to call every frame. */
  setHull: (modules: readonly (HullCell & { kind: string })[]) => void;
  /** World-space engine trails. Add to the layer under the ships. */
  trail: Graphics;
  /** Per frame, after positioning `container`: feeds the engine flames and
   *  trails from how far the ship moved. */
  updateMotion: (dtSeconds: number) => void;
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

/**
 * The core: a clipped plate around a reactor in the team color, the
 * brightest thing on the hull, with a notch toward the bow. The reactor
 * shrinks as the core loses HP. Also owns the engines, which sit on the
 * hull's rearmost modules (or on the core itself while it's bare).
 */
export function createShipView(): ShipView {
  const container = new Container({ zIndex: 10 });
  const body = new Container();
  const glow = new Graphics();
  const flames = new Container();
  const plate = new Graphics();
  const reactor = new Graphics();
  body.addChild(glow, flames, plate, reactor);
  container.addChild(body);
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

  let tint = 0xffffff;
  let isLocal = false;
  let hp = 1;

  const redraw = () => {
    const h = HALF - 1;
    const c = h - CLIP;
    plate
      .clear()
      .poly([-c, -h, c, -h, h, -c, h, c, c, h, -c, h, -h, c, -h, -c])
      .fill({ color: VAGUE.surface })
      .stroke({ color: lighten(tint, 0.35), width: 2 })
      .circle(0, 0, WELL_RADIUS)
      .fill({ color: VAGUE.bg })
      .stroke({ color: tint, width: 1, alpha: 0.6 })
      // Bow notch: the one mark that says which way the ship points.
      .poly([h - 2.5, -5, h + 3.5, 0, h - 2.5, 5])
      .fill({ color: lighten(tint, 0.35) });

    reactor
      .clear()
      .circle(0, 0, REACTOR_RADIUS)
      .fill({ color: tint })
      .circle(0, 0, REACTOR_RADIUS * 0.5)
      .fill({ color: lighten(tint, 0.7) });

    glow.clear();
    if (isLocal) {
      // Soft ground glow so your own ship stands out inside its swarm.
      for (const [r, a] of [[38, 0.05], [28, 0.07], [20, 0.09]] as const) {
        glow.circle(0, 0, r).fill({ color: tint, alpha: a });
      }
    }
    for (const f of flames.children) drawFlame(f as Graphics, tint);
    shieldBar.setTint(shieldTint(tint));
  };

  let engines: HullCell[] = [];
  let cruiseSpeed = PLAYER_SPEED;
  let seenModules: readonly HullCell[] | null = null;
  let seenCount = -1;
  const setHull: ShipView["setHull"] = (modules) => {
    if (modules === seenModules && modules.length === seenCount) return;
    seenModules = modules;
    seenCount = modules.length;
    // Clear of the hull whichever way it turns.
    tag.y = -hullRadius(modules) - 8;
    // The glow would only wash over the modules, and a hull needs no help.
    glow.visible = modules.length === 0;
    cruiseSpeed = PLAYER_SPEED * hullDragFactor(hullWeight(modules));
    // Engine modules burn wherever they are; the rearmost cells always do.
    engines = sternCells(modules);
    for (const m of modules) {
      if (m.kind === "engine" && !engines.some((e) => e.gx === m.gx && e.gy === m.gy)) engines.push(m);
    }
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
    // A respawn or reconcile snap is a teleport, not motion.
    if (moved > 120) pts.length = 0;
    const speed = dt > 0 ? Math.min(moved / dt, PLAYER_SPEED * 2.5) : 0;
    speedSmoothed += (speed - speedSmoothed) * Math.min(1, dt * 10);
    clock += dt;

    // Near death the reactor stutters.
    reactor.alpha = hp > 0.25 ? 1 : 0.65 + 0.35 * Math.sin(clock * 14);

    // Full burn at the hull's own top speed; a dash goes past it.
    const burn = Math.min(1.7, speedSmoothed / cruiseSpeed);
    flames.children.forEach((flame, i) => {
      flame.visible = burn >= 0.05;
      flame.scale.set(4 + burn * 13 * (1 + 0.12 * Math.sin(clock * 40 + i * 2.1)), 0.8 + 0.2 * burn);
    });

    for (const p of pts) p.age += dt;
    while (pts.length > 0 && pts[0]!.age > TRAIL_LIFE_S) pts.shift();
    const head = pts[pts.length - 1];
    if (!head || Math.hypot(head.x - x, head.y - y) >= TRAIL_SPACING) {
      pts.push({ x, y, cos: Math.cos(body.rotation), sin: Math.sin(body.rotation), age: 0 });
      if (pts.length > TRAIL_MAX) pts.shift();
    }

    trail.clear();
    for (const e of engines) {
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
      isLocal = value;
      container.zIndex = value ? 11 : 10;
      redraw();
    },
    setName(name) {
      if (tag.text !== name) tag.text = name;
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
    trail,
    updateMotion,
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
