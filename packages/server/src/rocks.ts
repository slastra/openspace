import { ORES, ORE_SHOWS_THROUGH, type OreGrade, ROCK_CELL, ROCK_FULL, ROCK_OPEN, RockGrid, lengthOf, oreLevel, packBlock, pushOut, rockBetween } from "@openspace/shared";

/**
 * The rocks of an arena, as the server knows them: exactly how much is left of
 * every block, and the ore nobody has found yet. What has been uncovered goes
 * to the clients (rock-views.ts); the rest stays here.
 */

/** Share of a stone block a miner digs away per second. */
const STONE_PER_SECOND = 0.8;
/** An ore block keeps this much of itself until it is empty, so that it
 *  doesn't look dug out while there is still something in it. */
const ORE_LEAST_FILL = 0.6;
/** How wide a hole an explosion makes, by how far it hurts. */
export const ROCK_BLAST_SHARE = 0.6;
/** An explosion leaves this share of the ore it reaches. */
const BLAST_ORE_KEPT = 0.5;
/** Ore under this is as good as none. */
const DREGS = 0.05;
/** Loose bits of stone of fewer blocks than this crumble. */
const CRUMBS = 6;
/** How wide the edge of a hole is, in units. */
const BLAST_EDGE = ROCK_CELL * 1.5;

export type RockKind = "patch" | "mid" | "giant";

/** What a miner gets out of a block of ore per second. Rich gold is hard, and
 *  the other ores harder: they are what a ship is a long time getting. */
export function oreRate(richness: number, kind = 0): number {
  return kind !== 0 ? FINE_ORE_RATE : gradeOf(richness) === 3 ? 1.2 : 2.5;
}
const FINE_ORE_RATE = 0.8;

/** How the clients draw a block that began with this much in it. There is
 *  less of the other ores to a block than of gold. */
export function gradeOf(richness: number, kind = 0): OreGrade {
  if (kind !== 0) return richness >= 25 ? 3 : richness >= 12 ? 2 : 1;
  return richness >= 60 ? 3 : richness >= 20 ? 2 : 1;
}

export class Rock {
  readonly grid: RockGrid;
  /** What is left of each block, 0 to 1. */
  readonly left: Float32Array;
  /** Minerals left in each block, and what it began with. */
  readonly ore: Float32Array;
  readonly rich: Float32Array;
  /** Which ore each block holds, as `oreIndex` numbers them. */
  readonly kinds: Uint8Array;
  /** Ore the pilots can see. */
  readonly shown: Uint8Array;
  /** Blocks the clients haven't heard the latest about. */
  readonly changed = new Set<number>();
  /** Goes up when a block opens, which is when ways through it change. */
  ways = 0;
  /** The miner at each block. */
  readonly claims = new Map<number, string>();
  /** The circle around all of it. */
  x = 0;
  y = 0;
  radius = 0;
  minerals = 0;
  /** The ore it has besides gold (0 for none), and how much of that is left. */
  fine = 0;
  fineLeft = 0;
  private open: number[] | null = null;
  loose = false;

  constructor(
    readonly id: string,
    readonly kind: RockKind,
    gx: number,
    gy: number,
    w: number,
    h: number,
  ) {
    this.grid = new RockGrid(id, gx, gy, w, h);
    this.left = new Float32Array(w * h);
    this.ore = new Float32Array(w * h);
    this.rich = new Float32Array(w * h);
    this.kinds = new Uint8Array(w * h);
    this.shown = new Uint8Array(w * h);
  }

