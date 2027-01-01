import {
  HullPose,
  PLAYER_MINING_REACH,
  ROCK_CELL,
  ROCK_OPEN,
  type RockGrid,
  UNIT_KIND_META,
} from "@openspace/shared";
import type { Asteroid } from "../entities/asteroids.js";
import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Rocks } from "../entities/rocks.js";
import type { Hulls, Module } from "../entities/modules.js";
import type { Unit } from "../entities/units.js";
import type { Fx } from "./fx.js";
import { INK, VAGUE, oreInk } from "./palette.js";
import { WorkSpot } from "./work-spot.js";

const COLOR = INK.mineral;
const LIFE = 0.5;
/** Per-link spawn rate (poisson). At 16/sec with 0.5s lifetime
 *  about 8 are in flight: enough to read as a stream, few enough to see
 *  each one. */
const SPAWN_CHANCE_PER_SECOND = 16;
/** Extra slack added to the visual reach check beyond the server's
 *  contact-radius + asteroid radius + miningReach formula. Covers the
 *  ~150ms interpolation lag at mining onset and the few-pixel Rapier
 *  jitter while the miner is pressed against the rock — without this,
 *  the visual gate flickered off whenever the rendered position was
 *  briefly outside the tiny `miningReach` window. */
const VISUAL_REACH_SLACK = 30;

/** From the middle of a block to a miner at it, with some slack for lag. */
const DRILL_REACH = 105;
const SHIP_REACH = ROCK_CELL + PLAYER_MINING_REACH * 2;

/** A block of a rock. */
interface Spot {
  x: number;
  y: number;
  grid: RockGrid;
  cell: number;
}

interface Particle {
  sx: number; sy: number;
  ex: number; ey: number;
  age: number;
  size: number;
  spin: number;
  /** The ore it is a chip of, if not gold. */
  color?: number;
}

/**
 * Chips of mineral that drift from each asteroid toward whatever's
 * mining it (a miner unit, or a player ship parked on it). Spawned
 * stochastically each frame.
 */
export class MiningParticleLayer {
  private particles: Particle[] = [];

  /** Where the drilling is this frame, for its sound. */
  readonly work = new WorkSpot();

  constructor(private readonly fx: Fx) {}

  render(
    rocks: Rocks,
    asteroids: Map<string, Asteroid>,
    units: Map<string, Unit>,
    local: LocalPlayer | null,
    remotes: Iterable<RemotePlayer>,
    hulls: Hulls,
    dt: number,
  ) {
    const { fx, work } = this;
    work.clear();
    const spawnP = dt * SPAWN_CHANCE_PER_SECOND;

    for (const u of units.values()) {
      if (u.docked || !UNIT_KIND_META[u.kind]?.miningDps) continue;
      const spot = rocks.placeOf(u.targetId);
      if (spot) this.drill(spot, u.view.container.x, u.view.container.y, spawnP);
    }
    const ship = (id: string, pose: HullPose) => {
      const spot = blockBeside(rocks, pose, hulls.of(id));
      if (spot) this.drill(spot, spot.fromX, spot.fromY, spawnP * 0.5);
    };
    if (local && local.hp > 0) ship(local.id, local.pose);
    for (const r of remotes) if (r.hp > 0) ship(r.id, r.pose);

    for (const a of asteroids.values()) {
      const ax = a.view.container.x;
      const ay = a.view.container.y;
      // Spawn one stream per active miner on this asteroid (not just the
      // first one) so a stack of miners reads as proportionally busier.
      collectMinersNear(a, ax, ay, units, (mx, my) => {
        work.add(ax, ay);
        if (Math.random() >= spawnP) return;
        const angle = Math.atan2(my - ay, mx - ax) + (Math.random() - 0.5) * 0.8;
        this.particles.push({
          sx: ax + Math.cos(angle) * a.radius * 0.95,
          sy: ay + Math.sin(angle) * a.radius * 0.95,
          ex: mx,
          ey: my,
          age: 0,
          size: 2.6 + 2.4 * Math.random(),
          spin: (Math.random() - 0.5) * 16,
        });
        // The drill biting.
        if (Math.random() < 0.35) {
          const bx = ax + Math.cos(angle) * a.radius;
          const by = ay + Math.sin(angle) * a.radius;
          fx.sparks(bx, by, 2, INK.mineral, 110, angle, 1.2);
          fx.emit({ x: bx, y: by, life: 0.1, size: 7, endSize: 3, color: INK.mineral, alpha: 0.45 });
        }
      });
    }

    this.fly(dt);
  }

