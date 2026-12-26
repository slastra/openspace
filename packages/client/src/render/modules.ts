import { Container, Graphics, Text } from "pixi.js";
import { isCoreType, HullCell, HullCore, HullPart, HullPose, MODULE_CELL, openCells } from "@openspace/shared";
import { lighten, parseHexColor, shieldTint } from "./colors.js";
import { CANVAS_FONT, CORE_COLOR, INK, VAGUE, meterColor } from "./palette.js";

export interface ModuleView {
  container: Container;
  /** Update the HP bar (hidden at full HP for clean visual). */
  setHp: (frac: number) => void;
  /** World angle of the moving part (turret barrel). No-op for the rest. */
  setRotation: (radians: number) => void;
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

/** `bars: false` leaves out the HP bar, for build-card icons. */
export function createModuleView(kind: string, color: string, opts: { bars?: boolean } = {}): ModuleView {
  const tint = parseHexColor(color);
  const container = new Container();
  // The module itself, apart from its bars, so construction can fade it.
  const body = new Container();
  const upright = new Container();
  container.addChild(body, upright);
  const barrel = drawModule(kind, body, tint);

  const hpBar = opts.bars === false ? null : createHpBar();
  if (hpBar) upright.addChild(hpBar.container);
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
  const film = new Graphics()
    .roundRect(-HALF + 0.5, -HALF + 0.5, SIZE - 1, SIZE - 1, 6)
    .fill({ color: shieldTint(tint), alpha: 0.16 })
    .stroke({ color: shieldTint(tint), width: 1.5, alpha: 0.75 });
  film.visible = false;
  container.addChildAt(film, 1);
  const site = createConstructionSite(tint);

  let aim = 0;
  let hullRotation = 0;
  const pointBarrel = () => {
    if (barrel) barrel.rotation = aim - hullRotation;
  };
  let building = false;
  return {
    container,
    setHp(frac) {
      hpBar?.set(frac);
      if (alarm) alarm.visible = frac < 0.5;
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
    setCore(type, level) {
      drawCoreSign(sign, type, level);
      // A ring there, so the type still shows.
      if (isCoreType(type)) alarm?.clear().circle(0, 0, 13).stroke({ color: INK.danger, width: 2.5 });
    },
    setShield(frac) {
      film.visible = frac > 0.02;
      film.alpha = 0.25 + 0.75 * frac;
    },
    setLevel(level) {
      pips.clear();
      if (level < 2) return;
      for (let i = 0; i < level; i++) {
        pips.circle((i - (level - 1) / 2) * 6.5, 11.5, 2.4);
      }
      pips.fill({ color: lighten(tint, 0.7) }).stroke({ color: VAGUE.bg, width: 1.5, alignment: 0 });
    },
    setConstruction(progress, working = false) {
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

/** The flat plate every module sits on, filling its cell edge to edge. */
function plate(tint: number, frame: { width?: number; alpha?: number } = {}): Graphics {
  return new Graphics()
    .roundRect(-HALF + 1, -HALF + 1, SIZE - 2, SIZE - 2, 3)
    .fill({ color: VAGUE.surface })
    .stroke({ color: lighten(tint, 0.2), width: frame.width ?? 1.25, alpha: frame.alpha ?? 0.9 });
}

/** Draw a kind, bow toward +x. Returns the part that aims, if it has one. */
function drawModule(kind: string, body: Container, tint: number): Container | null {
  const line = lighten(tint, 0.35);
  const g = new Graphics();
  switch (kind) {
    case "armor": {
      // Solid team-colored slab: the heaviest-looking thing on the hull.
      body.addChild(plate(tint, { width: 2, alpha: 1 }), g);
      g.roundRect(-10, -10, 20, 20, 2).fill({ color: tint, alpha: 0.55 });
      for (const o of [-8, 0, 8]) g.moveTo(Math.max(-10, o - 10), Math.min(10, o + 10)).lineTo(Math.min(10, o + 10), Math.max(-10, o - 10));
      g.stroke({ color: VAGUE.surface, width: 1.5, alpha: 0.7 });
      return null;
    }
    case "turret": {
      body.addChild(plate(tint), g);
      g.circle(0, 0, 10).fill({ color: tint, alpha: 0.25 }).stroke({ color: line, width: 1.25 });
      const barrel = new Container();
      barrel.addChild(
        new Graphics().rect(0, -2.5, 17, 5).fill({ color: line }).circle(0, 0, 5).fill({ color: line }),
        new Graphics().circle(17, 0, 2.5).fill({ color: INK.hot }),
      );
      body.addChild(barrel);
      return barrel;
    }
    case "cannon": {
      // One long barrel fixed to the bow: it only points where the ship does.
      body.addChild(plate(tint), g);
      g.roundRect(-11, -7, 15, 14, 2).fill({ color: tint, alpha: 0.45 }).stroke({ color: line, width: 1.25 })
        .rect(2, -3.5, 16, 7).fill({ color: line })
        .rect(16, -4.5, 3.5, 9).fill({ color: INK.hot });
      return null;
    }
    case "engine": {
      // Nozzle astern, coils forward.
      body.addChild(plate(tint), g);
      g.poly([-14, -9, -4, -5, -4, 5, -14, 9]).fill({ color: line, alpha: 0.85 });
      for (const x of [1, 5.5, 10]) g.moveTo(x, -8).lineTo(x, 8);
      g.stroke({ color: tint, width: 2.5, alpha: 0.8 });
      return null;
    }
    case "bay": {
      // Launch doors: two leaves with a gap, and a runway chevron on each.
      body.addChild(plate(tint), g);
      g.rect(-11, -11, 22, 9.5).rect(-11, 1.5, 22, 9.5).fill({ color: tint, alpha: 0.3 });
      for (const y of [-6.25, 6.25]) g.moveTo(-3, y - 3).lineTo(1, y).lineTo(-3, y + 3);
      g.stroke({ color: line, width: 1.5 });
      return null;
    }
    case "subcore": {
      // The ship's own core in small: clipped plate, well, reactor.
      const h = HALF - 1;
      const c = h - 6;
      body.addChild(g);
      g.poly([-c, -h, c, -h, h, -c, h, c, c, h, -c, h, -h, c, -h, -c])
        .fill({ color: VAGUE.surface })
        .stroke({ color: line, width: 1.75 })
        .circle(0, 0, 9.5)
        .fill({ color: VAGUE.bg })
        .stroke({ color: tint, width: 1, alpha: 0.7 })
        .circle(0, 0, 5.5)
        .fill({ color: tint })
        .circle(0, 0, 2.75)
        .fill({ color: lighten(tint, 0.7) });
      return null;
    }
    case "medbay": {
      body.addChild(plate(tint), g);
      g.rect(-2.75, -9, 5.5, 18).rect(-9, -2.75, 18, 5.5).fill({ color: VAGUE.fg, alpha: 0.95 });
      return null;
    }
    case "shield": {
      // An emitter with its field opening around it.
      body.addChild(plate(tint), g);
      g.circle(0, 0, 3.5).fill({ color: lighten(tint, 0.7) });
      for (const r of [7, 11]) {
        for (const from of [-2.6, -0.54, 1.52]) g.moveTo(Math.cos(from) * r, Math.sin(from) * r).arc(0, 0, r, from, from + 1.5);
      }
      g.stroke({ color: line, width: 1.75 });
      return null;
    }
    case "hull":
    default: {
      // Bare truss: visibly the weak link between heavier pieces.
      body.addChild(plate(tint, { alpha: 0.6 }), g);
      g.moveTo(-10, -10).lineTo(10, 10).moveTo(-10, 10).lineTo(10, -10);
      g.stroke({ color: line, width: 1, alpha: 0.45 });
      return null;
    }
  }
}

/** One gun's field of fire, in the ship's frame. */
export interface GunField {
  gx: number;
  gy: number;
  open: [from: number, to: number][];
  /** The one being placed, rather than one already on the ship. */
  bright: boolean;
}

/** Drawn size of a field: enough to read its shape, not its real range. */
const FIELD_RADIUS = 130;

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
  /** What each gun could hit: the stretches its own ship leaves open. */
  showFields: (fields: GunField[]) => void;
  /** Whether a click here works, and the note under the cell: the reason
   *  why not, or what it pays. */
  setNote: (ok: boolean, note: string) => void;
  reject: () => void;
  tick: (dtSeconds: number) => void;
} {
  const container = new Container({ zIndex: 20 });
  const open = new Graphics();
  const fields = new Graphics();
  const reach = new Graphics();
  const plan = new Graphics();
  const cursor = new Container();
  const body = new Container();
  const g = new Graphics();
  const label = new Text({
    text: "",
    style: {
      fontFamily: CANVAS_FONT,
      fontWeight: "500",
      fontSize: 11,
      letterSpacing: 1,
      fill: INK.danger,
      stroke: { color: VAGUE.bg, width: 4 },
    },
  });
  label.anchor.set(0.5, 0);
  label.resolution = 2;
  label.y = SIZE * 0.75;
  // The label hangs below the cell on screen, whatever way the ship points.
  const upright = new Container();
  upright.addChild(label);
  body.addChild(g, upright);
  cursor.addChild(body);
  container.addChild(fields, reach, open, plan, cursor);

  let lastNote = "";
  let lastOk = true;
  let lastHull = "";
  let lastFields = "";
  let lastPlan = "";
  let shake = 0;

  const draw = (valid: boolean) => {
    const color = valid ? VAGUE.fg : INK.danger;
    g.clear()
      .roundRect(-HALF + 1, -HALF + 1, SIZE - 2, SIZE - 2, 3)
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
      const hull = modules.map((m) => `${m.gx},${m.gy},${m.kind}`).join(" ");
      if (hull === lastHull && open.context.instructions.length > 0) return;
      lastHull = hull;
      open.clear();
      for (const c of openCells(modules)) {
        open.roundRect(c.gx * SIZE - HALF + 3, c.gy * SIZE - HALF + 3, SIZE - 6, SIZE - 6, 3);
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
      const cellBox = (c: HullCell) => plan.roundRect(c.gx * SIZE - HALF + 1, c.gy * SIZE - HALF + 1, SIZE - 2, SIZE - 2, 3);
      for (const c of run) cellBox(c);
      if (run.length > 0) plan.fill({ color: VAGUE.fg, alpha: 0.22 }).stroke({ color: VAGUE.fg, width: 1.5, alpha: 0.8 });
      for (const c of hanging) cellBox(c);
      if (hanging.length > 0) plan.fill({ color: INK.danger, alpha: 0.18 }).stroke({ color: INK.danger, width: 1.25, alpha: 0.8 });
    },
    showFields(guns) {
      const key = JSON.stringify(guns);
      if (key === lastFields) return;
      lastFields = key;
      fields.clear();
      for (const gun of guns) {
        const x = gun.gx * SIZE;
        const y = gun.gy * SIZE;
        for (const [from, to] of gun.open) {
          fields.moveTo(x, y).arc(x, y, FIELD_RADIUS, from, to).lineTo(x, y);
        }
        if (gun.open.length > 0) fields.fill({ color: VAGUE.fg, alpha: gun.bright ? 0.13 : 0.04 });
      }
    },
    setNote(ok, note) {
      if (ok === lastOk && note === lastNote) return;
      lastOk = ok;
      lastNote = note;
      label.text = note.toUpperCase();
      label.style.fill = ok ? INK.mineral : INK.danger;
      draw(ok);
    },
    reject() {
      shake = 1;
    },
    tick(dt) {
      if (shake <= 0) {
        body.x = 0;
        return;
      }
      shake = Math.max(0, shake - dt / 0.3);
      body.x = Math.sin(shake * 40) * 6 * shake;
    },
  };
}
