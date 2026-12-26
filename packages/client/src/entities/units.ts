import { UNIT_KIND_META } from "@openspace/shared";
import { parseHexColor } from "../render/colors.js";
import type { Fx } from "../render/fx.js";
import { Renderer } from "../render/renderer.js";
import { UnitView, createUnitSpriteView } from "../render/units.js";
import { RemoteInterpolator } from "../interpolation.js";
import { UnitSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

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
  /** Minerals a miner has aboard. */
  cargo: number;
  /** Inside its ship: not drawn once it has slipped in, and nothing on screen
   *  should point at it. */
  docked: boolean;
  /** Circling a wreck, so nobody's for now. */
  orphaned: boolean;
  /** Seconds since it left its bay; it grows to full size as it emerges. */
  private launchAge = LAUNCH_POP_SECONDS;
  private dockAge = DOCK_SECONDS;
  private speed = 0;
  private readonly tint: number;
  /** Last fireCount seen from server. An increase is a fire event. */
  lastFireCount: number;

  constructor(snap: UnitSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.ownerId = snap.ownerId;
    this.kind = snap.kind;
    this.color = snap.color;
    this.tint = parseHexColor(snap.color);
    this.view = createUnitSpriteView(snap.kind, snap.color);
    this.view.container.x = snap.x;
    this.view.container.y = snap.y;
    this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.view.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    // Units have their own layer, under ships and modules.
    renderer.units.addChild(this.view.container);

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
    this.orphaned = snap.orphaned;
  }

  render(renderTime: number, latestSnapshotT: number, dt: number, fx: Fx) {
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
    const speed = dt > 0 ? Math.min(400, Math.hypot(sample.x - container.x, sample.y - container.y) / dt) : 0;
    this.speed += (speed - this.speed) * Math.min(1, dt * 8);
    container.position.set(sample.x, sample.y);
    this.glow(sample.x, sample.y, sample.rotation, fx);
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
    this.view.setCargo(this.cargo / (UNIT_KIND_META[this.kind]?.cargo ?? 1));
    this.view.setHp(this.maxHp > 0 ? this.hp / this.maxHp : 0);
    this.view.setShield(this.maxShield > 0 ? this.shield / this.maxShield : 0);
  }

  /** Its engine: a spark at rest, a tail at speed. */
  private glow(x: number, y: number, rotation: number, fx: Fx) {
    if (this.docked) return;
    const back = rotation + Math.PI;
    const length = 8 + this.speed * 0.13;
    const ex = x + Math.cos(back) * 8;
    const ey = y + Math.sin(back) * 8;
    const far = length * 0.42;
    fx.streak(ex + Math.cos(back) * far, ey + Math.sin(back) * far, rotation, length, 6, this.tint, 0.65);
    fx.light(ex, ey, 6, this.tint, 0.7);
  }

  destroy(renderer: Renderer) {
    renderer.units.removeChild(this.view.container);
    this.view.container.destroy(WHOLE);
  }
}

export function renderUnits(
  units: Map<string, Unit>,
  renderTime: number,
  latestSnapshotT: number,
  dt: number,
  fx: Fx,
) {
  for (const unit of units.values()) unit.render(renderTime, latestSnapshotT, dt, fx);
}
