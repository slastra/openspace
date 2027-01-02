import { type GiantsMessage, ROCK_CELL, ROCK_OPEN, type RockBlocksMessage, RockGrid, type RockMessage, oreGrade, parseRockSpot, rockSpotId, unpackBlocks, unpackRock } from "@openspace/shared";
import type { Fx } from "../render/fx.js";
import { INK, oreInk } from "../render/palette.js";
import type { Renderer } from "../render/renderer.js";
import { type RockView, createRockView } from "../render/rocks.js";

const FADE_IN_SECONDS = 0.5;
/** How often the crystals in a rock sparkle. */
const GLINTS_PER_SECOND = 0.7;
/** The ore the pilot's miners are to take first glints more, and brighter. */
const WANTED_GLINTS_PER_SECOND = 2.6;
/** Blocks that burst into chips out of one message: a blast takes dozens. */
const MOST_BURSTS = 14;
/** More blocks than this make a rock that is worth digging into. */
const BIG = 150;

export interface Rock {
  grid: RockGrid;
  view: RockView;
  /** Its middle, and the radius of a circle as big as it is. */
  x: number;
  y: number;
  size: number;
  big: boolean;
  /** Blocks of ore in sight. */
  ore: number[];
  /** The ore it has besides gold, as `oreIndex` numbers them: 0 for none. */
  fine: number;
  age: number;
  stale: boolean;
}

/** The rocks in sight, as far as the pilot knows them. */
export class Rocks {
  readonly byId = new Map<string, Rock>();
  /** The giant rocks, wherever they are. */
  giants: GiantsMessage["giants"] = [];

  constructor(private readonly renderer: Renderer) {}

  add({ id, gx, gy, w, h, ore, blocks }: RockMessage) {
    this.remove(id);
    const grid = new RockGrid(id, gx, gy, w, h);
    if (!unpackRock(grid, blocks)) return;
    const rock: Rock = { grid, view: createRockView(grid), x: 0, y: 0, size: 0, big: false, ore: [], fine: ore, age: 0, stale: false };
    rock.view.setAlpha(0);
    measure(rock);
    this.byId.set(id, rock);
    this.renderer.entities.addChild(rock.view.container);
  }

  /** Blocks were dug or blown away. Returns where the first of them was. */
  change({ id, blocks }: RockBlocksMessage, fx: Fx): { x: number; y: number; count: number } | null {
    const rock = this.byId.get(id);
    if (!rock) return null;
    let first: { x: number; y: number } | null = null;
    let count = 0;
    let spilled = 0;
    let found = 0;
    const { grid } = rock;
    unpackBlocks(grid, blocks, (i, was, oreWas, kindWas) => {
      // The last of the ore in a block comes loose.
      if (oreWas > 0 && grid.ore[i] === 0 && spilled++ < MOST_BURSTS) {
        const ink = oreInk(kindWas);
        fx.chips(grid.cellX(i), grid.cellY(i), 3 + 3 * oreGrade(oreWas), ink.main, 95, 3.5);
        fx.sparks(grid.cellX(i), grid.cellY(i), 2 + 2 * oreGrade(oreWas), ink.bright, 150);
        fx.emit({ x: grid.cellX(i), y: grid.cellY(i), life: 0.3, size: 30, endSize: 10, color: ink.main, alpha: 0.5 });
      }
      // Ore that digging has just uncovered catches the light.
      if (oreWas === 0 && grid.ore[i]! > 0 && found++ < MOST_BURSTS) {
        const x = grid.cellX(i);
        const y = grid.cellY(i);
        const ink = oreInk(grid.kind[i]!);
        fx.emit({ x, y, life: 0.55, size: 8, endSize: 30, color: ink.main, alpha: 0.45 });
        fx.emit({ x, y, vx: 0.01, life: 0.45, size: 1.8, endSize: 0.4, color: ink.bright, stretch: 12 });
        fx.emit({ x, y, vy: 0.01, life: 0.45, size: 1.8, endSize: 0.4, color: ink.bright, stretch: 12 });
      }
      if (was <= ROCK_OPEN || grid.fill[i]! > ROCK_OPEN) return;
      const x = grid.cellX(i);
      const y = grid.cellY(i);
      first ??= { x, y };
      if (count++ >= MOST_BURSTS) return;
      // It breaks up into pieces of what it was, in a puff of its dust.
      fx.chips(x, y, 4, INK.stone, 75, 4.5);
      fx.chips(x, y, 3, INK.stoneShaded, 55, 3.5);
      fx.emit({ x, y, life: 0.14, size: 22, endSize: 34, color: INK.stone, alpha: 0.3 });
      fx.smoke(x, y, 2, 15, 12);
    });
    rock.stale = true;
    const at = first as { x: number; y: number } | null;
    return at && { ...at, count };
  }

  remove(id: string) {
    this.byId.get(id)?.view.destroy();
    this.byId.delete(id);
  }

