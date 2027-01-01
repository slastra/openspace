import { Container, Graphics } from "pixi.js";
import { MODULE_CELL, SAW_OFFSET } from "@openspace/shared";
import { lighten, mix } from "./colors.js";
import { LIGHT } from "./light.js";
import { INK, VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";

const SIZE = MODULE_CELL;
const HALF = SIZE / 2;

/** The metal of a ship in the tones it is painted in, dark to bright. Ships
 *  turn, so light falls on them evenly: edges catch it, recesses don't. */
export function metal(tint: number) {
  return {
    /** Recesses and what's behind the plates. */
    pit: mix(VAGUE.bg, tint, 0.06),
    deep: mix(VAGUE.surface, tint, 0.12),
    plate: mix(VAGUE.surface, tint, 0.19),
    raised: mix(VAGUE.surface, tint, 0.37),
    bold: mix(VAGUE.surface, tint, 0.66),
    edge: lighten(tint, 0.3),
    shine: lighten(tint, 0.65),
  };
}
type Metal = ReturnType<typeof metal>;

/** A module's body, bow toward +x, one cell in size. Levels change its
 *  build, so what a ship can do shows on the outside. */
export function drawModuleBody(kind: string, tint: number, level: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  const draw = BODIES[kind] ?? drawHull;
  if (kind !== "subcore") drawPlate(g, m);
  draw(g, m, level, tint);
  const body = new Container();
  body.addChild(g);
  return body;
}

/** A fresh module as a drawing: what the build cards show. */
export function drawModule(kind: string, tint: number): Container {
  const body = drawModuleBody(kind, tint, 1);
  const barrel = BARRELS[kind];
  if (barrel) body.addChild(barrel(tint, 1));
  const works = WORKS[kind];
  if (works) body.addChild(works.draw(tint, 1));
  const blade = BLADES[kind]?.(tint, 1);
  if (blade) {
    blade.x = SAW_OFFSET;
    body.addChild(blade);
  }
  return body;
}

/** What stands for a kind in the build bar: the part as built, or for a saw
 *  its blade alone, which is what you know it by. */
export function drawModuleIcon(kind: string, tint: number): Container {
  return BLADES[kind]?.(tint, 1) ?? drawModule(kind, tint);
}

/** Guns: the part that reaches past the cell, drawn over the whole ship. */
export const BARRELS: Record<string, ((tint: number, level: number) => Container) | undefined> = {
  turret: drawTurretBarrel,
  cannon: drawCannonBarrel,
  saw: drawSawArm,
};

/** Saws: the blade, which turns about its own middle at the end of the arm. */
export const BLADES: Record<string, ((tint: number, level: number) => Container) | undefined> = {
  saw: drawSawBlade,
};

/** What keeps moving on a module that is working: `turn` is radians a second
 *  it goes round, `breathe` how far it dims and brightens (0 to 1). */
export const WORKS: Record<string, { draw: (tint: number, level: number) => Container; turn: number; breathe: number } | undefined> = {
  shield: { draw: drawShieldField, turn: 0.55, breathe: 0.25 },
  medbay: { draw: drawMedbayGlow, turn: 0, breathe: 0.75 },
};

const BODIES: Record<string, (g: Graphics, m: Metal, level: number, tint: number) => void> = {
  hull: drawHull,
  armor: drawArmor,
  turret: drawTurretBase,
  cannon: drawCannon,
  saw: drawSaw,
  engine: drawEngine,
  bay: drawBay,
  medbay: drawMedbay,
  shield: drawShield,
  subcore: drawSubcore,
};

/** The deck under a module: it meets its neighbors edge to edge, with a
 *  seam where the panels join. */
function drawPlate(g: Graphics, m: Metal) {
  g.rect(-HALF, -HALF, SIZE, SIZE).fill({ color: m.pit });
  g.rect(-HALF + 0.75, -HALF + 0.75, SIZE - 1.5, SIZE - 1.5).fill({ color: m.plate });
  g.rect(-HALF + 1.5, -HALF + 1.5, SIZE - 3, SIZE - 3).stroke({ color: m.edge, width: 0.75, alpha: 0.3 });
}

function bolts(g: Graphics, at: number, r: number, color: number, alpha = 1) {
  for (const x of [-at, at]) for (const y of [-at, at]) g.circle(x, y, r);
  g.fill({ color, alpha });
}

/** Open framework: visibly the weak link between heavier pieces. */
function drawHull(g: Graphics, m: Metal) {
  // Four openings with the struts between them left standing.
  const o = 10.5;
  const s = 2.6;
  g.poly([-o + s, -o, o - s, -o, 0, -s]).poly([-o + s, o, o - s, o, 0, s]).poly([-o, -o + s, -o, o - s, -s, 0]).poly([o, -o + s, o, o - s, s, 0]);
  g.fill({ color: m.pit }).stroke({ color: m.edge, width: 0.75, alpha: 0.35 });
  g.circle(0, 0, 3.2).fill({ color: m.raised }).stroke({ color: m.edge, width: 0.75, alpha: 0.6 });
  bolts(g, 12.2, 1, m.edge, 0.6);
}

/** A slab bolted on top, one more layer to it per level. */
function drawArmor(g: Graphics, m: Metal, level: number) {
  const slab = (r: number, clip: number, fill: number) => {
    const c = r - clip;
    g.poly([-c, -r, c, -r, r, -c, r, c, c, r, -c, r, -r, c, -r, -c]).fill({ color: fill });
    g.poly([-c, -r, c, -r, r, -c, r, c, c, r, -c, r, -r, c, -r, -c]).stroke({ color: m.edge, width: 1, alpha: 0.75, alignment: 1 });
  };
  slab(15, 4, m.raised);
  if (level < 2) {
    for (const x of [-5, 0, 5]) g.moveTo(x - 4, 8).lineTo(x + 4, -8);
    g.stroke({ color: m.pit, width: 1.75, alpha: 0.55 });
  } else {
    slab(11, 4, m.bold);
    if (level > 2) slab(6.5, 2.5, m.edge);
  }
  bolts(g, 11.2, 1.1, m.shine, 0.85);
}

function drawTurretBase(g: Graphics, m: Metal) {
  bolts(g, 12, 1.1, m.edge, 0.7);
  g.circle(0, 0, 12.5).fill({ color: m.pit });
  g.circle(0, 0, 11.5).fill({ color: m.deep }).stroke({ color: m.edge, width: 1.25, alpha: 0.8 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.moveTo(Math.cos(a) * 8.6, Math.sin(a) * 8.6).lineTo(Math.cos(a) * 10.4, Math.sin(a) * 10.4);
  }
  g.stroke({ color: m.edge, width: 0.75, alpha: 0.45 });
}

/** The part of a turret that aims: one barrel, two, then two heavy ones. */
function drawTurretBarrel(tint: number, level: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  const w = level > 2 ? 3.6 : 3;
  const rows = level > 1 ? [-3.1, 3.1] : [0];
  for (const y of rows) {
    const h = rows.length > 1 ? w : 4.4;
    g.rect(2, y - h / 2 - 0.75, 15.5, h + 1.5).fill({ color: m.pit });
    g.rect(2, y - h / 2, 15, h).fill({ color: m.edge });
    g.rect(2, y - h / 2, 15, h * 0.35).fill({ color: m.shine });
    g.rect(15, y - h / 2 - 0.6, 3, h + 1.2).fill({ color: INK.hot });
  }
  // The housing, blunt toward the target.
  const r = level > 2 ? 8 : 7;
  g.poly([-r, -r * 0.6, -r * 0.4, -r, r * 0.6, -r * 0.75, r, -r * 0.3, r, r * 0.3, r * 0.6, r * 0.75, -r * 0.4, r, -r, r * 0.6])
    .fill({ color: m.bold })
    .stroke({ color: m.shine, width: 1, alpha: 0.8 });
  g.circle(-0.5, 0, 2.4).fill({ color: m.shine });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** The breech. */
function drawCannon(g: Graphics, m: Metal) {
  g.rect(-13, -10.5, 17, 21).fill({ color: m.raised }).stroke({ color: m.edge, width: 1, alpha: 0.8 });
  for (const y of [-6.5, 6.5]) g.rect(-10.5, y - 1.5, 11, 3);
  g.fill({ color: m.pit, alpha: 0.7 });
}

/** One long barrel fixed to the hull: only turning the ship aims it. */
function drawCannonBarrel(tint: number, level: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  const w = 7 + level;
  g.rect(-4, -w / 2 - 1, 22, w + 2).fill({ color: m.pit });
  g.rect(-4, -w / 2, 21, w).fill({ color: m.edge });
  g.rect(-4, -w / 2, 21, w * 0.3).fill({ color: m.shine });
  // A cooling band per level.
  for (let i = 0; i < level; i++) g.rect(1 + i * 4.2, -w / 2 - 1.2, 2, w + 2.4);
  g.fill({ color: m.bold });
  g.rect(15.5, -w / 2 - 1.75, 3.5, w + 3.5).fill({ color: INK.hot });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** The motor: a squat housing with cooling slots, set back from the blade. */
function drawSaw(g: Graphics, m: Metal) {
  g.rect(-13, -9.5, 15, 19).fill({ color: m.raised }).stroke({ color: m.edge, width: 1, alpha: 0.8 });
  for (const y of [-5.5, 0, 5.5]) g.rect(-10.5, y - 1, 9, 2);
  g.fill({ color: m.pit, alpha: 0.7 });
  g.rect(2, -11.5, 2.5, 23).fill({ color: INK.warn, alpha: 0.6 });
}

/** The arm that holds the blade out past the edge of the cell. */
function drawSawArm(tint: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  g.rect(0, -3.5, SAW_OFFSET, 7).fill({ color: m.pit });
  g.rect(0, -2.5, SAW_OFFSET, 5).fill({ color: m.bold });
  g.rect(0, -2.5, SAW_OFFSET, 1.5).fill({ color: m.shine, alpha: 0.7 });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** A toothed disc, a little bigger with each level. The slots are there so
 *  that it shows when it turns. */
function drawSawBlade(tint: number, level: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  const r = 13 + level;
  const teeth = 12 + level * 2;
  const points: number[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const b = a + ((Math.PI * 2) / teeth) * 0.8;
    points.push(Math.cos(a) * r, Math.sin(a) * r, Math.cos(b) * (r - 3.4), Math.sin(b) * (r - 3.4));
  }
  g.poly(points).fill({ color: m.edge }).stroke({ color: INK.hot, width: 1, alpha: 0.9, join: "round" });
  g.circle(0, 0, r - 5).stroke({ color: m.pit, width: 1, alpha: 0.7 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    g.moveTo(Math.cos(a) * 5.5, Math.sin(a) * 5.5).lineTo(Math.cos(a + 0.5) * (r - 6), Math.sin(a + 0.5) * (r - 6));
  }
  g.stroke({ color: m.pit, width: 1.8, cap: "round" });
  g.circle(0, 0, 3.6).fill({ color: m.bold }).stroke({ color: m.pit, width: 1 });
  g.circle(0, 0, 1.3).fill({ color: m.shine });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** Coils forward, nozzle astern: a wide single, then two and three. */
function drawEngine(g: Graphics, m: Metal, level: number) {
  g.rect(-4, -11.5, 17, 23).fill({ color: m.raised }).stroke({ color: m.edge, width: 1, alpha: 0.7 });
  for (const x of [-0.5, 4, 8.5]) g.rect(x, -9, 2.4, 18);
  g.fill({ color: m.bold });
  for (const x of [-0.5, 4, 8.5]) g.rect(x + 0.3, -9, 0.8, 18);
  g.fill({ color: m.shine, alpha: 0.6 });
  const count = Math.min(3, level);
  const half = 11 / count;
  for (let i = 0; i < count; i++) {
    const y = (i - (count - 1) / 2) * half * 2;
    const w = half - 0.6;
    g.poly([-4, y - w * 0.5, -15.5, y - w, -15.5, y + w, -4, y + w * 0.5])
      .fill({ color: m.edge })
      .stroke({ color: m.pit, width: 0.75 });
    g.poly([-9, y - w * 0.42, -15.5, y - w * 0.66, -15.5, y + w * 0.66, -9, y + w * 0.42]).fill({ color: m.pit });
  }
}

/** Launch doors: two leaves with a gap, and runway lights that point out. */
function drawBay(g: Graphics, m: Metal, level: number) {
  g.rect(-13, -13, 26, 26).fill({ color: m.pit });
  for (const s of [-1, 1]) {
    g.rect(-12, s > 0 ? 1.2 : -12, 24, 10.8).fill({ color: m.raised }).stroke({ color: m.edge, width: 0.9, alpha: 0.75 });
    for (let i = 0; i <= level; i++) {
      const x = -5.5 + i * 4.6;
      g.poly([x - 1.5, s * 6.6 - 3.4, x + 1.6, s * 6.6, x - 1.5, s * 6.6 + 3.4, x - 0.2, s * 6.6]);
    }
    g.fill({ color: m.shine, alpha: 0.9 });
  }
  g.rect(-12, -0.75, 24, 1.5).fill({ color: INK.warn, alpha: 0.55 });
}

function drawMedbay(g: Graphics, m: Metal, level: number) {
  g.rect(-12, -12, 24, 24).fill({ color: m.deep }).stroke({ color: m.edge, width: 1, alpha: 0.7 });
  const arm = 7.5 + level * 0.6;
  const w = 2.7 + level * 0.3;
  g.poly([-w, -arm, w, -arm, w, -w, arm, -w, arm, w, w, w, w, arm, -w, arm, -w, w, -arm, w, -arm, -w, -w, -w])
    .fill({ color: VAGUE.fg })
    .stroke({ color: INK.heal, width: 1.5, alignment: 0 });
  for (let i = 1; i < level; i++) g.circle(0, 0, arm + 0.6 + i * 1.6).stroke({ color: INK.heal, width: 0.9, alpha: 0.7 });
}

/** The light a medbay gives off, which comes and goes like breath. */
function drawMedbayGlow(_tint: number, level: number): Container {
  const g = new Graphics();
  const arm = 7.5 + level * 0.6;
  const w = 2.7 + level * 0.3;
  g.rect(-11, -11, 22, 22).fill({ color: INK.heal, alpha: 0.14 });
  g.poly([-w, -arm, w, -arm, w, -w, arm, -w, arm, w, w, w, w, arm, -w, arm, -w, w, -arm, w, -arm, -w, -w, -w]).stroke({ color: lighten(INK.heal, 0.35), width: 1.25, alignment: 0 });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** An emitter in its well. Its field is drawn apart, since that turns. */
function drawShield(g: Graphics, m: Metal) {
  g.circle(0, 0, 13).fill({ color: m.pit }).stroke({ color: m.edge, width: 1, alpha: 0.6 });
  g.circle(0, 0, 3.8).fill({ color: m.bold }).circle(0, 0, 2.4).fill({ color: m.shine });
}

/** The field opening around an emitter: a ring more of it with each level,
 *  each set a little further round than the one inside it. */
function drawShieldField(tint: number, level: number): Container {
  const m = metal(tint);
  const g = new Graphics();
  [6.4, 9, 11.6].slice(0, level + 1).forEach((r, ring) => {
    for (let i = 0; i < 3; i++) {
      const from = -2.6 + ring * 0.5 + (i * Math.PI * 2) / 3;
      g.moveTo(Math.cos(from) * r, Math.sin(from) * r).arc(0, 0, r, from, from + 1.5);
    }
  });
  g.stroke({ color: m.edge, width: 1.6 });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** The ship's own core in small: clipped plate, well, reactor. */
function drawSubcore(g: Graphics, m: Metal, _level: number, tint: number) {
  drawCorePlate(g, tint, 6, 1.75);
  g.circle(0, 0, 9.5).fill({ color: VAGUE.bg }).stroke({ color: m.edge, width: 1, alpha: 0.6 });
  g.circle(0, 0, 5.5).fill({ color: tint }).circle(0, 0, 2.75).fill({ color: m.shine });
}

/** The clipped plate that sets cores apart from modules. */
export function drawCorePlate(g: Graphics, tint: number, clip: number, stroke: number) {
  const m = metal(tint);
  const ring = (h: number, k: number) => {
    const c = h - k;
    return g.poly([-c, -h, c, -h, h, -c, h, c, c, h, -c, h, -h, c, -h, -c]);
  };
  ring(HALF - 1, clip).fill({ color: m.raised }).stroke({ color: m.edge, width: stroke });
  // Panel lines running in to the well.
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    g.moveTo(Math.cos(a) * 10, Math.sin(a) * 10).lineTo(Math.cos(a) * 14, Math.sin(a) * 14);
  }
  g.stroke({ color: m.pit, width: 1.25, alpha: 0.8 });
}

/** Scorch marks and cracks: `heavy` once a part is close to going. */
export function drawDamage(variant: number, heavy: boolean): Container {
  const rng = mulberry32(911 + variant * 77);
  const g = new Graphics();
  const spots = heavy ? 4 : 2;
  for (let i = 0; i < spots; i++) {
    const x = (rng() - 0.5) * 18;
    const y = (rng() - 0.5) * 18;
    const r = 3 + rng() * (heavy ? 4 : 2.5);
    for (const k of [1, 0.7, 0.42]) g.circle(x, y, r * k).fill({ color: 0x0b0b0d, alpha: 0.3 });
  }
  for (let i = 0; i < (heavy ? 5 : 2); i++) {
    let x = (rng() - 0.5) * 14;
    let y = (rng() - 0.5) * 14;
    let a = rng() * Math.PI * 2;
    g.moveTo(x, y);
    for (let k = 0; k < 3; k++) {
      a += (rng() - 0.5) * 1.6;
      x = Math.max(-14, Math.min(14, x + Math.cos(a) * 5));
      y = Math.max(-14, Math.min(14, y + Math.sin(a) * 5));
      g.lineTo(x, y);
    }
  }
  g.stroke({ color: 0x08080a, width: 1.2, alpha: 0.85 });
  // Keeps every variant the same size, so they line up.
  g.rect(-HALF, -HALF, SIZE, SIZE).fill({ color: 0, alpha: 0.001 });
  const body = new Container();
  body.addChild(g);
  return body;
}

/** Everything on a ship as one dark shape with a bright rim, under its
 *  modules: what makes a pile of cells read as a vessel. Inner corners are
 *  braced so the outline has slopes to it, not only steps. */
export function drawSilhouette(g: Graphics, cells: readonly { gx: number; gy: number }[], tint: number) {
  g.clear();
  const has = new Set(cells.map((c) => `${c.gx},${c.gy}`));
  const pass = (grow: number, brace: number, color: number, alpha: number) => {
    for (const { gx, gy } of cells) {
      const x = gx * SIZE;
      const y = gy * SIZE;
      g.rect(x - HALF - grow, y - HALF - grow, SIZE + grow * 2, SIZE + grow * 2);
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        // The corner between this cell and the one diagonal to it.
        if (has.has(`${gx + dx},${gy}`) || !has.has(`${gx + dx},${gy + dy}`)) continue;
        const cx = x + dx * HALF;
        const cy = y + dy * HALF;
        g.poly([cx, cy, cx + dx * brace, cy, cx, cy - dy * brace]);
      }
    }
    g.fill({ color, alpha });
  };
  const m = metal(tint);
  pass(2.6, 13.5, m.edge, 1);
  pass(1.1, 10.5, m.deep, 1);
}

/** The ways a hull's edges can face, on its own grid. */
const FACINGS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const RIM_LIT = 0.5;
const RIM_SHADED = 0.6;

export interface HullLight {
  container: Container;
  /** Lay it out for these cells. */
  draw: (cells: readonly { gx: number; gy: number }[]) => void;
  /** Light it for a hull turned this way. */
  turn: (rotation: number) => void;
}

/**
 * Light on a ship from where it falls on the rocks. A ship turns, so it can't
 * be painted on: the rim of the hull and the edges of each plate are drawn
 * once for each way they can face, and each is made brighter or darker as the
 * hull turns. Nothing is redrawn for that.
 */
export function createHullLight(): HullLight {
  const container = new Container();
  const sides = FACINGS.map(() => container.addChild(new Graphics()));
  return {
    container,
    draw(cells) {
      const has = new Set(cells.map((c) => `${c.gx},${c.gy}`));
      const at = (gx: number, gy: number) => has.has(`${gx},${gy}`);
      for (const g of sides) g.clear();
      FACINGS.slice(0, 4).forEach(([nx, ny], side) => {
        const g = sides[side]!;
        // A strip along the side that faces (nx, ny), from `from` to `to`
        // along it and `near` to `far` out from the middle of the cell.
        const strip = (x: number, y: number, from: number, to: number, near: number, far: number) => {
          if (nx !== 0) g.rect(x + (nx > 0 ? near : -far), y + from, far - near, to - from);
          else g.rect(x + from, y + (ny > 0 ? near : -far), to - from, far - near);
        };
        for (const { gx, gy } of cells) {
          const x = gx * SIZE;
          const y = gy * SIZE;
          // The edge of its plate.
          strip(x, y, -HALF + 1.2, HALF - 1.2, HALF - 2.1, HALF - 1.2);
          g.fill({ color: 0xffffff, alpha: 0.45 });
          if (at(gx + nx, gy + ny)) continue;
          // The rim of the hull, as far as the next side or a braced corner.
          const end = (t: number) => {
            const tx = nx !== 0 ? 0 : t;
            const ty = nx !== 0 ? t : 0;
            if (at(gx + nx + tx, gy + ny + ty)) return HALF - 12;
            return at(gx + tx, gy + ty) ? HALF : HALF + 2.6;
          };
          strip(x, y, -end(-1), end(1), HALF + 1.1, HALF + 2.6);
          g.fill({ color: 0xffffff });
          if (nx === 0) continue;
          // The braces at its ends, which face halfway round.
          for (const dy of [-1, 1]) {
            if (!at(gx + nx, gy + dy)) continue;
            const cx = x + nx * HALF;
            const cy = y + dy * HALF;
            const brace = sides[4 + (nx > 0 ? 0 : 2) + (dy > 0 ? 1 : 0)]!;
            brace.moveTo(cx + nx * 12, cy).lineTo(cx, cy - dy * 12).stroke({ color: 0xffffff, width: 1.6 });
          }
        }
      });
    },
    turn(rotation) {
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      FACINGS.forEach(([nx, ny], side) => {
        const far = nx !== 0 && ny !== 0 ? Math.SQRT1_2 : 1;
        const lit = ((nx * cos - ny * sin) * LIGHT.x + (nx * sin + ny * cos) * LIGHT.y) * far;
        const g = sides[side]!;
        g.tint = lit > 0 ? 0xffffff : 0x000000;
        g.alpha = lit > 0 ? lit * RIM_LIT : -lit * RIM_SHADED;
      });
    },
  };
}

