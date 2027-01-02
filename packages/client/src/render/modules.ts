import { Container, Graphics, Sprite, Text } from "pixi.js";
import { gunHeading, isCoreType, shortestAngleDelta, HullCell, HullCore, HullPart, HullPose, MODULE_CELL, ORES, type Ore, SAW_OFFSET, openCells } from "@openspace/shared";
import { lighten, parseHexColor, shieldTint } from "./colors.js";
import { bakedSprite, showBaked } from "./bake.js";
import { drawDamage, BARRELS, BLADES, WORKS, drawModuleBody } from "./module-art.js";
import { noteParts } from "../price-marks.js";
import { CANVAS_FONT, CORE_COLOR, INK, VAGUE, meterColor, oreInk } from "./palette.js";

export interface ModuleView {
  container: Container;
  /** A gun's barrel, which reaches over the parts around it. */
  barrel: Container | null;
  /** Bars and pips, which have to stay readable on top of that. */
  marks: Container[];
  /** Update the HP bar (hidden at full HP). */
  setHp: (frac: number) => void;
  /** World angle of the moving part (turret barrel). No-op for the rest. */
  setRotation: (radians: number) => void;
  /** Cannons: the side of the ship it points to. Swings there, or starts there. */
  setFacing: (quarters: number, atOnce?: boolean) => void;
  /** It fired: throw the barrel back. */
  recoil: () => void;
  /** It was just put there: it drops into place. */
  land: () => void;
  tick: (dtSeconds: number) => void;
  /** The hull's own rotation. The barrel aims in world space and the bars
   *  stay upright, so both have to undo it. */
  setHullRotation: (radians: number) => void;
  /** Construction progress in [0, 1]: below 1 the module draws as a faded
   *  blueprint inside brackets with a progress bar; 1 shows it finished.
   *  `working` is for an upgrade: the module keeps its looks meanwhile. */
  setConstruction: (progress: number, working?: boolean) => void;
  /** How much of its shield a part has left, drawn as a film over it. */
  setShield: (frac: number) => void;
  /** Two or three pips on an upgraded module. */
  setLevel: (level: number) => void;
  /** Sub cores: the type's sign over the reactor, and a pip per level. */
  setCore: (type: string, level: number) => void;
}

const SIZE = MODULE_CELL;
const HALF = SIZE / 2;
const BAR_WIDTH = SIZE * 0.75;
/** HP below which a part looks battered, and close to going. */
const WORN_BELOW = 0.7;
export const WRECKED_BELOW = 0.35;
const DAMAGE_VARIANTS = 4;

/** How far a shot throws a barrel back, and how fast it comes forward. */
const RECOIL = 4;
const RECOIL_PER_SECOND = 7;
const DROPS_PER_SECOND = 5.5;
/** Radians a second a saw's blade turns: by itself, on top of that while it
 *  cuts, and how soon it is back to idling. */
const BLADE_IDLE = 5;
const BLADE_CUTTING = 30;
const BLADE_SLOWS_PER_SECOND = 3;
/** How fast a cannon swings around to another side. */
const TURNS_PER_SECOND = 14;