  /** Once its blocks are in: what the clients may know, and how far it reaches. */
  finish() {
    const { grid, left, ore } = this;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    this.minerals = 0;
    this.fineLeft = 0;
    for (let i = 0; i < left.length; i++) {
      grid.fill[i] = Math.round(left[i]! * ROCK_FULL);
      this.minerals += ore[i]!;
      if (this.kinds[i] !== 0) this.fineLeft += ore[i]!;
      this.rich[i] = ore[i]!;
      if (grid.fill[i] === 0) continue;
      x0 = Math.min(x0, grid.cellX(i));
      x1 = Math.max(x1, grid.cellX(i));
      y0 = Math.min(y0, grid.cellY(i));
      y1 = Math.max(y1, grid.cellY(i));
    }
    this.x = (x0 + x1) / 2;
    this.y = (y0 + y1) / 2;
    for (let i = 0; i < left.length; i++) {
      if (grid.fill[i]! > 7) this.radius = Math.max(this.radius, lengthOf(grid.cellX(i) - this.x, grid.cellY(i) - this.y) + ROCK_CELL / 2);
      if (ore[i]! > 0 && this.isUncovered(i)) this.show(i);
    }
    this.changed.clear();
  }

  /** What the clients are told of a block. */
  readonly block = (i: number): number => packBlock(this.grid.fill[i]!, this.grid.ore[i]!, this.grid.kind[i]!);

  private level(i: number): number {
    return oreLevel(gradeOf(this.rich[i]!, this.kinds[i]!), this.ore[i]! / this.rich[i]!);
  }

  /** Ore a miner can get at. */
  faces(): number[] {
    if (this.open) return this.open;
    const out: number[] = [];
    for (let i = 0; i < this.ore.length; i++) if (this.ore[i]! > 0 && this.isOpenTo(i)) out.push(i);
    return (this.open = out);
  }

  /** Whether the space beside a block is open. */
  isOpenTo(i: number): boolean {
    const { fill, w } = this.grid;
    return fill[i - 1]! <= ROCK_OPEN || fill[i + 1]! <= ROCK_OPEN || fill[i - w]! <= ROCK_OPEN || fill[i + w]! <= ROCK_OPEN;
  }

  private isUncovered(i: number): boolean {
    const { fill, w } = this.grid;
    for (let dy = -ORE_SHOWS_THROUGH; dy <= ORE_SHOWS_THROUGH; dy++) {
      for (let dx = -ORE_SHOWS_THROUGH; dx <= ORE_SHOWS_THROUGH; dx++) if (fill[i + dy * w + dx]! <= ROCK_OPEN) return true;
    }
    return false;
  }

  private show(i: number) {
    this.shown[i] = 1;
    this.grid.ore[i] = this.level(i);
    this.grid.kind[i] = this.kinds[i]!;
    this.changed.add(i);
  }

  /** A miner works a block for a while, at `power` times the usual pace, for at
   *  most `room` minerals. Returns what it got. */
  dig(i: number, seconds: number, power = 1, room = Infinity): number {
    if (this.ore[i]! > 0) {
      const got = Math.min(this.ore[i]!, oreRate(this.rich[i]!, this.kinds[i]!) * power * seconds, room);
      this.takeOre(i, got);
      return got;
    }
    this.setLeft(i, this.left[i]! - STONE_PER_SECOND * power * seconds);
    return 0;
  }

  private takeOre(i: number, amount: number) {
    const isFine = this.kinds[i] !== 0;
    this.ore[i]! -= amount;
    this.minerals -= amount;
    if (isFine) this.fineLeft -= amount;
    if (this.ore[i]! <= DREGS) {
      this.minerals -= this.ore[i]!;
      if (isFine) this.fineLeft -= this.ore[i]!;
      // Sums of small numbers drift.
      if (this.minerals < DREGS) this.minerals = 0;
      if (this.fineLeft < DREGS) this.fineLeft = 0;
      this.ore[i] = 0;
      this.shown[i] = 0;
      this.grid.ore[i] = 0;
      this.grid.kind[i] = 0;
      this.setLeft(i, 0);
      return;
    }
    const share = this.ore[i]! / this.rich[i]!;
    if (this.shown[i]) {
      const level = this.level(i);
      if (level !== this.grid.ore[i]) {
        this.grid.ore[i] = level;
        this.changed.add(i);
      }
    }
    this.setLeft(i, Math.min(this.left[i]!, ORE_LEAST_FILL + (1 - ORE_LEAST_FILL) * share));
  }

