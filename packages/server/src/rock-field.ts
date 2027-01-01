import { ASTEROID_MIN_SPACING, ASTEROID_SPAWN_MARGIN, FINE_ORES, ROCK_CELL, ROCK_FULL, ROCK_MARGIN, ROCK_OPEN, WORLD_HEIGHT, WORLD_WIDTH, clamp01, lengthOf, oreIndex } from "@openspace/shared";
import { Rock, type RockKind, type Rocks } from "./rocks.js";

/** Where the rocks are and what is in them. They lie in winding belts with
 *  open space between, so that a rock is somewhere to go. */

interface Vein {
  /** One in the face of the rock, for all to see. */
  atSurface: boolean;
  blocks: number;
  minerals: number;
  /** Which ore, as `oreIndex` numbers them: gold if left out. */
  ore?: number;
}

interface Plan {
  count: number;
  /** Farthest it may reach from its middle, and how far from its neighbors. */
  reach: number;
  gap: number;
}

const PLANS: Record<RockKind, Plan> = {
  giant: { count: 16, reach: 1100, gap: 2500 },
  mid: { count: 170, reach: 430, gap: 700 },
  patch: { count: 520, reach: 290, gap: 420 },
};
const KINDS: RockKind[] = ["giant", "mid", "patch"];

/** How narrow the belts are, and the odds of a rock outside of them. */
const BELT_SHARPNESS = 7;
const STRAY = 0.045;

/** A used-up rock is replaced after this long, */
const REPLACE_SECONDS = 90;
const CHECK_TICKS = 60;
/** with this few minerals left, and nobody this near to it or to the new one. */
const USED_UP = 4;
const UNSEEN = 2400;

/** With this little of it left, a block is open space. */
const OPEN = ROCK_OPEN / ROCK_FULL;

/** A rounded piece of rock. */
export interface Lump {
  x: number;
  y: number;
  radius: number;
  veins: readonly Vein[];
}

/** Put a rock together from one lump, or from a few near each other that are
 *  a patch. Each is a circle with a few slow waves to its edge. */
export function buildRock(id: string, kind: RockKind, lumps: readonly Lump[], random: () => number, bumps = 1): Rock {
  const most = 1 + 0.32 * bumps;
  const from = (at: (l: Lump) => number) => Math.floor(Math.min(...lumps.map((l) => at(l) - l.radius * most)) / ROCK_CELL) - ROCK_MARGIN;
  const to = (at: (l: Lump) => number) => Math.ceil(Math.max(...lumps.map((l) => at(l) + l.radius * most)) / ROCK_CELL) + ROCK_MARGIN;
  const gx = from((l) => l.x);
  const gy = from((l) => l.y);
  const w = to((l) => l.x) - gx + 1;
  const h = to((l) => l.y) - gy + 1;
  const rock = new Rock(id, kind, gx, gy, w, h);
  const { grid, left } = rock;
  const edges = lumps.map(({ radius }) => {
    const waves = [2, 3, 4, 5, 7, 9].map((n) => ({ n, size: (random() * 0.15 * bumps) / Math.sqrt(n / 2), phase: random() * Math.PI * 2 }));
    return (angle: number) => radius * (1 - 0.05 * bumps + waves.reduce((sum, { n, size, phase }) => sum + size * Math.sin(angle * n + phase), 0));
  });
  for (let y = ROCK_MARGIN - 1; y <= h - ROCK_MARGIN; y++) {
    for (let x = ROCK_MARGIN - 1; x <= w - ROCK_MARGIN; x++) {
      const i = y * w + x;
      lumps.forEach((l, n) => {
        const dx = grid.cellX(i) - l.x;
        const dy = grid.cellY(i) - l.y;
        const share = clamp01(0.5 + (edges[n]!(Math.atan2(dy, dx)) - lengthOf(dx, dy)) / (ROCK_CELL * 1.5));
        if (share > left[i]!) left[i] = share;
      });
    }
  }
  lumps.forEach((l, n) => {
    for (const vein of l.veins) layVein(rock, l.x, l.y, edges[n]!, vein, random);
  });
  rock.finish();
  return rock;
}

