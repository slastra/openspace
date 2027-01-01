import { UNIT_KIND_META, type DroneStats, droneStats, fleetCore } from "@openspace/shared";
import { parseHexColor, shieldTint } from "../render/colors.js";
import { CORE_COLOR } from "../render/palette.js";
import type { Fx } from "../render/fx.js";
import { Renderer } from "../render/renderer.js";
import { UnitView, createUnitSpriteView } from "../render/units.js";
import { RemoteInterpolator } from "../interpolation.js";
import { UnitSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

/** Each kind's engines: where they are on the drone, and how wide they burn. */
const NOZZLES: Record<string, { x: number; y: number; width: number; reach: number }[]> = {
  rammer: [{ x: -5, y: 0, width: 12, reach: 1.35 }],
  miner: [{ x: -8, y: -3.6, width: 8, reach: 0.8 }, { x: -8, y: 3.6, width: 8, reach: 0.8 }],
  laser: [{ x: -7, y: 0, width: 8, reach: 1.15 }],
  gunner: [{ x: -7.5, y: -4.2, width: 8.5, reach: 0.95 }, { x: -7.5, y: 4.2, width: 8.5, reach: 0.95 }],
  repair: [{ x: -8, y: 0, width: 9, reach: 0.8 }],
  shielder: [{ x: -7, y: 0, width: 9, reach: 0.8 }],
};
/** A drone going this fast (u/s) burns at full. */
const FULL_BURN_SPEED = 300;
/** How far (radians) a flame can swing from straight back. */
const FLAME_SWING = 0.7;

const LAUNCH_POP_SECONDS = 0.18;
/** How long a drone takes to shrink into its bay. It is drawn a little
 *  behind the server, so this also lets it finish flying there. */
const DOCK_SECONDS = 0.16;

/**
 * Client-side mirror of a server Unit. Server-authoritative position lives
 * on the schema and is rendered via snapshot interpolation. No client-side
 * prediction or compensation — units behave purely as physics-driven entities
 * owned by the server, with the adaptive interpolation delay applied
 * uniformly to local-owned and remote-owned units alike.
 */
export class Unit {
  readonly id: string;
  readonly ownerId: string;
  readonly view: UnitView;
  interp: RemoteInterpolator;
  kind: string;
  color: string;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  targetId: string;
  /** What its ship's cores have made of its kind (fleet.ts), and what that
   *  makes it. */
  level = 0;
  stats: DroneStats;
  /** A repair drone's second beam, "" with none. */
  aidId = "";
  /** A laser's focus: what it last fired at, and how many shots in a row. */
  focusOn = "";
  focusShots = 0;
  /** Minerals a miner has aboard. */
  cargo: number;
  cargoOre: number;
  /** Inside its ship: not drawn once it has slipped in, and nothing on screen
   *  should point at it. */
  docked: boolean;
  /** Circling a wreck, so nobody's for now. */
  orphaned: boolean;
  /** Seconds since it left its bay; it grows to full size as it emerges. */
  private launchAge = LAUNCH_POP_SECONDS;
  private dockAge = DOCK_SECONDS;
  /** Smoothed velocity, and how hard the engine burns for it (0 to 1). */
  private vx = 0;
  private vy = 0;
  private burn = 0;
  private readonly phase = Math.random() * 10;
  private readonly tint: number;
  /** Last fireCount seen from server. An increase is a fire event. */
  lastFireCount: number;
  /** A shielder's bubble: whether it is up, how much it had left a frame ago,
   *  the glow of a hit, and how far it has opened since it formed. */
  bubbleUp = false;
  private bubbleLeft = 0;
  private flare = 0;
  private formed = 1;
  /** A shielder's bubble as drawn, and as its level makes it. */
  private readonly drawnReach: number;
  reach: number;
  /** The glow of a level just gained. */
  private raised = 0;

  constructor(snap: UnitSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.ownerId = snap.ownerId;
    this.kind = snap.kind;
    this.color = snap.color;
    this.tint = parseHexColor(snap.color);
    this.drawnReach = UNIT_KIND_META[snap.kind]?.shieldRange ?? 0;
    this.stats = droneStats(snap.kind, snap.level);
    this.level = snap.level;
    this.reach = this.stats.bubbleRange;
    this.aidId = snap.aidId;
    this.view = createUnitSpriteView(snap.kind, snap.color);
    this.view.container.x = snap.x;
    this.view.container.y = snap.y;
    this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.view.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    // Units have their own layer, over ships and modules.
    renderer.units.addChild(this.view.container);
    if (this.view.bubble) {
      this.view.bubble.visible = false;
      renderer.bubbles.addChild(this.view.bubble);
    }

    this.interp = new RemoteInterpolator();
    this.interp.push({
      t: snap.serverTime,
      x: snap.x,
      y: snap.y,
      rotation: snap.rotation,
    });

    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.targetId = snap.targetId;
    this.cargo = snap.cargo;
    this.cargoOre = snap.cargoOre;
    this.view.setLevel(snap.level);
    this.docked = snap.docked;
    this.orphaned = snap.orphaned;
    this.lastFireCount = snap.fireCount;
    this.view.container.visible = !snap.docked;
  }

  applyServerUpdate(snap: UnitSnapshot) {
    if (this.docked !== snap.docked) {
      this.docked = snap.docked;
      if (snap.docked) {
        this.dockAge = 0;
      } else {
        // Launched: start from the bay, not from where it last docked.
        this.interp = new RemoteInterpolator();
        this.launchAge = 0;
        this.view.container.visible = true;
      }
    }
    this.interp.push({
      t: snap.serverTime,
      x: snap.x,
      y: snap.y,
      rotation: snap.rotation,
    });
    this.kind = snap.kind;
    this.color = snap.color;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.targetId = snap.targetId;
    this.cargo = snap.cargo;
    this.cargoOre = snap.cargoOre;
    this.aidId = snap.aidId;
    if (snap.level !== this.level) {
      if (snap.level > this.level) this.raised = 1;
      this.level = snap.level;
      this.stats = droneStats(snap.kind, snap.level);
      this.reach = this.stats.bubbleRange;
      this.view.setLevel(snap.level);
    }
    this.orphaned = snap.orphaned;
  }

  render(renderTime: number, latestSnapshotT: number, dt: number, fx: Fx) {
    this.move(renderTime, latestSnapshotT, dt, fx);
    const { bubble, container } = this.view;
    // A level just landed: a ring in its core's color goes out from it.
    if (this.raised > 0) {
      if (this.raised === 1 && container.visible && !this.docked) {
        const core = fleetCore(this.kind);
        if (core) fx.emit({ x: container.x, y: container.y, life: 0.45, size: 12, endSize: 46, color: CORE_COLOR[core], alpha: 0.7 });
      }
      this.raised = Math.max(0, this.raised - dt * 2.2);
    }
    if (!bubble) return;
    const left = this.maxShield > 0 ? this.shield / this.maxShield : 0;
    const up = container.visible && !this.docked && left > 0;
    if (up && !this.bubbleUp) {
      // It forms: out from the drone, with a ring ahead of it.
      this.formed = 0;
      fx.emit({ x: container.x, y: container.y, life: 0.3, size: 40, endSize: this.reach * 2, color: shieldTint(this.tint), alpha: 0.35 });
    } else if (!up && this.bubbleUp && container.visible && !this.docked) {
      this.burst(fx);
    }
    this.bubbleUp = up;
    bubble.visible = up;
    if (!up) return;
    if (left < this.bubbleLeft - 0.004) this.flare = 1;
    this.bubbleLeft = left;
    this.flare = Math.max(0, this.flare - dt * 4.5);
    this.formed = Math.min(1, this.formed + dt * 3.5);
    // Nearly spent, it flickers.
    const weak = left < 0.3 ? 0.7 + 0.3 * Math.sin(renderTime / 45 + this.phase) : 1;
    bubble.alpha = Math.min(1, (0.16 + 0.2 * left) * weak + 0.6 * this.flare);
    bubble.position.copyFrom(container.position);
    const wider = this.drawnReach > 0 ? this.reach / this.drawnReach : 1;
    bubble.scale.set(container.scale.x * wider * (0.55 + 0.45 * easeOut(this.formed)) * (1 + 0.025 * this.flare));
  }

  /** The bubble gave out: it goes in a ring of shards. */
  private burst(fx: Fx) {
    const { x, y } = this.view.container;
    const color = shieldTint(this.tint);
    fx.emit({ x, y, life: 0.4, size: this.reach * 2, endSize: this.reach * 2.5, color, alpha: 0.4 });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
      fx.sparks(x + Math.cos(a) * this.reach, y + Math.sin(a) * this.reach, 1, color, 120, a, 0.5);
    }
  }

  private move(renderTime: number, latestSnapshotT: number, dt: number, fx: Fx) {
    if (this.docked) {
      if (!this.view.container.visible) return;
      this.dockAge += dt;
      if (this.dockAge >= DOCK_SECONDS) {
        this.view.container.visible = false;
        return;
      }
    }
    const sample = this.interp.sample(renderTime, latestSnapshotT);
    if (!sample) return;
    const { container } = this.view;
    if (dt > 0) {
      const vx = (sample.x - container.x) / dt;
      const vy = (sample.y - container.y) / dt;
      const ease = Math.min(1, dt * 8);
      // Not when it was somewhere else a frame ago.
      if (Math.hypot(vx, vy) < 1500) {
        this.vx += (vx - this.vx) * ease;
        this.vy += (vy - this.vy) * ease;
      }
    }
    container.position.set(sample.x, sample.y);
    this.drawThrust(sample.x, sample.y, sample.rotation, renderTime / 1000, dt, fx);
    if (this.docked) {
      this.view.container.scale.set(1 - 0.7 * (this.dockAge / DOCK_SECONDS));
    } else if (this.launchAge < LAUNCH_POP_SECONDS) {
      if (this.launchAge === 0) {
        fx.emit({ x: sample.x, y: sample.y, life: 0.2, size: 20, endSize: 8, color: this.tint, alpha: 0.8 });
        fx.sparks(sample.x, sample.y, 5, this.tint, 130, sample.rotation + Math.PI, 0.8);
      }
      this.launchAge = Math.min(LAUNCH_POP_SECONDS, this.launchAge + dt);
      this.view.container.scale.set(0.3 + 0.7 * (this.launchAge / LAUNCH_POP_SECONDS));
    }
    this.view.setRotation(sample.rotation);
    this.view.setCargo(this.cargo / (this.stats.cargo || 1), this.cargoOre);
    this.view.setHp(this.maxHp > 0 ? this.hp / this.maxHp : 0);
    this.view.setShield(this.maxShield > 0 ? this.shield / this.maxShield : 0);
  }

  /** Its engines: a pilot light at rest, a flame under way that leans away from
   *  where the drone is heading, and embers left behind it. */
  private drawThrust(x: number, y: number, rotation: number, clock: number, dt: number, fx: Fx) {
    if (this.docked) return;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const ahead = this.vx * cos + this.vy * sin;
    const across = this.vy * cos - this.vx * sin;
    // Sideways and backward count for less: the main engine isn't what does it.
    const wanted = Math.min(1, Math.hypot(Math.max(0, ahead), across * 0.7, Math.min(0, ahead) * 0.3) / FULL_BURN_SPEED);
    this.burn += (wanted - this.burn) * Math.min(1, dt * 10);
    const swing = Math.max(-FLAME_SWING, Math.min(FLAME_SWING, -across / FULL_BURN_SPEED));
    const back = rotation + Math.PI - swing;
    const flicker = 1 + 0.1 * Math.sin(clock * 47 + this.phase) + 0.07 * Math.sin(clock * 83 + this.phase * 3);
    for (const n of NOZZLES[this.kind] ?? NOZZLES.repair!) {
      const nx = x + n.x * cos - n.y * sin;
      const ny = y + n.x * sin + n.y * cos;
      const length = (7 + 23 * this.burn * n.reach) * flicker;
      fx.flame(nx, ny, back, length, n.width * (0.75 + 0.35 * this.burn), this.tint, 0.55 + 0.4 * this.burn);
      if (this.burn > 0.35 && fx.quiet && Math.random() < dt * 9 * this.burn) {
        const drift = back + (Math.random() - 0.5) * 0.5;
        const v = 30 + 40 * Math.random();
        fx.emit({
          x: nx + Math.cos(back) * length * 0.6,
          y: ny + Math.sin(back) * length * 0.6,
          vx: Math.cos(drift) * v,
          vy: Math.sin(drift) * v,
          life: 0.3 + 0.25 * Math.random(),
          size: 2.2,
          endSize: 0.6,
          color: this.tint,
          alpha: 0.6,
          drag: 2,
        });
      }
    }
  }

  destroy(renderer: Renderer) {
    renderer.units.removeChild(this.view.container);
    this.view.container.destroy(WHOLE);
    this.view.bubble?.destroy(WHOLE);
  }
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function renderUnits(
  units: Map<string, Unit>,
  renderTime: number,
  latestSnapshotT: number,
  dt: number,
  fx: Fx,
) {
  for (const unit of units.values()) unit.render(renderTime, latestSnapshotT, dt, fx);
}
