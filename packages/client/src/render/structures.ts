import { Container, Graphics, Text } from "pixi.js";
import {
  BASE_CLAIM_RADIUS_U,
  STRUCTURE_GRID_SNAP,
  STRUCTURE_KIND_META,
} from "@openspace/shared";
import { lighten, parseHexColor } from "./colors.js";
import { CANVAS_FONT, INK, VAGUE, meterColor } from "./palette.js";

export interface StructureView {
  container: Container;
  /** Update the HP bar (hidden at full HP for clean visual). */
  setHp: (frac: number) => void;
  /** Rotate the dynamic part (turret barrel). No-op for static structures. */
  setRotation: (radians: number) => void;
  /** Construction progress in [0, 1]: below 1 the structure draws as a
   *  faded blueprint inside scaffold brackets with a progress bar under it;
   *  1 shows it finished. */
  setConstruction: (progress: number) => void;
}

const SIZE = STRUCTURE_GRID_SNAP * 0.7;

/**
 * Build the visual for a player-placed structure. Currently only "supply"
 * exists — a stout boxy depot with a stacked-crates motif and a player-tinted
 * frame so allegiance reads at a glance. Visuals sit below the unit layer
 * (set by game.ts on add) so ships and drones draw on top.
 */
export interface CreateStructureViewOptions {
  /** Include the HP bar above the structure. Defaults to true; pass false
   *  for icon snapshots so an empty bar doesn't show. */
  bars?: boolean;
  /** Include in-world decorations (e.g. base claim ring) that wouldn't
   *  fit in an HUD icon. Defaults to true; pass false when generating
   *  build-card icons so the icon auto-fit doesn't shrink the actual
   *  structure shape down to a speck inside a 1200u-diameter ring. */
  decorations?: boolean;
}

export function createStructureView(
  kind: string,
  color: string,
  opts: CreateStructureViewOptions = {},
): StructureView {
  const bars = opts.bars !== false;
  const decorations = opts.decorations !== false;
  const container = new Container();
  // The structure itself, apart from its bars, so construction can fade it.
  const body = new Container();
  container.addChild(body);
  let setRotation: (r: number) => void = () => {};
  let visualSize = SIZE;
  switch (kind) {
    case "turret": {
      setRotation = buildTurret(body, color);
      break;
    }
    case "wall": {
      // Wall visual matches its actual collider footprint (halfExtent * 2)
      // so adjacent walls visually touch the way they physically do.
      visualSize = (STRUCTURE_KIND_META.wall?.halfExtent ?? 50) * 2;
      buildWall(body, color, visualSize);
      break;
    }
    case "base": {
      buildBase(body, color, decorations);
      break;
    }
    case "medbay": {
      buildMedbay(body, color);
      break;
    }
    case "supply":
    default:
      buildSupply(body, color);
      break;
  }
  const site = createConstructionSite(visualSize, parseHexColor(color));
  let hpBar: BarHandle | null = null;
  if (bars) {
    hpBar = createStructureHpBar(visualSize * 0.85);
    hpBar.container.position.set(0, -visualSize / 2 - 8);
    container.addChild(hpBar.container);
  }
  let building = false;
  return {
    container,
    setHp(frac) {
      hpBar?.set(frac);
    },
    setRotation(r) {
      setRotation(r);
    },
    setConstruction(progress) {
      const done = progress >= 1;
      if (done) {
        if (!building) return;
        building = false;
        body.alpha = 1;
        container.removeChild(site.container);
        return;
      }
      if (!building) {
        building = true;
        container.addChild(site.container);
      }
      body.alpha = 0.25 + 0.45 * progress;
      site.set(progress);
    },
  };
}

interface ConstructionSite {
  container: Container;
  set: (progress: number) => void;
}

/** Scaffold brackets at the footprint's corners and a progress bar under it. */
function createConstructionSite(size: number, tint: number): ConstructionSite {
  const container = new Container();
  const half = size / 2 + 6;
  const arm = Math.min(16, size * 0.3);
  const brackets = new Graphics();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    brackets
      .moveTo(sx * half, sy * (half - arm))
      .lineTo(sx * half, sy * half)
      .lineTo(sx * (half - arm), sy * half);
  }
  brackets.stroke({ color: lighten(tint, 0.45), width: 2, alpha: 0.85 });
  const barWidth = size * 0.85;
  const barY = half + 6;
  const track = new Graphics()
    .rect(-barWidth / 2, barY, barWidth, 4)
    .fill({ color: VAGUE.bg, alpha: 0.8 })
    .stroke({ color: VAGUE.visual, width: 0.75, alpha: 0.9 });
  // Drawn full width once and scaled, so progress never rebuilds geometry.
  const fill = new Graphics().rect(0, barY, barWidth, 4).fill({ color: lighten(tint, 0.3), alpha: 0.95 });
  fill.x = -barWidth / 2;
  container.addChild(brackets, track, fill);
  return {
    container,
    set(progress) {
      fill.scale.x = progress < 0 ? 0 : progress;
      // A slow pulse on the brackets reads as "working" without per-frame redraws.
      brackets.alpha = 0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 300));
    },
  };
}

