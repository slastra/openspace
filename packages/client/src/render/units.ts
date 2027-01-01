import { Container, Graphics } from "pixi.js";
import { UNIT_KIND_META, UNIT_SIZE, fleetCore, droneStats } from "@openspace/shared";
import { lighten, parseHexColor, shieldTint } from "./colors.js";
import { CORE_COLOR, INK, VAGUE, meterColor } from "./palette.js";
import { drawGem } from "./minerals.js";
import { bakedSprite, showBaked } from "./bake.js";
import { metal } from "./module-art.js";

export interface UnitView {
  /** Outer container — game loop sets x/y; never rotated so HP bars stay world-aligned. */
  container: Container;
  /** A shielder's bubble: a dome over what it covers. Drawn at its brightest;
   *  the unit dims it by how much it has left, and lights it up on a hit. */
  bubble: Container | null;
  /** Rotates the inner hull only. Pass radians (0 = facing +x). */
  setRotation: (radians: number) => void;
  setHp: (frac: number) => void;
  setShield: (frac: number) => void;
  /** How full a miner is, and of which ore, as `oreIndex` numbers them. */
  setCargo: (frac: number, ore: number) => void;
  /** Its level from its ship's cores: marks across its tail in their color. */
  setLevel: (level: number) => void;
}

/** A drone's level, across its tail in the color of the cores that gave it:
 *  a bar for every three levels (a whole core's worth) and a dot for each one
 *  over, so twelve levels read as four bars. */
function withMarks(body: Container, kind: string, level: number): Container {
  const core = fleetCore(kind);
  if (!core || level <= 0) return body;
  const marks = new Graphics();
  const bars = Math.floor(level / 3);
  const dots = level % 3;
  let x = -12;
  for (let i = 0; i < bars; i++, x -= 3.4) marks.rect(x - 1, -4.2, 2, 8.4);
  for (let i = 0; i < dots; i++) marks.circle(x - 0.4, (i - (dots - 1) / 2) * 4.4, 1.5);
  marks.fill({ color: lighten(CORE_COLOR[core], 0.25) }).stroke({ color: VAGUE.bg, width: 1.1, alignment: 0 });
  body.addChild(marks);
  return body;
}

/** The medic's green, bright enough for so small a cross. */
const mixHeal = lighten(INK.heal, 0.25);

function bodyOf(g: Graphics): Container {
  const body = new Container();
  body.addChild(g);
  return body;
}

const warnedUnknownKinds = new Set<string>();

/** One drawing function per unit kind. Each returns the hull facing +x
 *  with its origin at the pivot, in the given team tint. */
const UNIT_BODIES: Record<string, (tint: number) => Container> = {
  rammer: drawRammer,
  miner: drawMiner,
  laser: drawLaser,
  repair: drawRepair,
  gunner: drawGunner,
  shielder: drawShielder,
};

/**
 * The vector drawing of a unit kind's hull, with no bars and no aura: what
 * gets baked into the in-world sprite and snapshotted for build-card icons.
 * Unknown kinds fall back to the rammer so a new server kind doesn't crash
 * old clients; we warn once per kind so a missing drawing surfaces in the
 * console instead of looking like "the laser drone renders as a diamond."
 */
export function createUnitBody(kind: string, color: string): Container {
  let draw = UNIT_BODIES[kind];
  if (!draw) {
    if (!warnedUnknownKinds.has(kind)) {
      warnedUnknownKinds.add(kind);
      console.warn(`[units] no drawing for kind "${kind}", falling back to rammer`);
    }
    draw = drawRammer;
  }
  return draw(parseHexColor(color));
}

/** A bubble is 260u across and soft; it holds up at half the usual detail,
 *  at a quarter of the memory. */
const BUBBLE_DETAIL = 2;

/**
 * In-world unit view: the kind's body baked once per (kind, color) into a
 * texture and drawn as one sprite, plus the HP/shield bars (hidden until
 * needed) and, for shielders, the bubble.
 */