/** `bars: false` leaves out the HP bar, for build-card icons. */
export function createModuleView(kind: string, color: string, opts: { bars?: boolean; level?: number; facing?: number } = {}): ModuleView {
  const tint = parseHexColor(color);
  const container = new Container();
  // The module itself, apart from its bars, so construction can fade it.
  const body = new Container();
  const upright = new Container();
  container.addChild(body, upright);
  const deck = new Sprite();
  const drawBarrel = BARRELS[kind];
  const barrelArt = drawBarrel ? new Sprite() : null;
  // A saw's blade turns at the end of its arm, so the two go in one holder.
  const drawBlade = BLADES[kind];
  const blade = drawBlade ? new Sprite() : null;
  const barrel: Container | null = barrelArt && blade ? new Container() : barrelArt;
  if (barrelArt && blade && barrel) {
    blade.x = SAW_OFFSET;
    barrel.addChild(barrelArt, blade);
  }
  // What goes on moving while it works, each module out of step with the next.
  const works = WORKS[kind];
  const mover = works ? new Sprite() : null;
  let worked = Math.random() * 40;
  let built = 0;
  const build = (level: number) => {
    if (level === built) return;
    built = level;
    showBaked(deck, `${kind}|${color}|${level}`, () => drawModuleBody(kind, tint, level));
    if (mover && works) showBaked(mover, `works|${kind}|${color}|${level}`, () => works.draw(tint, level));
    if (barrelArt && drawBarrel) showBaked(barrelArt, `barrel|${kind}|${color}|${level}`, () => drawBarrel(tint, level));
    if (blade && drawBlade) showBaked(blade, `blade|${kind}|${color}|${level}`, () => drawBlade(tint, level));
  };
  build(opts.level ?? 1);
  body.addChild(deck);
  if (mover) body.addChild(mover);
  if (barrel) body.addChild(barrel);

  const hpBar = opts.bars === false ? null : createHpBar();
  if (hpBar) upright.addChild(hpBar.container);
  let wounds: Sprite | null = null;
  let woundStage = 0;
  const variant = Math.floor(Math.random() * DAMAGE_VARIANTS);
  // A sub core takes a lot with it, so a badly hurt one shows from afar.
  const alarm = kind === "subcore" ? new Graphics().circle(0, 0, 7).fill({ color: INK.danger }) : null;
  if (alarm) {
    alarm.visible = false;
    body.addChild(alarm);
  }
  const sign = new Graphics();
  if (kind === "subcore") body.addChildAt(sign, body.children.length - (alarm ? 1 : 0));
  const pips = new Graphics();
  body.addChild(pips);
  // A core's research ring: not in the body, which fades while it is built.
  const research = new Graphics();
  let coreType = "";
  if (kind === "subcore") container.addChild(research);
  const film = bakedSprite(`film|${color}`, () =>
    new Graphics()
      .rect(-HALF, -HALF, SIZE, SIZE)
      .fill({ color: shieldTint(tint), alpha: 0.14 })
      .rect(-HALF + 1, -HALF + 1, SIZE - 2, SIZE - 2)
      .stroke({ color: shieldTint(tint), width: 1.25, alpha: 0.55 }),
  );
  film.visible = false;
  container.addChildAt(film, 1);
  const site = createConstructionSite(tint);

  let aim = 0;
  let hullRotation = 0;
  let kick = 0;
  let drop = 0;
  /** A cannon turns whole: where it points, and where it should. */
  let heading = 0;
  let headingGoal = 0;
  const pointBarrel = () => {
    if (!barrel) return;
    barrel.rotation = kind === "turret" ? aim - hullRotation : heading;
    if (blade) return;
    barrel.position.set(-Math.cos(barrel.rotation) * kick * RECOIL, -Math.sin(barrel.rotation) * kick * RECOIL);
  };
  const setFacing = (quarters: number, atOnce = false) => {
    headingGoal = gunHeading({ facing: quarters });
    if (!atOnce) return;
    heading = headingGoal;
    deck.rotation = heading;
    pointBarrel();
  };
  if (opts.facing) setFacing(opts.facing, true);
  let building = false;
  return {
    container,
    barrel,
    setFacing,
    marks: [pips, upright],
    setHp(frac) {
      hpBar?.set(frac);
      if (alarm) alarm.visible = frac < 0.5;
      const stage = frac >= WORN_BELOW ? 0 : frac >= WRECKED_BELOW ? 1 : 2;
      if (stage === woundStage) return;
      woundStage = stage;
      if (!wounds) body.addChildAt((wounds = new Sprite()), 1);
      wounds.visible = stage > 0;
      if (stage > 0) showBaked(wounds, `damage|${variant}|${stage}`, () => drawDamage(variant, stage > 1));
    },
    setRotation(r) {
      aim = r;
      pointBarrel();
    },
    setHullRotation(r) {
      hullRotation = r;
      upright.rotation = -r;
      pointBarrel();
    },
    recoil() {
      kick = 1;
    },
    land() {
      drop = 1;
    },
    tick(dt) {
      if (drop > 0) {
        drop = Math.max(0, drop - dt * DROPS_PER_SECOND);
        container.scale.set(1 + 0.7 * drop * drop);
      }
      if (heading !== headingGoal) {
        const left = shortestAngleDelta(heading, headingGoal);
        heading = Math.abs(left) < 0.01 ? headingGoal : heading + left * Math.min(1, dt * TURNS_PER_SECOND);
        deck.rotation = heading;
        pointBarrel();
      }
      if (mover && works && !building) {
        worked += dt;
        mover.rotation = worked * works.turn;
        mover.alpha = 1 - works.breathe * (0.5 + 0.5 * Math.sin(worked * 2.1));
      }
      if (blade) {
        // It idles, and races for a moment each time it bites.
        if (!building) blade.rotation += dt * (BLADE_IDLE + BLADE_CUTTING * kick);
        kick = Math.max(0, kick - dt * BLADE_SLOWS_PER_SECOND);
        return;
      }
      if (kick <= 0) return;
      kick = Math.max(0, kick - dt * RECOIL_PER_SECOND);
      pointBarrel();
    },
    setCore(type, level) {
      coreType = type;
      drawCoreSign(sign, type, level);
      // A ring there, so the type still shows.
      if (isCoreType(type)) alarm?.clear().circle(0, 0, 13).stroke({ color: INK.danger, width: 2.5 });
    },
    setShield(frac) {
      film.visible = frac > 0.02;
      film.alpha = 0.25 + 0.75 * frac;
    },
    setLevel(level) {
      build(Math.max(1, level));
      pips.clear();
      if (level < 2) return;
      for (let i = 0; i < level; i++) {
        pips.circle((i - (level - 1) / 2) * 5, 13, 1.7);
      }
      pips.fill({ color: lighten(tint, 0.8) }).stroke({ color: VAGUE.bg, width: 1.25, alignment: 0 });
    },
    setConstruction(progress, working = false) {
      // A core's ring fills in its own color while it is repaired or takes a
      // level in: when it is full, the ship's drones change.
      if (isCoreType(coreType)) {
        research.clear();
        if (progress < 1) {
          const color = CORE_COLOR[coreType];
          research.circle(0, 0, 15).stroke({ color, width: 3, alpha: 0.22 });
          research
            .arc(0, 0, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress)
            .stroke({ color: lighten(color, 0.2), width: 3, cap: "butt" });
        }
      }
      if (progress >= 1) {
        if (!building) return;
        building = false;
        body.alpha = 1;
        container.removeChild(site.brackets);
        upright.removeChild(site.bar);
        return;
      }
      if (!building) {
        building = true;
        container.addChild(site.brackets);
        upright.addChild(site.bar);
      }
      body.alpha = working ? 1 : 0.25 + 0.45 * progress;
      site.set(progress);
    },
  };
}