interface BarHandle {
  container: Container;
  set: (frac: number) => void;
}

/** Slim HP bar that hides at full health, mirrors the asteroid bar style. */
function createStructureHpBar(width: number): BarHandle {
  const container = new Container();
  const bg = new Graphics();
  const fg = new Graphics();
  container.addChild(bg);
  container.addChild(fg);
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
      bg.rect(-width / 2, 0, width, 3).fill({ color: VAGUE.bg, alpha: 0.7 });
      bg.stroke({ color: VAGUE.visual, width: 0.75, alpha: 0.8 });
      if (f <= 0) return;
      const color = meterColor(f);
      fg.rect(-width / 2, 0, width * f, 3).fill({ color, alpha: 0.95 });
    },
  };
}

/**
 * Octagonal armored base with a rotating barrel + emitter dot. The barrel
 * sits in its own sub-container so we can spin it to face the current
 * target without rotating the base or the HP bar.
 *
 * Returns a setter the caller wires to the schema's rotation field.
 */
function buildTurret(container: Container, color: string): (r: number) => void {
  const tint = parseHexColor(color);
  const half = SIZE / 2;
  const inset = half * 0.85;

  // Octagonal base — chamfered square reads as "armored fortification".
  const base = new Graphics();
  const cut = SIZE * 0.18;
  base
    .poly([
      -inset + cut, -inset,
      inset - cut, -inset,
      inset, -inset + cut,
      inset, inset - cut,
      inset - cut, inset,
      -inset + cut, inset,
      -inset, inset - cut,
      -inset, -inset + cut,
    ])
    .fill({ color: VAGUE.surface, alpha: 0.9 })
    .stroke({ color: lighten(tint, 0.35), width: 1.5, alpha: 0.95 });
  container.addChild(base);

  const ring = new Graphics();
  ring
    .circle(0, 0, SIZE * 0.32)
    .fill({ color: tint, alpha: 0.18 })
    .stroke({ color: lighten(tint, 0.45), width: 1, alpha: 0.85 });
  container.addChild(ring);

  // Barrel + emitter live in their own container so we can rotate them.
  const barrelMount = new Container();
  container.addChild(barrelMount);

  const barrel = new Graphics();
  barrel
    .rect(-SIZE * 0.08, -SIZE * 0.45, SIZE * 0.16, SIZE * 0.32)
    .fill({ color: lighten(tint, 0.5), alpha: 0.95 })
    .stroke({ color: lighten(tint, 0.7), width: 0.75, alpha: 0.9 });
  barrelMount.addChild(barrel);

  const emitter = new Graphics();
  emitter.circle(0, -SIZE * 0.46, SIZE * 0.07).fill({ color: INK.hot, alpha: 0.95 });
  barrelMount.addChild(emitter);

  // Server gives rotation as 0 = facing +x. Add π/2 so the barrel (drawn
  // pointing up at -y) ends up aligned with the target direction.
  return (r: number) => {
    barrelMount.rotation = r + Math.PI / 2;
  };
}

/**
 * Wall — armored plate that fills its grid cell. Reads as defense rather
 * than economy or weapon: thick frame, diagonal hatch lines, no internal
 * detail or barrel. Square, no rotation. Drawn at full halfExtent×2 so
 * adjacent walls visually touch the way they physically do.
 */
function buildWall(container: Container, color: string, size: number) {
  const tint = parseHexColor(color);
  const half = size / 2;
  const frame = new Graphics();
  frame
    .rect(-half, -half, size, size)
    .fill({ color: VAGUE.surface, alpha: 0.92 })
    .stroke({ color: lighten(tint, 0.35), width: 2, alpha: 0.95 });
  container.addChild(frame);

  // Inner armor inset, tinted in the owner's color so allegiance reads.
  const inner = new Graphics();
  const inset = half * 0.65;
  inner
    .rect(-inset, -inset, inset * 2, inset * 2)
    .fill({ color: tint, alpha: 0.18 })
    .stroke({ color: lighten(tint, 0.5), width: 1, alpha: 0.85 });
  container.addChild(inner);

  // Diagonal hatch lines for the "armor plating" read. Each line follows
  // x + y = o; clipped to the inner armor box [-inset,inset]² so the hatch
  // doesn't bleed past the inner panel onto the dark frame.
  const hatch = new Graphics();
  const hatchColor = lighten(tint, 0.45);
  for (let i = -2; i <= 2; i++) {
    const o = i * (inset * 0.55);
    // Line x+y=o intersects the box at two of its four sides depending on
    // sign of o; pick the pair that lies inside [-inset, inset].
    const sx = o >= 0 ? o - inset : -inset;
    const sy = o >= 0 ? inset : o + inset;
    const ex = o >= 0 ? inset : o + inset;
    const ey = o >= 0 ? o - inset : -inset;
    hatch
      .moveTo(sx, sy)
      .lineTo(ex, ey)
      .stroke({ color: hatchColor, width: 0.75, alpha: 0.45 });
  }
  container.addChild(hatch);
}