/** Ore, as a winding body of blocks side by side. */
function layVein(rock: Rock, cx: number, cy: number, edge: (angle: number) => number, vein: Vein, random: () => number) {
  const { grid, left, ore } = rock;
  const angle = random() * Math.PI * 2;
  let out = edge(angle) * (vein.atSurface ? 1.1 : 0.12 + 0.55 * random());
  // In from outside to the first block there is.
  const isRock = () => left[grid.cellAt(cx + Math.cos(angle) * out, cy + Math.sin(angle) * out)]! > OPEN;
  while (vein.atSurface && out > 0 && !isRock()) out -= ROCK_CELL / 4;
  let x = cx + Math.cos(angle) * out;
  let y = cy + Math.sin(angle) * out;
  // One at the surface runs along it.
  let way = vein.atSurface ? angle + (random() < 0.5 ? 1 : -1) * (Math.PI * 0.6) : random() * Math.PI * 2;
  const blocks: number[] = [];
  const taken = new Set<number>();
  for (let step = 0; step < vein.blocks * 4 && blocks.length < vein.blocks; step++) {
    const wide = vein.blocks > 20 ? 1.9 : 1.2;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const i = grid.cellAt(x + dx * ROCK_CELL, y + dy * ROCK_CELL);
        if (i < 0 || taken.has(i) || left[i]! <= OPEN || ore[i]! > 0 || lengthOf(dx, dy) > wide || blocks.length >= vein.blocks) continue;
        taken.add(i);
        blocks.push(i);
      }
    }
    // Toward the middle again once it has wandered out.
    if (lengthOf(x - cx, y - cy) > edge(Math.atan2(y - cy, x - cx)) * 0.9) way = Math.atan2(cy - y, cx - x) + (random() - 0.5);
    way += (random() - 0.5) * 1.2;
    x += Math.cos(way) * ROCK_CELL;
    y += Math.sin(way) * ROCK_CELL;
  }
  for (const i of blocks) {
    ore[i] = vein.minerals / blocks.length;
    rock.kinds[i] = vein.ore ?? 0;
    // Whole, even at the edge: ore is hard.
    left[i] = Math.max(left[i]!, 0.75);
  }
}

/** Smooth noise, 0 to 1, over squares of `scale`. */
function noise(random: () => number, scale: number): (x: number, y: number) => number {
  const size = Math.ceil(WORLD_WIDTH / scale) + 2;
  const grid = Float32Array.from({ length: size * size }, random);
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const u = x / scale;
    const v = y / scale;
    const a = Math.floor(u);
    const b = Math.floor(v);
    const s = ease(u - a);
    const t = ease(v - b);
    const at = (dx: number, dy: number) => grid[(b + dy) * size + a + dx]!;
    return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
  };
}

/** Where a rock is, and how far around it is its own. */
export interface Site {
  kind: RockKind;
  x: number;
  y: number;
  reach: number;
  rock: Rock;
  usedUpAt: number | null;
}

/** Whether there is nothing left in a rock to come for. One with an ore
 *  besides gold is there for that. */
function isUsedUp(rock: Rock): boolean {
  return (rock.fine !== 0 ? rock.fineLeft : rock.minerals) <= USED_UP;
}

export class RockField {
  readonly sites: Site[] = [];
  private counter = 0;
  private readonly wide: (x: number, y: number) => number;
  private readonly fine: (x: number, y: number) => number;

  constructor(
    private readonly rocks: Rocks,
    private readonly random: () => number = Math.random,
  ) {
    this.wide = noise(random, 15_000);
    this.fine = noise(random, 6_000);
  }

  /** Fill an empty arena. */
  fill() {
    for (const kind of KINDS) for (let i = 0; i < PLANS[kind].count; i++) this.place(kind, () => true);
  }

  /** Replace what has been used up, out of everybody's sight. */
  update(tick: number, now: number, pilots: readonly { x: number; y: number }[], isFree: (x: number, y: number, radius: number) => boolean) {
    if (tick % CHECK_TICKS !== 0) return;
    const unseen = (x: number, y: number, reach: number) => pilots.every((p) => lengthOf(p.x - x, p.y - y) > reach + UNSEEN);
    for (const [n, site] of this.sites.entries()) {
      if (!isUsedUp(site.rock)) continue;
      site.usedUpAt ??= now;
      if (now - site.usedUpAt < REPLACE_SECONDS * 1000 || !unseen(site.x, site.y, site.reach)) continue;
      this.sites.splice(n, 1);
      this.rocks.remove(site.rock);
      // The same ore again, so that what is where stays as it was dealt.
      this.place(site.kind, (x, y, reach) => unseen(x, y, reach) && isFree(x, y, reach), site.rock.fine);
      return; // one at a time: the next has its turn in a moment
    }
  }

  /** Whether a circle keeps clear of every rock. */
  isClear(x: number, y: number, radius: number): boolean {
    return this.rocks.near(x, y, radius + ASTEROID_MIN_SPACING).every((r) => lengthOf(r.x - x, r.y - y) > r.radius + radius + ASTEROID_MIN_SPACING);
  }