/** What a sub core was repaired into: a shape as well as a color, so types
 *  can be told apart at a glance and without seeing the hue. */
function drawCoreSign(g: Graphics, type: string, level: number) {
  g.clear();
  if (!isCoreType(type)) return;
  const color = CORE_COLOR[type];
  g.circle(0, 0, 10).fill({ color: VAGUE.bg }).stroke({ color, width: 1.5 });
  switch (type) {
    case "bastion":
      g.poly([-5, -5, 5, -5, 5, 1, 0, 6, -5, 1]).fill({ color }); // a shield
      break;
    case "fury":
      g.poly([6, 0, -4, -5.5, -4, 5.5]).fill({ color }); // a warhead
      break;
    case "rift":
      g.moveTo(-4, -5).lineTo(1, 0).lineTo(-4, 5).moveTo(1, -5).lineTo(6, 0).lineTo(1, 5).stroke({ color, width: 2 });
      break;
    case "harvest":
      g.poly([0, -6, 5, -1, 3, 5, -3, 5, -5, -1]).fill({ color }); // a mineral
      break;
  }
  for (let i = 0; i < level; i++) g.circle((i - (level - 1) / 2) * 6, 12.5, 2.2).fill({ color: lighten(color, 0.4) });
}

/** Corner brackets around the cell and a progress bar across it. */
function createConstructionSite(tint: number) {
  const h = HALF - 1;
  const arm = 7;
  const brackets = new Graphics();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    brackets
      .moveTo(sx * h, sy * (h - arm))
      .lineTo(sx * h, sy * h)
      .lineTo(sx * (h - arm), sy * h);
  }
  brackets.stroke({ color: lighten(tint, 0.45), width: 1.5, alpha: 0.9 });
  const bar = new Container();
  bar.y = 4;
  const track = new Graphics()
    .rect(-BAR_WIDTH / 2, 0, BAR_WIDTH, 3)
    .fill({ color: VAGUE.bg, alpha: 0.8 });
  // Drawn full width once and scaled, so progress never rebuilds geometry.
  const fill = new Graphics().rect(0, 0, BAR_WIDTH, 3).fill({ color: lighten(tint, 0.3), alpha: 0.95 });
  fill.x = -BAR_WIDTH / 2;
  bar.addChild(track, fill);
  return {
    brackets,
    bar,
    set(progress: number) {
      fill.scale.x = Math.max(0, progress);
      // A slow pulse reads as "working" without per-frame redraws.
      brackets.alpha = 0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 300));
    },
  };
}