  private setLeft(i: number, value: number) {
    const { fill, w } = this.grid;
    this.left[i] = value > 0 ? value : 0;
    const now = Math.round(this.left[i]! * ROCK_FULL);
    const was = fill[i]!;
    if (now === was) return;
    fill[i] = now;
    this.changed.add(i);
    if (was <= ROCK_OPEN || now > ROCK_OPEN) return;
    this.ways++;
    this.open = null;
    this.loose = true;
    for (let dy = -ORE_SHOWS_THROUGH; dy <= ORE_SHOWS_THROUGH; dy++) {
      for (let dx = -ORE_SHOWS_THROUGH; dx <= ORE_SHOWS_THROUGH; dx++) {
        const j = i + dy * w + dx;
        if (this.ore[j]! > 0 && !this.shown[j]) this.show(j);
      }
    }
  }

  /** Blow a hole in it. Some of the ore there is lost, the rest lies open. */
  blast(x: number, y: number, radius: number) {
    const { grid } = this;
    const reach = radius + BLAST_EDGE;
    if (!grid.isNear(x, y, reach)) return;
    const x0 = Math.max(1, Math.floor((x - reach) / ROCK_CELL) - grid.gx);
    const x1 = Math.min(grid.w - 2, Math.ceil((x + reach) / ROCK_CELL) - grid.gx);
    const y0 = Math.max(1, Math.floor((y - reach) / ROCK_CELL) - grid.gy);
    const y1 = Math.min(grid.h - 2, Math.ceil((y + reach) / ROCK_CELL) - grid.gy);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const i = cy * grid.w + cx;
        if (this.left[i] === 0) continue;
        const kept = 0.5 + (lengthOf(grid.cellX(i) - x, grid.cellY(i) - y) - radius) / BLAST_EDGE;
        if (kept >= this.left[i]!) continue;
        if (this.ore[i] === 0) this.setLeft(i, kept);
        else if (kept < 0.5) {
          const rest = this.ore[i]! * BLAST_ORE_KEPT;
          this.takeOre(i, rest < 1 ? this.ore[i]! : rest);
        }
      }
    }
  }

  /** Let go of bits of stone with nothing left to hold on to. */
  crumble() {
    this.loose = false;
    const { fill, w } = this.grid;
    const seen = new Uint8Array(fill.length);
    for (let start = 0; start < fill.length; start++) {
      if (seen[start] || fill[start]! <= ROCK_OPEN) continue;
      const piece = [start];
      seen[start] = 1;
      let ore = false;
      for (let n = 0; n < piece.length; n++) {
        const i = piece[n]!;
        if (this.ore[i]! > 0) ore = true;
        for (const j of [i - 1, i + 1, i - w, i + w]) {
          if (seen[j] || fill[j]! <= ROCK_OPEN) continue;
          seen[j] = 1;
          piece.push(j);
        }
      }
      if (piece.length < CRUMBS && !ore) for (const i of piece) this.setLeft(i, 0);
    }
    // And the thin edges that are left where a piece was.
    for (let i = w; i < fill.length - w; i++) {
      if (fill[i] === 0 || fill[i]! > ROCK_OPEN) continue;
      if (fill[i - 1]! <= ROCK_OPEN && fill[i + 1]! <= ROCK_OPEN && fill[i - w]! <= ROCK_OPEN && fill[i + w]! <= ROCK_OPEN) this.setLeft(i, 0);
    }
    this.loose = false;
  }
}

/** Width of the squares rocks are looked up by. */
const AREA = 2048;
const AREAS = 64;

/** Ticks between two rounds of tidying up. */
const CRUMBLE_TICKS = 10;

export class Rocks {
  readonly byId = new Map<string, Rock>();
  private readonly areas = new Map<number, Rock[]>();

  add(rock: Rock) {
    this.byId.set(rock.id, rock);
    this.eachArea(rock, (key) => {
      const area = this.areas.get(key);
      if (area) area.push(rock);
      else this.areas.set(key, [rock]);
    });
  }

  remove(rock: Rock) {
    this.byId.delete(rock.id);
    this.eachArea(rock, (key) => this.areas.set(key, (this.areas.get(key) ?? []).filter((r) => r !== rock)));
  }