export function createUnitSpriteView(kind: string, color: string): UnitView {
  const container = new Container();
  const tint = parseHexColor(color);
  const reach = UNIT_KIND_META[kind]?.shieldRange ?? 0;
  const bubble = reach > 0 ? bakedSprite(`bubble|${kind}|${color}`, () => buildBubble(reach, tint), BUBBLE_DETAIL) : null;
  const body = bakedSprite(`unit|${kind}|${color}`, () => createUnitBody(kind, color));
  container.addChild(body);
  let nugget: Graphics | null = null;
  let carried = 0;
  if (UNIT_KIND_META[kind]?.cargo) {
    nugget = new Graphics();
    drawGem(nugget, 0, 0, 9.5, Math.random);
    nugget.visible = false;
    container.addChild(nugget);
  }
  const meters = attachMeters(container, UNIT_SIZE * (kind === "rammer" ? 0.75 : 0.85), tint);
  let shown = 0;
  return {
    container,
    bubble,
    setLevel(level) {
      if (level === shown) return;
      shown = level;
      // A hardened bubble wears a second rim.
      if (bubble) {
        const hard = droneStats(kind, level).hitCap !== Infinity;
        showBaked(bubble, `bubble|${kind}|${color}${hard ? "|hard" : ""}`, () => buildBubble(reach, tint, hard), BUBBLE_DETAIL);
      }
      if (level < 1) showBaked(body, `unit|${kind}|${color}`, () => createUnitBody(kind, color));
      else showBaked(body, `unit|${kind}|${color}|${level}`, () => withMarks(createUnitBody(kind, color), kind, level));
    },
    setRotation(r) {
      body.rotation = r;
    },
    setHp: meters.hp,
    setShield: meters.shield,
    setCargo(frac, ore) {
      if (!nugget) return;
      if (frac > 0 && ore !== carried) {
        carried = ore;
        drawGem(nugget.clear(), 0, 0, 9.5, Math.random, ore);
      }
      nugget.visible = frac > 0;
      nugget.scale.set(0.35 + 0.65 * Math.min(1, frac));
    },
  };
}

/** A shielder's bubble at full glow, in its owner's shield color so that
 *  overlapping fleets show whose cover is whose: a rim, a faint body, and
 *  honeycomb that thickens toward the rim, which is what makes it a dome. */
function buildBubble(radius: number, tint: number, hard = false): Container {
  const color = shieldTint(tint);
  const g = new Graphics();
  g.circle(0, 0, radius).fill({ color, alpha: 0.1 });
  const cell = 15;
  const across = cell * Math.sqrt(3);
  for (let row = -Math.ceil(radius / (cell * 1.5)); row * cell * 1.5 <= radius; row++) {
    for (let col = -Math.ceil(radius / across) - 1; col * across <= radius + across; col++) {
      const x = col * across + (row % 2 ? across / 2 : 0);
      const y = row * cell * 1.5;
      const out = Math.hypot(x, y) / radius;
      if (out > 0.93 || out < 0.3) continue;
      const points: number[] = [];
      for (let k = 0; k < 6; k++) points.push(x + Math.sin((k * Math.PI) / 3) * cell, y + Math.cos((k * Math.PI) / 3) * cell);
      g.poly(points).stroke({ color, width: 1, alpha: 0.5 * out ** 3 });
    }
  }
  g.circle(0, 0, radius - 3).stroke({ color, width: 5, alpha: 0.18 });
  if (hard) g.circle(0, 0, radius - 8).stroke({ color, width: 2, alpha: 0.7 });
  g.circle(0, 0, radius).stroke({ color, width: 1.5, alpha: 0.95 });
  return bodyOf(g);
}

/** Rammer: a dart with swept wings around a live warhead. */
function drawRammer(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  g.poly([11, 0, 1, -4.5, -8, -8.5, -5.5, -2.5, -8, 0, -5.5, 2.5, -8, 8.5, 1, 4.5])
    .fill({ color: m.raised })
    .stroke({ color: m.edge, width: 1.3, join: "round" });
  g.poly([11, 0, 1, -4.5, -5.5, 0]).fill({ color: m.bold });
  g.circle(1.5, 0, 2.4).fill({ color: INK.hot }).circle(1.9, 0, 1.1).fill({ color: m.shine });
  return bodyOf(g);
}