/**
 * Base — fortified command center. Reads heavier than a turret or supply:
 * thick square hull with corner bastions and a glowing command core at
 * the center. Distinct silhouette from turret (chamfered octagon with a
 * barrel) and supply (crate stacks). No rotation.
 */
function buildBase(container: Container, color: string, decorations: boolean) {
  const tint = parseHexColor(color);
  const half = SIZE / 2;
  const hullInset = half * 0.85;
  const bastion = half * 0.28;

  // Territorial claim outline — faint owner-tinted ring so the player
  // can see how far this base's no-enemy-build zone reaches. Drawn
  // FIRST so the base hull sits on top; sized to BASE_CLAIM_RADIUS_U
  // so it tracks any future tuning of the claim radius. Skipped in
  // icon mode (decorations: false) — otherwise the icon's auto-fit
  // would shrink the base hull to a speck inside the 1200u ring.
  if (decorations) {
    const claim = new Graphics();
    claim
      .circle(0, 0, BASE_CLAIM_RADIUS_U)
      .stroke({ color: lighten(tint, 0.2), width: 2, alpha: 0.3 });
    container.addChild(claim);
  }

  // Main hull — thick square base. Slightly inset from cell edge so the
  // corner bastions read as separate structural elements.
  const hull = new Graphics();
  hull
    .rect(-hullInset, -hullInset, hullInset * 2, hullInset * 2)
    .fill({ color: VAGUE.surface, alpha: 0.95 })
    .stroke({ color: lighten(tint, 0.35), width: 2, alpha: 0.95 });
  container.addChild(hull);

  // Four corner bastions — small armored squares at each corner of the
  // hull. Reads as fortifications / defense towers.
  const corners = new Graphics();
  const cornerOffsets: [number, number][] = [
    [-hullInset, -hullInset],
    [hullInset, -hullInset],
    [-hullInset, hullInset],
    [hullInset, hullInset],
  ];
  for (const [cx, cy] of cornerOffsets) {
    corners
      .rect(cx - bastion / 2, cy - bastion / 2, bastion, bastion)
      .fill({ color: VAGUE.bg, alpha: 0.95 })
      .stroke({ color: lighten(tint, 0.5), width: 1, alpha: 0.95 });
  }
  container.addChild(corners);

  // Inner command deck — owner-tinted plate inside the hull.
  const deck = new Graphics();
  const deckSize = hullInset * 0.7;
  deck
    .rect(-deckSize, -deckSize, deckSize * 2, deckSize * 2)
    .fill({ color: tint, alpha: 0.16 })
    .stroke({ color: lighten(tint, 0.5), width: 1, alpha: 0.85 });
  container.addChild(deck);

  // Cross-hatch braces on the deck for the "command center" read —
  // diagonal lines from corner to corner of the deck plate.
  const braces = new Graphics();
  const braceColor = lighten(tint, 0.45);
  braces
    .moveTo(-deckSize, -deckSize)
    .lineTo(deckSize, deckSize)
    .stroke({ color: braceColor, width: 0.75, alpha: 0.45 });
  braces
    .moveTo(-deckSize, deckSize)
    .lineTo(deckSize, -deckSize)
    .stroke({ color: braceColor, width: 0.75, alpha: 0.45 });
  container.addChild(braces);

  // Glowing command core at the center — bright owner-tinted dot with a
  // white halo so it reads as "active" / "broadcasting."
  const halo = new Graphics();
  halo
    .circle(0, 0, half * 0.22)
    .fill({ color: lighten(tint, 0.6), alpha: 0.45 });
  container.addChild(halo);

  const core = new Graphics();
  core
    .circle(0, 0, half * 0.13)
    .fill({ color: VAGUE.fg, alpha: 0.95 })
    .stroke({ color: lighten(tint, 0.7), width: 1, alpha: 0.95 });
  container.addChild(core);
}

/**
 * Medbay — passive heal aura. Reads as a medical pad: rounded owner-
 * tinted hull, soft greenish-white pulse halo (drawn statically here;
 * a per-frame pulse would mean adding state on the structure entity),
 * bold white cross at the center for the universal "healing" cue.
 */
