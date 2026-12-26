import {
  HullPose,
  MODULE_RADIUS,
  PLAYER_CONTACT_RADIUS,
  PLAYER_MINING_REACH,
  UNIT_KIND_META,
} from "@openspace/shared";
import type { Asteroid } from "../entities/asteroids.js";
import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Hulls } from "../entities/modules.js";
import type { Unit } from "../entities/units.js";
import type { Fx } from "./fx.js";
import { INK } from "./palette.js";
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

interface Particle {
  sx: number; sy: number;
  ex: number; ey: number;
  age: number;
  size: number;
  spin: number;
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

    for (const a of asteroids.values()) {
      const ax = a.view.container.x;
      const ay = a.view.container.y;
      // Spawn one stream per active miner on this asteroid (not just the
      // first one) so a stack of miners reads as proportionally busier.
      collectMinersNear(a, ax, ay, units, local, remotes, hulls, (mx, my) => {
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
      fx.light(x, y, p.size * 1.8, COLOR, 0.4 * (1 - t * 0.6));
      fx.chip(x, y, p.size * (1 - t * 0.4), p.spin * (p.age + 1), COLOR, 1);
    }
  }
}

/** Yield (x, y) for every mining-capable entity in (relaxed) reach of
 *  this asteroid: every miner unit targeting it, plus the local player
 *  ship and any remote ship parked on it. Reach uses the server's gate
 *  plus VISUAL_REACH_SLACK so brief interpolation lag / physics jitter
 *  doesn't drop the visual stream. */
function collectMinersNear(
  a: Asteroid,
  ax: number,
  ay: number,
  units: Map<string, Unit>,
  local: LocalPlayer | null,
  remotes: Iterable<RemotePlayer>,
  hulls: Hulls,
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
  // A ship mines with whichever part of its hull is nearest the rock.
  const ship = (id: string, pose: HullPose) => {
    let best = Math.hypot(ax - pose.x, ay - pose.y) - PLAYER_CONTACT_RADIUS;
    let bx = pose.x;
    let by = pose.y;
    for (const m of hulls.of(id)) {
      const d = Math.hypot(ax - m.worldX, ay - m.worldY) - MODULE_RADIUS;
      if (d >= best) continue;
      best = d;
      bx = m.worldX;
      by = m.worldY;
    }
    if (best <= a.radius + PLAYER_MINING_REACH + VISUAL_REACH_SLACK) yield_(bx, by);
  };
  if (local && local.hp > 0) ship(local.id, local.pose);
  for (const r of remotes) if (r.hp > 0) ship(r.id, r.pose);
}