/**
 * Attach the standard HP + shield bar pair to a unit view container. The
 * shield bar takes a pale tint of the owner's color.
 */
function attachMeters(
  container: Container,
  baseY: number,
  tint: number,
): { hp: (f: number) => void; shield: (f: number) => void } {
  const hpBar = createHealthBar(UNIT_SIZE - 2, 2);
  hpBar.container.position.set(0, -baseY);
  const shieldBar = createShieldBar(UNIT_SIZE - 2, 1.5);
  shieldBar.setTint(shieldTint(tint));
  shieldBar.container.position.set(0, -baseY - 3);
  // A bar is only in the scene graph while it shows: Pixi updates the
  // transform of every child of a moving container each frame, visible or
  // not, and most units show no bars most of the time.
  const sync = (bar: MeterBar) => {
    const show = bar.container.visible;
    if (show && !bar.container.parent) container.addChild(bar.container);
    else if (!show && bar.container.parent) container.removeChild(bar.container);
  };
  return {
    hp(f) {
      hpBar.set(f);
      sync(hpBar);
    },
    shield(f) {
      shieldBar.set(f);
      sync(shieldBar);
    },
  };
}

/** Miner: a stout hauler with a drill at the front and a hold in the middle,
 *  where the nugget it carries sits. */
function drawMiner(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  // Grabber arms, folded forward.
  for (const s of [-1, 1]) g.moveTo(-2, s * 6.5).lineTo(5, s * 9.8).lineTo(10.5, s * 5.6);
  g.stroke({ color: m.edge, width: 1.8, join: "round", cap: "round" });
  g.poly([5, -7.5, 8, 0, 5, 7.5, -5, 7.5, -9, 4, -9, -4, -5, -7.5])
    .fill({ color: m.raised })
    .stroke({ color: m.edge, width: 1.3, join: "round" });
  g.poly([13, 0, 7, -3, 7, 3]).fill({ color: m.shine });
  g.circle(-0.5, 0, 4.9).fill({ color: m.pit }).stroke({ color: m.edge, width: 0.9, alpha: 0.7 });
  g.circle(-0.5, 0, 1.7).fill({ color: INK.mineral });
  return bodyOf(g);
}

/** Laser: a long needle with fins well back and a hot lens at the tip. */
function drawLaser(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  g.poly([-3, -2.5, -9.5, -7.5, -7, 0, -9.5, 7.5, -3, 2.5]).fill({ color: m.raised }).stroke({ color: m.edge, width: 1.1, join: "round" });
  g.poly([10, -1.7, 10, 1.7, -4, 4.2, -7.5, 0, -4, -4.2]).fill({ color: m.bold }).stroke({ color: m.edge, width: 1.2, join: "round" });
  g.moveTo(-3, 0).lineTo(8, 0).stroke({ color: m.shine, width: 1.1 });
  g.circle(10.5, 0, 2.3).fill({ color: INK.hot }).circle(10.9, 0, 1).fill({ color: 0xffffff });
  return bodyOf(g);
}

/** Repair drone: a rounded tender with two arms and a green cross. */
function drawRepair(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  for (const s of [-1, 1]) g.moveTo(1, s * 5.5).lineTo(6.5, s * 8.2).lineTo(10.5, s * 6);
  g.stroke({ color: m.edge, width: 1.5, join: "round", cap: "round" });
  g.roundRect(-9, -6, 17.5, 12, 5.5).fill({ color: m.raised }).stroke({ color: m.edge, width: 1.3 });
  g.rect(-1.9, -4.6, 3.6, 9.2).rect(-4.7, -1.8, 9.2, 3.6).fill({ color: mixHeal });
  return bodyOf(g);
}