function buildMedbay(container: Container, color: string) {
  const tint = parseHexColor(color);
  const half = SIZE / 2;

  // Soft halo — hint of "aura active" without overlapping nearby structures.
  const halo = new Graphics();
  halo
    .circle(0, 0, half * 1.05)
    .fill({ color: INK.heal, alpha: 0.08 });
  container.addChild(halo);

  // Hull — rounded square, tinted by owner.
  const hull = new Graphics();
  hull
    .roundRect(-half * 0.85, -half * 0.85, half * 1.7, half * 1.7, 8)
    .fill({ color: VAGUE.surface, alpha: 0.92 })
    .stroke({ color: lighten(tint, 0.35), width: 2, alpha: 0.95 });
  container.addChild(hull);

  // White cross — universal medic emblem.
  const cross = new Graphics();
  const armW = half * 0.22;
  const armL = half * 0.62;
  cross
    .rect(-armW, -armL, armW * 2, armL * 2)
    .fill({ color: VAGUE.fg, alpha: 0.95 });
  cross
    .rect(-armL, -armW, armL * 2, armW * 2)
    .fill({ color: VAGUE.fg, alpha: 0.95 });
  container.addChild(cross);
}

function buildSupply(container: Container, color: string) {
  const tint = parseHexColor(color);
  const frame = new Graphics();
  const half = SIZE / 2;
  frame
    .roundRect(-half, -half, SIZE, SIZE, 6)
    .fill({ color: VAGUE.surface, alpha: 0.85 })
    .stroke({ color: lighten(tint, 0.35), width: 1.5, alpha: 0.95 });
  container.addChild(frame);

  // Stacked-crate motif — three rows of two cells, tinted in the owner's color.
  const crates = new Graphics();
  const cellW = SIZE * 0.32;
  const cellH = SIZE * 0.22;
  const gapX = SIZE * 0.06;
  const gapY = SIZE * 0.06;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const x = (col - 0.5) * (cellW + gapX) - cellW / 2;
      const y = (row - 1) * (cellH + gapY) - cellH / 2;
      crates
        .rect(x, y, cellW, cellH)
        .fill({ color: tint, alpha: 0.55 })
        .stroke({ color: lighten(tint, 0.5), width: 0.75, alpha: 0.85 });
    }
  }
  container.addChild(crates);
}

/**
 * Translucent ghost rendered at the snapped grid cell while the player is
 * in placement mode. Green when the spot is legal; red with a reason label
 * underneath when it isn't. `reject()` shakes it after a refused click.
 * `setKind` resizes the ghost to match the chosen structure's footprint
 * so a wall ghost (100u) doesn't visually under-represent the actual
 * placement.
 */
export function createPlacementGhost(): {
  container: Container;
  setPos: (x: number, y: number) => void;
  /** `null` when the spot is legal, otherwise the reason to show. */
  setBlocked: (reason: string | null) => void;
  setKind: (kind: string) => void;
  /** Shake once (a click on an illegal spot). */
  reject: () => void;
  tick: (dtSeconds: number) => void;
} {
  const container = new Container();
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
  body.addChild(g);
  body.addChild(label);
  container.addChild(body);
  let lastReason: string | null | undefined = undefined;
  let lastKind = "";
  let size = SIZE;
  let shake = 0;

  const draw = (valid: boolean) => {
    g.clear();
    const half = size / 2;
    const color = valid ? VAGUE.fg : INK.danger;
    g
      .roundRect(-half, -half, size, size, 6)
      .fill({ color, alpha: 0.15 })
      .stroke({ color, width: 1.5, alpha: 0.85 });
    // Crosshair marker for the snap center.
    g.moveTo(-6, 0).lineTo(6, 0).stroke({ color, width: 1, alpha: 0.7 });
    g.moveTo(0, -6).lineTo(0, 6).stroke({ color, width: 1, alpha: 0.7 });
    label.y = half + 8;
  };
  draw(true);

  return {
    container,
    setPos(x, y) {
      container.x = x;
      container.y = y;
    },
    setBlocked(reason) {
      if (reason === lastReason) return;
      lastReason = reason;
      label.text = reason ? reason.toUpperCase() : "";
      draw(reason === null);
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
    setKind(kind) {
      if (kind === lastKind) return;
      lastKind = kind;
      // Kinds with an explicit cuboid footprint draw at full halfExtent×2;
      // ball-collider kinds keep the legacy SIZE so the existing supply/
      // turret ghosts look unchanged.
      const meta = STRUCTURE_KIND_META[kind];
      size =
        meta?.colliderShape === "cuboid" && meta.halfExtent
          ? meta.halfExtent * 2
          : SIZE;
      // Force redraw at new size; preserve current valid color.
      draw(lastReason == null);
    },
  };
}