/** Slim HP bar across the module's top edge, hidden at full health. */
function createHpBar(): { container: Container; set: (frac: number) => void } {
  const container = new Container();
  container.y = -HALF + 4;
  const bg = new Graphics();
  const fg = new Graphics();
  container.addChild(bg, fg);
  let last = -1;
  return {
    container,
    set(frac) {
      const f = frac < 0 ? 0 : frac > 1 ? 1 : frac;
      if (f === last) return;
      last = f;
      bg.clear();
      fg.clear();
      if (f >= 1) return;
      bg.rect(-BAR_WIDTH / 2, 0, BAR_WIDTH, 3).fill({ color: VAGUE.bg, alpha: 0.8 });
      if (f <= 0) return;
      fg.rect(-BAR_WIDTH / 2, 0, BAR_WIDTH * f, 3).fill({ color: meterColor(f), alpha: 0.95 });
    },
  };
}

/** One gun's field of fire, in the ship's frame. */
export interface GunField {
  gx: number;
  gy: number;
  open: [from: number, to: number][];
  /** The one being placed, rather than one already on the ship. */
  bright: boolean;
  /** A saw: where its blade is and how big, in place of a field. */
  blade?: { heading: number; reach: number };
}

/** Drawn size of a field: enough to read its shape, not its real range. */
const FIELD_RADIUS = 130;
/** The note under the cursor: the gap a space leaves, how big an ore's
 *  swatch is, and the outline of gold's nugget in a square of one (as the
 *  build cards clip theirs). */
const NOTE_SPACE = 4;
const NOTE_SWATCH = 7;
const NUGGET = [0.2, 0, 0.96, 0.18, 1, 0.72, 0.58, 1, 0, 0.64] as const;

/**
 * Placement preview, drawn in the ship's own frame: every cell that can take
 * a module is outlined, and the one under the cursor is filled, white
 * when legal and red with a reason when it isn't. `reject()` shakes it after
 * a refused click. Recycle mode uses it too, without the open cells, to mark
 * the module under the cursor and what it would pay.
 */