/** Gunner: blunt and square-shouldered behind one thick barrel. */
function drawGunner(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  g.rect(3, -2.4, 9, 4.8).fill({ color: m.edge }).rect(3, -2.4, 9, 1.6).fill({ color: m.shine });
  g.rect(10.5, -3, 2.4, 6).fill({ color: VAGUE.amber });
  g.poly([4.5, -4, 1.5, -7.5, -6, -8, -9, -4.5, -7, 0, -9, 4.5, -6, 8, 1.5, 7.5, 4.5, 4])
    .fill({ color: m.raised })
    .stroke({ color: m.edge, width: 1.3, join: "round" });
  g.poly([3, -2.6, -4, -4, -4, 4, 3, 2.6]).fill({ color: m.bold });
  return bodyOf(g);
}

/** Shielder: a disc with its emitter ring standing off the hull. Its reach is
 *  drawn by `createUnitSpriteView`, outside the body, so it stays out of the
 *  icon and doesn't turn with the hull. */
function drawShielder(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  for (let i = 0; i < 3; i++) {
    const from = -0.7 + (i * Math.PI * 2) / 3;
    g.moveTo(Math.cos(from) * 10.2, Math.sin(from) * 10.2).arc(0, 0, 10.2, from, from + 1.4);
  }
  g.stroke({ color: shieldTint(tint), width: 1.8, cap: "round" });
  g.circle(0, 0, 7.2).fill({ color: m.raised }).stroke({ color: m.edge, width: 1.2 });
  g.poly([-3.2, -3.4, 3.2, -3.4, 3.2, 0.6, 0, 4.2, -3.2, 0.6]).fill({ color: m.shine });
  return bodyOf(g);
}

interface MeterBar {
  container: Container;
  set: (frac: number) => void;
}

/**
 * HP bar that only shows while the owner is hurt. A full-health swarm
 * otherwise reads as a field of green dashes. The fill is drawn once and
 * scaled/tinted, so a change never rebuilds geometry.
 */
export function createHealthBar(width: number, height: number = 3): MeterBar {
  const container = new Container();
  const bg = new Graphics();
  const fg = new Graphics();
  bg.rect(-width / 2 - 0.5, -0.5, width + 1, height + 1).fill({ color: VAGUE.bg, alpha: 0.8 });
  fg.rect(0, 0, width, height).fill({ color: 0xffffff, alpha: 0.95 });
  fg.position.set(-width / 2, 0);
  container.addChild(bg);
  container.addChild(fg);
  container.visible = false;
  let lastFrac = -1;
  return {
    container,
    set(frac) {
      const clamped = frac < 0 ? 0 : frac > 1 ? 1 : frac;
      if (clamped === lastFrac) return;
      lastFrac = clamped;
      container.visible = clamped < 1;
      fg.scale.x = clamped;
      fg.tint = meterColor(clamped);
    },
  };
}

/**
 * Shield bar — same width as the HP bar, in a pale tint of the owner's
 * color (set with `setTint`) so it can't be read as hull. Stays invisible
 * until the unit actually has shield (so unshielded kinds show no clutter).
 * Like the HP bar, the fill is drawn once and scaled: redrawing geometry
 * would re-batch the whole unit layer on every shield tick.
 */
export function createShieldBar(width: number, height: number = 2): MeterBar & { setTint: (color: number) => void } {
  const container = new Container();
  const fg = new Graphics();
  fg.rect(0, 0, width, height).fill({ color: 0xffffff, alpha: 0.9 });
  fg.position.set(-width / 2, 0);
  container.addChild(fg);
  container.visible = false;
  let lastFrac = -1;
  return {
    container,
    setTint(color) {
      fg.tint = color;
    },
    set(frac) {
      const clamped = frac < 0 ? 0 : frac > 1 ? 1 : frac;
      if (clamped === lastFrac) return;
      lastFrac = clamped;
      container.visible = clamped > 0;
      fg.scale.x = clamped;
    },
  };
}

