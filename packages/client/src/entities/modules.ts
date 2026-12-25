import { MODULE_KIND_META, moduleBuildProgress } from "@openspace/shared";
import { Renderer } from "../render/renderer.js";
import { ModuleView, createModuleView } from "../render/modules.js";
import { ModuleSnapshot } from "../net/client.js";

/**
 * Client-side mirror of a server Module. Static, no interpolation —
 * modules don't move once placed. Slotted into the entity layer beneath
 * units so ships/drones draw on top.
 */
export class Module {
  readonly id: string;
  readonly ownerId: string;
  readonly view: ModuleView;
  readonly kind: string;
  readonly color: string;
  hp: number;
  maxHp: number;
  targetId: string;
  /** Last fireCount seen from server. An increase is a fire event. */
  lastFireCount: number;
  /** Server time construction finishes; 0 once complete. */
  completesAt: number;

  constructor(snap: ModuleSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.ownerId = snap.ownerId;
    this.kind = snap.kind;
    this.color = snap.color;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.targetId = snap.targetId;
    this.lastFireCount = snap.fireCount;
    this.completesAt = snap.completesAt;
    this.view = createModuleView(snap.kind, snap.color);
    this.view.container.x = snap.x;
    this.view.container.y = snap.y;
    this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.view.setRotation(snap.rotation);
    // addChildAt 0 puts modules at the back of the entities layer so
    // units and ships render on top.
    renderer.entities.addChildAt(this.view.container, 0);
  }

  /** True once the server has marked construction complete. */
  get finished(): boolean {
    return this.completesAt <= 0;
  }

  /** Per-frame while unfinished: advance the construction bar from the
   *  server clock, so it fills smoothly between snapshots. */
  tickConstruction(serverNow: number) {
    const meta = MODULE_KIND_META[this.kind];
    if (!meta) return;
    // Hold just short of done until the server confirms completion.
    const progress = this.finished ? 1 : Math.min(0.999, moduleBuildProgress(meta, this.completesAt, serverNow));
    this.view.setConstruction(progress);
  }

  applyServerUpdate(snap: ModuleSnapshot) {
    this.completesAt = snap.completesAt;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.targetId = snap.targetId;
    this.view.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 0);
    this.view.setRotation(snap.rotation);
  }

  destroy(renderer: Renderer) {
    renderer.entities.removeChild(this.view.container);
    this.view.container.destroy({ children: true });
  }
}
