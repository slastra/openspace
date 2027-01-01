import { Container, Graphics } from "pixi.js";
import { HullPose, MODULE_BUILD_START_HP_FRAC, MODULE_KIND_META, cellToWorld, isDerelict, moduleBuildProgress, moduleLevel, upgradeSeconds } from "@openspace/shared";
import type { Fx } from "../render/fx.js";
import { Renderer } from "../render/renderer.js";
import { ModuleView, WRECKED_BELOW, createModuleView } from "../render/modules.js";
import { type HullLight, createHullLight, drawSilhouette } from "../render/module-art.js";
import { parseHexColor } from "../render/colors.js";
import { INK, VAGUE } from "../render/palette.js";
import { ModuleSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

/**
 * Client-side mirror of a server Module. The server doesn't send where it is
 * in the world: `Hulls.setPose` derives that from the pose its ship is drawn
 * at, so a module can't drift from its hull.
 */
export class Module {
  readonly id: string;
  readonly ownerId: string;
  readonly view: ModuleView;
  readonly kind: string;
  readonly color: string;
  readonly gx: number;
  readonly gy: number;
  /** Where it was last drawn. */
  worldX = 0;
  worldY = 0;
  hp: number;
  shield: number;
  maxHp: number;
  targetId: string;
  /** Last fireCount seen from server. An increase is a fire event. */
  lastFireCount: number;
  /** Server time construction finishes; 0 once complete. */
  completesAt: number;
  core: string;
  level: number;
  facing: number;
  /** Server time the upgrade under way is done, 0 with none. */
  upgradesAt: number;

  constructor(snap: ModuleSnapshot) {
    this.id = snap.id;
    this.ownerId = snap.ownerId;
    this.kind = snap.kind;
    this.color = snap.color;
    this.gx = snap.gx;
    this.gy = snap.gy;
    this.hp = snap.hp;
    this.shield = snap.shield;
    this.maxHp = snap.maxHp;
    this.targetId = snap.targetId;
    this.lastFireCount = snap.fireCount;
    this.completesAt = snap.completesAt;
    this.core = snap.core;
    this.level = snap.level;
    this.upgradesAt = snap.upgradesAt;
    this.facing = snap.facing;
    this.view = createModuleView(snap.kind, snap.color, { facing: snap.facing });
    this.view.setCore(snap.core, snap.level);
    this.view.setLevel(moduleLevel(this));
    this.view.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    if (isDerelict(snap.ownerId)) this.view.container.tint = burnt(snap.gx, snap.gy);
    // The hull's own frame: its container carries the ship's pose.
    const at = cellToWorld({ x: 0, y: 0, rotation: 0 }, snap.gx, snap.gy);
    this.view.container.position.set(at.x, at.y);
    this.view.setHp(this.finished && snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.view.setRotation(snap.rotation);
  }

  /** True once the server has marked construction complete. */
  get finished(): boolean {
    return this.completesAt <= 0;
  }

  /** Being built or upgraded. */
  get busy(): boolean {
    return !this.finished || this.upgradesAt > 0;
  }

  /** Per-frame while busy: advance the construction bar from the
   *  server clock, so it fills smoothly between snapshots. */
  tickConstruction(serverNow: number) {
    const meta = MODULE_KIND_META[this.kind];
    if (!meta) return;
    if (this.finished && this.upgradesAt > 0) {
      const left = (this.upgradesAt - serverNow) / (upgradeSeconds(this) * 1000);
      this.view.setConstruction(Math.min(0.999, Math.max(0, 1 - left)), true);
      return;
    }
    // Hold just short of done until the server confirms completion.
    const progress = this.finished ? 1 : Math.min(0.999, moduleBuildProgress(meta, this.completesAt, serverNow));
    this.view.setConstruction(progress);
    if (this.finished || this.maxHp <= 0) return;
    // HP climbs with the work, and the construction bar already says so. Show
    // health only once it falls behind, which means something is shooting it.
    const expected = MODULE_BUILD_START_HP_FRAC + (1 - MODULE_BUILD_START_HP_FRAC) * progress;
    const health = this.hp / this.maxHp / expected;
    this.view.setHp(health > 0.9 ? 1 : health);
  }

  /** Cannons: point to another side. */
  face(facing: number) {
    this.facing = facing;
    this.view.setFacing(facing);
  }

  applyServerUpdate(snap: ModuleSnapshot) {
    this.completesAt = snap.completesAt;
    this.upgradesAt = snap.upgradesAt;
    this.hp = snap.hp;
    this.shield = snap.shield;
    this.maxHp = snap.maxHp;
    this.targetId = snap.targetId;
    if (snap.core !== this.core || snap.level !== this.level) {
      this.core = snap.core;
      this.level = snap.level;
      this.view.setCore(snap.core, snap.level);
      this.view.setLevel(moduleLevel(this));
    }
    if (snap.facing !== this.facing) this.face(snap.facing);
    this.view.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    if (this.finished) this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 0);
    this.view.setRotation(snap.rotation);
  }
}

/** How dark a part of the derelict has gone: patchy, and worst around a few
 *  old hits. Always the same for the same cell. */
function burnt(gx: number, gy: number): number {
  const speckle = Math.abs(Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453) % 1;
  const scorch = Math.sin(gx * 0.55 + 1) * Math.cos(gy * 0.7 - gx * 0.2);
  const level = Math.round(255 * Math.min(1, Math.max(0.35, 0.68 + 0.3 * scorch + 0.24 * (speckle - 0.5))));
  return (level << 16) | (level << 8) | level;
}

interface HullEntry {
  container: Container;
  /** The outline of the whole ship, under its modules. */
  outline: Graphics;
  outlined: boolean;
  /** Light on its rim and plates, over its modules. */
  light: HullLight;
  litAt: number;
  modules: Module[];
  /** The pose its modules were last placed for; "" after one was added. */
  posedAt: string;
}

const NO_MODULES: readonly Module[] = [];

/**
 * Every ship's modules, grouped by owner. A module can reach the client
 * before its ship does (or outlive it by a snapshot), so hulls are keyed by
 * owner id and stay hidden until the game loop gives them a pose.
 */
export class Hulls {
  private readonly byOwner = new Map<string, HullEntry>();

  constructor(private readonly renderer: Renderer) {}

  /** The modules on `ownerId`'s ship. Don't hold on to it: it is live. */
  of(ownerId: string): readonly Module[] {
    return this.byOwner.get(ownerId)?.modules ?? NO_MODULES;
  }

  add(m: Module) {
    let hull = this.byOwner.get(m.ownerId);
    if (!hull) {
      // zIndex under the ships (10+), so the core and engines draw on top.
      const container = new Container({ zIndex: 5, visible: false });
      const outline = new Graphics();
      container.addChild(outline);
      hull = { container, outline, outlined: false, light: createHullLight(), litAt: Number.NaN, modules: [], posedAt: "" };
      this.renderer.entities.addChild(hull.container);
      this.byOwner.set(m.ownerId, hull);
    }
    hull.modules.push(m);
    hull.posedAt = "";
    hull.outlined = false;
    hull.container.addChild(m.view.container);
    if (m.view.barrel) this.renderer.barrels.attach(m.view.barrel);
    this.renderer.marks.attach(...m.view.marks);
  }

  remove(m: Module) {
    const hull = this.byOwner.get(m.ownerId);
    if (!hull) return;
    hull.modules = hull.modules.filter((other) => other !== m);
    hull.outlined = false;
    m.view.container.destroy(WHOLE);
    if (hull.modules.length > 0) return;
    hull.container.destroy(WHOLE);
    this.byOwner.delete(m.ownerId);
  }

  /** Draw a ship's hull at the pose its core is drawn at this frame. */
  setPose(ownerId: string, pose: HullPose, alpha: number, visible: boolean) {
    const hull = this.byOwner.get(ownerId);
    if (!hull) return;
    hull.container.position.set(pose.x, pose.y);
    hull.container.rotation = pose.rotation;
    hull.container.alpha = alpha;
    hull.container.visible = visible;
    if (!hull.outlined && hull.modules[0]) {
      hull.outlined = true;
      const { color } = hull.modules[0];
      const wreck = isDerelict(ownerId);
      const cells = [{ gx: 0, gy: 0 }, ...hull.modules];
      drawSilhouette(hull.outline, cells, parseHexColor(color));
      hull.light.draw(cells);
      // Over the modules, whichever came last.
      hull.container.addChild(hull.light.container);
      hull.litAt = Number.NaN;
      hull.outline.tint = wreck ? 0x8a8a8a : 0xffffff;
    }
    if (pose.rotation !== hull.litAt) {
      hull.litAt = pose.rotation;
      hull.light.turn(pose.rotation);
    }
    // Most of the time most ships in view don't move, the derelict never.
    const at = `${pose.x} ${pose.y} ${pose.rotation}`;
    if (at === hull.posedAt) return;
    hull.posedAt = at;
    for (const m of hull.modules) {
      const p = cellToWorld(pose, m.gx, m.gy);
      m.worldX = p.x;
      m.worldY = p.y;
      m.view.setHullRotation(pose.rotation);
    }
  }

  /** Barrels coming forward again, and what badly hurt parts give off. */
  tick(dt: number, fx: Fx) {
    for (const [ownerId, hull] of this.byOwner) {
      if (!hull.container.visible) continue;
      const wreck = isDerelict(ownerId);
      for (const m of hull.modules) {
        m.view.tick(dt);
        if (!m.finished) {
          // Welding.
          if (Math.random() < dt * 5) {
            const x = m.worldX + (Math.random() - 0.5) * 24;
            const y = m.worldY + (Math.random() - 0.5) * 24;
            fx.emit({ x, y, life: 0.12, size: 9, endSize: 4, color: VAGUE.mint, alpha: 0.8 });
            fx.sparks(x, y, 2, VAGUE.mint, 70);
          }
          continue;
        }
        const hp = m.hp / m.maxHp;
        if (hp >= WRECKED_BELOW) continue;
        if (Math.random() < dt * (wreck ? 0.6 : 3)) fx.smoke(m.worldX, m.worldY, 1, 11, 14);
        if (Math.random() < dt * (wreck ? 0.2 : 1.6)) fx.sparks(m.worldX, m.worldY, 3, VAGUE.amber, 90);
        if (!wreck) fx.light(m.worldX, m.worldY, 15, INK.danger, 0.22 + 0.14 * Math.sin(performance.now() / 130 + m.gx * 2 + m.gy));
      }
    }
  }
}