  /** `wanted` is the ore the pilot's miners take first (an index into ORES), 0 for none. */
  tick(dt: number, fx: Fx, wanted = 0) {
    for (const rock of this.byId.values()) {
      if (rock.stale) {
        rock.stale = false;
        measure(rock);
        rock.view.refresh();
      }
      rock.view.tick(dt);
      if (rock.age < FADE_IN_SECONDS) {
        rock.age += dt;
        rock.view.setAlpha(Math.min(1, rock.age / FADE_IN_SECONDS));
      }
      if (wanted > 0 && rock.ore.length > 0 && Math.random() < dt * WANTED_GLINTS_PER_SECOND) {
        const those = rock.ore.filter((i) => rock.grid.kind[i] === wanted);
        const i = those[Math.floor(Math.random() * those.length)];
        if (i !== undefined) {
          const x = rock.grid.cellX(i);
          const y = rock.grid.cellY(i);
          const ink = oreInk(wanted);
          fx.emit({ x, y, life: 0.6, size: 10, endSize: 34, color: ink.main, alpha: 0.5 });
          fx.emit({ x, y, vx: 0.01, life: 0.45, size: 1.8, color: ink.bright, stretch: 14 });
          fx.emit({ x, y, vy: 0.01, life: 0.45, size: 1.8, color: ink.bright, stretch: 14 });
        }
      }
      if (rock.ore.length > 0 && Math.random() < dt * GLINTS_PER_SECOND) {
        const i = rock.ore[Math.floor(Math.random() * rock.ore.length)]!;
        const x = rock.grid.cellX(i);
        const y = rock.grid.cellY(i);
        const ink = oreInk(rock.grid.kind[i]!);
        fx.emit({ x, y, life: 0.5, size: 18, endSize: 6, color: ink.main, alpha: 0.7 });
        fx.emit({ x, y, vx: 0.01, life: 0.35, size: 1.4, color: ink.bright, stretch: 9 });
      }
    }
  }

  *grids(): Iterable<RockGrid> {
    for (const r of this.byId.values()) yield r.grid;
  }

  /** What a click there orders: the block under it, or ore right beside it. */
  spotAt(x: number, y: number): string | null {
    for (const { grid } of this.byId.values()) {
      const i = grid.cellAt(x, y);
      if (i < 0) continue;
      let best = grid.isSolid(x, y) && grid.fill[i]! > ROCK_OPEN ? i : -1;
      let least = ROCK_CELL * 1.2;
      for (const j of [i, i - 1, i + 1, i - grid.w, i + grid.w, i - grid.w - 1, i - grid.w + 1, i + grid.w - 1, i + grid.w + 1]) {
        if (!(grid.ore[j]! > 0)) continue;
        const d = Math.hypot(grid.cellX(j) - x, grid.cellY(j) - y);
        if (d >= least) continue;
        least = d;
        best = j;
      }
      if (best >= 0) return rockSpotId(grid.id, best);
    }
    return null;
  }

  /** Where the block is that an id stands for. */
  placeOf(id: string): { x: number; y: number; grid: RockGrid; cell: number } | null {
    const spot = parseRockSpot(id);
    const grid = spot && this.byId.get(spot.rockId)?.grid;
    return grid ? { x: grid.cellX(spot.cell), y: grid.cellY(spot.cell), grid, cell: spot.cell } : null;
  }

  /** The nearest ore in sight, or else the nearest giant. */
  nearestMinerals(from: { x: number; y: number }): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let least = Infinity;
    const consider = (x: number, y: number) => {
      const d = (x - from.x) ** 2 + (y - from.y) ** 2;
      if (d >= least) return;
      least = d;
      best = { x, y };
    };
    for (const { grid, ore } of this.byId.values()) for (const i of ore) consider(grid.cellX(i), grid.cellY(i));
    if (!best) for (const g of this.giants) consider(g.x, g.y);
    return best;
  }

  /** Whether a rock with an ore of its own is within `reach` of its face. */
  isOreNear({ x, y }: { x: number; y: number }, reach: number): boolean {
    for (const r of this.byId.values()) if (r.fine > 0 && Math.hypot(r.x - x, r.y - y) < r.size + reach) return true;
    return false;
  }

  isBigNear({ x, y }: { x: number; y: number }, reach: number): boolean {
    for (const r of this.byId.values()) if (r.big && Math.hypot(r.x - x, r.y - y) < r.size + reach) return true;
    return false;
  }
}

function measure(rock: Rock) {
  const { grid } = rock;
  let n = 0;
  let x = 0;
  let y = 0;
  rock.ore.length = 0;
  for (let i = 0; i < grid.fill.length; i++) {
    if (grid.ore[i]! > 0) rock.ore.push(i);
    if (grid.fill[i]! <= ROCK_OPEN) continue;
    n++;
    x += grid.cellX(i);
    y += grid.cellY(i);
  }
  rock.x = n > 0 ? x / n : 0;
  rock.y = n > 0 ? y / n : 0;
  rock.size = Math.sqrt((n * ROCK_CELL * ROCK_CELL) / Math.PI);
  rock.big = n > BIG;
}