  private eachArea({ x, y, radius }: Rock, each: (key: number) => void) {
    const reach = radius + ROCK_CELL;
    for (let ay = Math.floor((y - reach) / AREA); ay <= Math.floor((y + reach) / AREA); ay++) {
      for (let ax = Math.floor((x - reach) / AREA); ax <= Math.floor((x + reach) / AREA); ax++) each(ay * AREAS + ax);
    }
  }

  /** Every rock whose circle comes within `reach` of a point, once. */
  near(x: number, y: number, reach: number): Rock[] {
    const out: Rock[] = [];
    for (let ay = Math.floor((y - reach) / AREA); ay <= Math.floor((y + reach) / AREA); ay++) {
      for (let ax = Math.floor((x - reach) / AREA); ax <= Math.floor((x + reach) / AREA); ax++) {
        const area = this.areas.get(ay * AREAS + ax);
        if (!area) continue;
        for (const r of area) {
          const far = r.radius + ROCK_CELL + reach;
          const dx = r.x - x;
          const dy = r.y - y;
          if (dx * dx + dy * dy < far * far && !out.includes(r)) out.push(r);
        }
      }
    }
    return out;
  }

  /** The first rock in the way from one point to another, and how far along. */
  between(ax: number, ay: number, bx: number, by: number): { rock: Rock; t: number } | null {
    let first: { rock: Rock; t: number } | null = null;
    for (const rock of this.near((ax + bx) / 2, (ay + by) / 2, lengthOf(bx - ax, by - ay) / 2)) {
      const t = rockBetween(rock.grid, ax, ay, bx, by);
      if (t !== null && (!first || t < first.t)) first = { rock, t };
    }
    return first;
  }

  /** Whether nothing solid is between two points. */
  inSight(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
    return this.between(a.x, a.y, b.x, b.y) === null;
  }

  isSolid(x: number, y: number): boolean {
    return this.near(x, y, 0).some((r) => r.grid.isSolid(x, y));
  }

  /** Move a drone out of whatever rock it is in. */
  pushOut(x: number, y: number) {
    for (const r of this.near(x, y, 0)) {
      const out = pushOut(r.grid, x, y);
      if (out) return out;
    }
    return null;
  }

  blast(x: number, y: number, radius: number) {
    for (const r of this.near(x, y, radius + BLAST_EDGE)) r.blast(x, y, radius);
  }

  /** Work every block around a point at once. What came of it: whether there
   *  was anything to cut, and how much of each ore, by `oreIndex`. */
  grind(x: number, y: number, radius: number, seconds: number): { cut: boolean; ore: number[] } {
    const out = { cut: false, ore: ORES.map(() => 0) };
    for (const r of this.near(x, y, radius)) {
      const { grid } = r;
      const span = Math.ceil(radius / ROCK_CELL);
      for (let dy = -span; dy <= span; dy++) {
        for (let dx = -span; dx <= span; dx++) {
          const i = grid.cellAt(x + dx * ROCK_CELL, y + dy * ROCK_CELL);
          if (i < 0 || grid.fill[i] === 0 || lengthOf(grid.cellX(i) - x, grid.cellY(i) - y) > radius) continue;
          out.ore[r.kinds[i]!]! += r.dig(i, seconds);
          out.cut = true;
        }
      }
    }
    return out;
  }

  /** The nearest ore that lies open within `reach`. */
  nearestOre(x: number, y: number, reach: number, kind = -1): { rock: Rock; cell: number } | null {
    let best: { rock: Rock; cell: number } | null = null;
    let least = reach;
    for (const rock of this.near(x, y, reach)) {
      for (const cell of rock.faces()) {
        if (kind >= 0 && rock.kinds[cell] !== kind) continue;
        const d = lengthOf(rock.grid.cellX(cell) - x, rock.grid.cellY(cell) - y);
        if (d >= least) continue;
        least = d;
        best = { rock, cell };
      }
    }
    return best;
  }

  /** Once per tick. */
  tidy(tick: number) {
    if (tick % CRUMBLE_TICKS !== 0) return;
    for (const r of this.byId.values()) if (r.loose) r.crumble();
  }
}