export function createPlacementGhost(): {
  container: Container;
  /** The ship's pose, its modules, and the cell under the cursor. */
  update: (pose: HullPose, modules: readonly HullPart[], cell: HullCell) => void;
  /** Whether the outlines of open cells show. */
  showOpenCells: (show: boolean) => void;
  /** The run of modules being laid, how far each core reaches, and the modules
   *  that hang on the sub core under the cursor. */
  showPlan: (run: readonly HullCell[], cores: readonly HullCore[], hanging: readonly HullCell[]) => void;
  /** The circle of the core being placed or upgraded, in its type's color, and
   *  the parts its bonus would reach. */
  showCore: (core: (HullCore & { color: number; covers: readonly HullCell[] }) | null) => void;
  /** What each gun could hit: the stretches its own ship leaves open. */
  showFields: (fields: GunField[]) => void;
  /** An arrow for where the cannon in hand will point, or null for none. */
  showFacing: (quarters: number | null) => void;
  /** Whether a click here works, and the note under the cell: the reason
   *  why not, or what it pays. `allowed` when a click works though the note is
   *  a warning. */
  setNote: (ok: boolean, note: string, allowed?: boolean) => void;
  reject: () => void;
  tick: (dtSeconds: number) => void;
} {
  const container = new Container({ zIndex: 20 });
  const open = new Graphics();
  const fields = new Graphics();
  const reach = new Graphics();
  const aura = new Graphics();
  const plan = new Graphics();
  const cursor = new Container();
  const body = new Container();
  const g = new Graphics();
  // A line of text with the swatches of the ores it names: runs of text side
  // by side, kept for the next line, and the swatches drawn between them.
  const label = new Container();
  const swatches = new Graphics();
  label.addChild(swatches);
  const runs: Text[] = [];
  let noteW = 0;
  let noteH = 0;
  const write = (note: string, fill: number) => {
    for (const run of runs) run.visible = false;
    swatches.clear();
    let used = 0;
    let x = 0;
    const put = (text: string, color: number) => {
      // Spaces at the ends of a run are set by hand: a text run may not
      // measure its own.
      const inner = text.trim();
      if (text.length > 0 && text.trimStart() !== text) x += NOTE_SPACE;
      if (inner) {
        const run = (runs[used] ??= label.addChild(new Text({ text: "", resolution: 2, style: { fontFamily: CANVAS_FONT, fontWeight: "500", fontSize: 11 } })));
        used++;
        run.visible = true;
        run.text = inner;
        run.style.fill = color;
        run.x = x;
        x += run.width;
        noteH = Math.max(noteH, run.height);
      }
      if (inner && text.trimEnd() !== text) x += NOTE_SPACE;
    };
    const marks: { ore: Ore; x: number }[] = [];
    for (const part of noteParts(note)) {
      if ("text" in part) {
        put(part.text, fill);
        continue;
      }
      marks.push({ ore: part.ore, x });
      x += NOTE_SWATCH + 3;
      put(part.amount, oreInk(ORES.indexOf(part.ore)).main);
    }
    noteW = x;
    for (const run of runs) run.x -= run.visible ? noteW / 2 : 0;
    for (const mark of marks) {
      const left = mark.x - noteW / 2;
      const top = (noteH - NOTE_SWATCH) / 2 + 0.5;
      const ink = oreInk(ORES.indexOf(mark.ore)).main;
      if (mark.ore === "gold") swatches.poly(NUGGET.map((v, i) => (i % 2 === 0 ? left : top) + v * NOTE_SWATCH)).fill({ color: ink });
      else swatches.rect(left, top, NOTE_SWATCH, NOTE_SWATCH).fill({ color: ink });
    }
  };
  label.y = SIZE * 0.75 + 4;
  // The label hangs below the cell on screen, whatever way the ship points.
  const upright = new Container();
  const plate = new Graphics();
  upright.addChild(plate, label);
  const arrow = new Graphics().poly([10, 0, 1, -7, 1, -2.5, -9, -2.5, -9, 2.5, 1, 2.5, 1, 7]).fill({ color: VAGUE.fg });
  arrow.visible = false;
  body.addChild(g, arrow, upright);
  cursor.addChild(body);
  container.addChild(fields, reach, aura, open, plan, cursor);

  let lastNote = "";
  let lastOk = true;
  let lastHull = "";
  let lastFields = "";
  let lastPlan = "";
  let lastCore = "null";
  let lastAllowed = true;
  let shake = 0;

  const draw = (valid: boolean) => {
    const color = valid ? VAGUE.fg : INK.danger;
    g.clear()
      .rect(-HALF + 1, -HALF + 1, SIZE - 2, SIZE - 2)
      .fill({ color, alpha: 0.2 })
      .stroke({ color, width: 1.5, alpha: 0.9 });
  };
  draw(true);

  return {
    container,
    update(pose, modules, cell) {
      container.position.set(pose.x, pose.y);
      container.rotation = pose.rotation;
      upright.rotation = -pose.rotation;
      cursor.position.set(cell.gx * SIZE, cell.gy * SIZE);
      // The cursor rests on the core between touches: not a rejected choice.
      cursor.visible = cell.gx !== 0 || cell.gy !== 0;
      const hull = modules.map((m) => `${m.gx},${m.gy},${m.kind},${m.level ?? 0}`).join(" ");
      if (hull === lastHull && open.context.instructions.length > 0) return;
      lastHull = hull;
      open.clear();
      for (const c of openCells(modules)) {
        open.rect(c.gx * SIZE - HALF + 3, c.gy * SIZE - HALF + 3, SIZE - 6, SIZE - 6);
      }
      open.stroke({ color: VAGUE.fg, width: 1, alpha: 0.35 });
    },
    showOpenCells(show) {
      open.visible = show;
    },
    showPlan(run, cores, hanging) {
      const key = JSON.stringify([run, cores, hanging.map((m) => [m.gx, m.gy])]);
      if (key === lastPlan) return;
      lastPlan = key;
      reach.clear();
      for (const c of cores) reach.circle(c.gx * SIZE, c.gy * SIZE, (c.reach + 0.5) * SIZE);
      reach.stroke({ color: VAGUE.fg, width: 1, alpha: 0.22 });
      plan.clear();
      const cellBox = (c: HullCell) => plan.rect(c.gx * SIZE - HALF + 1, c.gy * SIZE - HALF + 1, SIZE - 2, SIZE - 2);
      for (const c of run) cellBox(c);
      if (run.length > 0) plan.fill({ color: VAGUE.fg, alpha: 0.22 }).stroke({ color: VAGUE.fg, width: 1.5, alpha: 0.8 });
      for (const c of hanging) cellBox(c);
      if (hanging.length > 0) plan.fill({ color: INK.danger, alpha: 0.18 }).stroke({ color: INK.danger, width: 1.25, alpha: 0.8 });
    },
    showCore(core) {
      const key = JSON.stringify(core);
      if (key === lastCore) return;
      lastCore = key;
      aura.clear();
      if (!core) return;
      const { color } = core;
      aura
        .circle(core.gx * SIZE, core.gy * SIZE, (core.reach + 0.5) * SIZE)
        .fill({ color, alpha: 0.07 })
        .stroke({ color, width: 1.5, alpha: 0.75 });
      for (const c of core.covers) aura.rect(c.gx * SIZE - HALF + 2, c.gy * SIZE - HALF + 2, SIZE - 4, SIZE - 4);
      if (core.covers.length > 0) aura.fill({ color, alpha: 0.22 }).stroke({ color, width: 1.5, alpha: 0.95 });
    },
    showFacing(quarters) {
      arrow.visible = quarters !== null;
      if (quarters !== null) arrow.rotation = gunHeading({ facing: quarters });
    },
    showFields(guns) {
      const key = JSON.stringify(guns);
      if (key === lastFields) return;
      lastFields = key;
      fields.clear();
      for (const gun of guns) {
        const x = gun.gx * SIZE;
        const y = gun.gy * SIZE;
        if (gun.blade) {
          // A saw: what it reaches is the blade and no more.
          if (gun.open.length === 0) continue;
          const to = gun.blade.heading;
          fields
            .circle(x + Math.cos(to) * SAW_OFFSET, y + Math.sin(to) * SAW_OFFSET, gun.blade.reach)
            .fill({ color: INK.warn, alpha: gun.bright ? 0.22 : 0.07 });
          continue;
        }
        for (const [from, to] of gun.open) {
          fields.moveTo(x, y).arc(x, y, FIELD_RADIUS, from, to).lineTo(x, y);
        }
        if (gun.open.length > 0) fields.fill({ color: VAGUE.fg, alpha: gun.bright ? 0.13 : 0.04 });
      }
    },
    setNote(ok, note, allowed = ok) {
      if (ok === lastOk && note === lastNote && allowed === lastAllowed) return;
      lastAllowed = allowed;
      lastOk = ok;
      lastNote = note;
      write(note, ok ? INK.mineral : INK.danger);
      // It lies over the ship, so it needs a ground of its own.
      plate.clear();
      if (note) {
        plate
          .rect(-noteW / 2 - 7, label.y - 4, noteW + 14, noteH + 8)
          .fill({ color: VAGUE.bg, alpha: 0.94 })
          .stroke({ color: ok ? VAGUE.rule : INK.danger, width: 1 });
      }
      draw(allowed);
    },
    reject() {
      shake = 1;
    },
    tick(dt) {
      if (lastNote) {
        // Kept on the screen when the cell is near its side.
        const { x } = cursor.getGlobalPosition();
        const scale = Math.hypot(upright.worldTransform.a, upright.worldTransform.b) || 1;
        const half = (noteW / 2 + 11) * scale;
        label.x = plate.x = (Math.max(half, Math.min(window.innerWidth - half, x)) - x) / scale;
      }
      if (shake <= 0) {
        body.x = 0;
        return;
      }
      shake = Math.max(0, shake - dt / 0.3);
      body.x = Math.sin(shake * 40) * 6 * shake;
    },
  };
}