  /** The ore a new rock gets besides gold. Of those there are fewest rocks
   *  of its size with, the one that is farthest to go for from there: so that
   *  there is as much of each, and all four within reach of anywhere. */
  private deal(kind: RockKind, x: number, y: number): number {
    if (kind === "patch") return 0;
    const ores = FINE_ORES.map(oreIndex);
    const count = (ore: number) => this.sites.filter((s) => s.kind === kind && s.rock.fine === ore).length;
    const fewest = Math.min(...ores.map(count));
    let best: number[] = [];
    let most = -1;
    for (const ore of ores) {
      if (count(ore) > fewest) continue;
      let near = Infinity;
      for (const s of this.sites) if (s.rock.fine === ore) near = Math.min(near, lengthOf(s.x - x, s.y - y));
      if (near > most) best = [];
      if (near >= most) {
        most = near;
        best.push(ore);
      }
    }
    return best[Math.floor(this.random() * best.length)]!;
  }

  private place(kind: RockKind, accept: (x: number, y: number, reach: number) => boolean, fine?: number) {
    const plan = PLANS[kind];
    const margin = ASTEROID_SPAWN_MARGIN + plan.reach;
    for (let tries = 0; tries < 500; tries++) {
      const x = margin + this.random() * (WORLD_WIDTH - 2 * margin);
      const y = margin + this.random() * (WORLD_HEIGHT - 2 * margin);
      const belt = 1 - Math.abs(this.wide(x, y) * 0.75 + this.fine(x, y) * 0.25 - 0.5) * BELT_SHARPNESS;
      if (this.random() > Math.max(STRAY, belt)) continue;
      if (this.sites.some((s) => lengthOf(s.x - x, s.y - y) < s.reach + plan.reach + plan.gap)) continue;
      if (!accept(x, y, plan.reach)) continue;
      const rock = makeRock(`k${++this.counter}`, kind, x, y, this.random, fine ?? this.deal(kind, x, y));
      this.rocks.add(rock);
      this.sites.push({ kind, x, y, reach: plan.reach, rock, usedUpAt: null });
      return;
    }
  }
}

/** A rock of a kind, with what is usually in one. `fine` is the ore it has
 *  besides gold, as `oreIndex` numbers them: some of it in its face, to tell
 *  what rock it is by, and the bulk of it inside. Patches are gold alone. */
export function makeRock(id: string, kind: RockKind, x: number, y: number, random: () => number, fine = 0): Rock {
  const rock = layRock(id, kind, x, y, random, fine);
  if (kind !== "patch") rock.fine = fine;
  return rock;
}

function layRock(id: string, kind: RockKind, x: number, y: number, random: () => number, fine: number): Rock {
  if (kind === "giant") {
    const gold = fine === 0 ? 4 : 2;
    const deposits: Vein[] = Array.from({ length: gold }, () => ({ atSurface: false, blocks: 80, minerals: 6400 }));
    const seams: Vein[] = Array.from({ length: fine === 0 ? 5 : 3 }, (_, i) => ({ atSurface: i < (fine === 0 ? 4 : 2), blocks: 24, minerals: 840 }));
    // First what tells it apart, while there is room for it in the face.
    const own: Vein[] =
      fine === 0
        ? []
        : [
            ...Array.from({ length: 2 }, (): Vein => ({ atSurface: true, blocks: 24, minerals: 300, ore: fine })),
            ...Array.from({ length: 2 }, (): Vein => ({ atSurface: false, blocks: 80, minerals: 2400, ore: fine })),
          ];
    return buildRock(id, kind, [{ x, y, radius: 740 + random() * 120, veins: [...own, ...deposits, ...seams] }], random);
  }
  if (kind === "mid") {
    const veins: Vein[] =
      fine === 0
        ? [
            { atSurface: true, blocks: 12, minerals: 360 },
            { atSurface: false, blocks: 20, minerals: 800 },
            { atSurface: random() < 0.5, blocks: 12, minerals: 360 },
          ]
        : [
            { atSurface: true, blocks: 8, minerals: 80, ore: fine },
            { atSurface: true, blocks: 12, minerals: 360 },
            { atSurface: false, blocks: 16, minerals: 240, ore: fine },
            { atSurface: false, blocks: 20, minerals: 800 },
          ];
    return buildRock(id, kind, [{ x, y, radius: 260 + random() * 90, veins }], random);
  }
  const count = 3 + Math.floor(random() * 2);
  const turn = random() * Math.PI * 2;
  const lumps = Array.from({ length: count }, (_, i): Lump => {
    const angle = turn + ((i + (random() - 0.5) * 0.4) / count) * Math.PI * 2;
    const far = 150 + random() * 25;
    const radius = i === 0 ? 88 : 52 + random() * 22;
    return { x: x + Math.cos(angle) * far, y: y + Math.sin(angle) * far, radius, veins: [i === 0 ? { atSurface: true, blocks: 8, minerals: 96 } : { atSurface: true, blocks: 5, minerals: 54 }] };
  });
  return buildRock(id, kind, lumps, random, 0.6);
}