  /** One miner at one block: chips out of ore fly to it, stone only crumbles. */
  private drill({ x, y, grid, cell }: Spot, mx: number, my: number, spawnP: number) {
    const away = Math.hypot(mx - x, my - y);
    if (away > DRILL_REACH || grid.fill[cell]! <= ROCK_OPEN) return;
    this.work.add(x, y);
    if (Math.random() >= spawnP) return;
    const angle = Math.atan2(my - y, mx - x);
    const bx = x + Math.cos(angle) * Math.min(away, ROCK_CELL / 2);
    const by = y + Math.sin(angle) * Math.min(away, ROCK_CELL / 2);
    if (grid.ore[cell] === 0) {
      this.fx.chips(bx, by, 1, VAGUE.dim, 60, 3, angle, 1.4);
      if (Math.random() < 0.3) this.fx.smoke(bx, by, 1, 9, 8);
      return;
    }
    const color = oreInk(grid.kind[cell]!).main;
    this.particles.push({ sx: bx, sy: by, ex: mx, ey: my, age: 0, size: 2.6 + 2.4 * Math.random(), spin: (Math.random() - 0.5) * 16, color });
    if (Math.random() < 0.35) this.fx.sparks(bx, by, 2, color, 110, angle, 1.2);
  }

  private fly(dt: number) {
    const { fx } = this;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.age += dt;
      if (p.age >= LIFE) {
        this.particles.splice(i, 1);
        continue;
      }
      const t = p.age / LIFE;
      const eased = t * t; // accelerate as ore is "pulled in"
      const x = p.sx + (p.ex - p.sx) * eased;
      const y = p.sy + (p.ey - p.sy) * eased;
      fx.light(x, y, p.size * 1.8, p.color ?? COLOR, 0.4 * (1 - t * 0.6));
      fx.chip(x, y, p.size * (1 - t * 0.4), p.spin * (p.age + 1), p.color ?? COLOR, 1);
    }
  }
}

/** The block a ship is digging at: the one nearest to any of its parts, ore
 *  before stone, as the server has it. */
function blockBeside(rocks: Rocks, pose: HullPose, parts: Iterable<Module>): (Spot & { fromX: number; fromY: number }) | null {
  let best: (Spot & { fromX: number; fromY: number }) | null = null;
  let least = SHIP_REACH;
  for (const grid of rocks.grids()) {
    if (!grid.isNear(pose.x, pose.y, 1200)) continue;
    const look = (px: number, py: number) => {
      const at = grid.cellAt(px, py);
      if (at < 0) return;
      for (const i of [at - 1, at + 1, at - grid.w, at + grid.w, at]) {
        if (!(grid.fill[i]! > ROCK_OPEN)) continue;
        const x = grid.cellX(i);
        const y = grid.cellY(i);
        const d = Math.hypot(x - px, y - py) * (grid.ore[i]! > 0 ? 0.5 : 1);
        if (d >= least) continue;
        least = d;
        best = { x, y, grid, cell: i, fromX: px, fromY: py };
      }
    };
    look(pose.x, pose.y);
    for (const m of parts) look(m.worldX, m.worldY);
  }
  return best;
}

/** Yield (x, y) of every miner at this chunk, in reach by the server's reckoning
 *  and VISUAL_REACH_SLACK, so that a moment of lag doesn't stop the stream. */
function collectMinersNear(
  a: Asteroid,
  ax: number,
  ay: number,
  units: Map<string, Unit>,
  yield_: (mx: number, my: number) => void,
): void {
  for (const u of units.values()) {
    const meta = UNIT_KIND_META[u.kind];
    if (!meta?.miningDps) continue;
    if (u.targetId !== a.id) continue;
    const ux = u.view.container.x;
    const uy = u.view.container.y;
    const reach =
      meta.contactRadius + a.radius + (meta.miningReach ?? 0) + VISUAL_REACH_SLACK;
    const dx = ax - ux;
    const dy = ay - uy;
    if (dx * dx + dy * dy <= reach * reach) yield_(ux, uy);
  }
}
