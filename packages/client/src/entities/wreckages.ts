import { FINE_ORES, SALVAGE_LOCK_MS, clamp } from "@openspace/shared";
import type { Fx } from "../render/fx.js";
import type { Loot } from "../render/loot.js";
import { Renderer } from "../render/renderer.js";
import { WreckageView, createWreckageView } from "../render/wreckages.js";
import { WreckageSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

/**
 * Client-side mirror of a server Wreckage. Static (server doesn't move
 * them); just position once on add and update credits / pulse on tick.
 */
export class Wreckage {
  readonly id: string;
  readonly view: WreckageView;
  readonly ownerId: string;
  readonly expiresAt: number;
  credits: number;
  /** The fine ores in it, in `FINE_ORES` order. */
  ores: number[];
  /** What it last held, gold first: it is emptied a moment before it goes,
   *  and what flies to whoever took it is of this. */
  held: Loot;
  readonly core: boolean;
  readonly halfSize: number;
  /** Server time from which it can be picked up. */
  private readonly claimableAt: number;

  constructor(snap: WreckageSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.ownerId = snap.ownerId;
    this.expiresAt = snap.expiresAt;
    this.credits = snap.credits;
    this.ores = oresOf(snap);
    this.core = snap.core;
    this.halfSize = snap.halfSize;
    this.claimableAt = snap.claimableAt;
    this.view = createWreckageView(snap.color, snap.ownerName, snap.halfSize, snap.core);
    this.view.container.x = snap.x;
    this.view.container.y = snap.y;
    this.held = [this.credits, ...this.ores];
    this.view.setLoot(this.held);
    // A core shows over the debris it lies in.
    if (snap.core) this.view.container.zIndex = 3;
    renderer.entities.addChildAt(this.view.container, 0);
  }

  applyServerUpdate(snap: WreckageSnapshot) {
    const ores = oresOf(snap);
    if (this.credits === snap.credits && !ores.some((n, i) => n !== this.ores[i])) return;
    this.credits = snap.credits;
    this.ores = ores;
    const loot = [this.credits, ...ores];
    if (loot.some((n) => n > 0)) this.held = loot;
    this.view.setLoot(loot);
  }

  tick(dt: number, serverNow: number, fx: Fx) {
    this.view.tick(dt, clamp((this.claimableAt - serverNow) / SALVAGE_LOCK_MS, 0, 1), fx);
  }

  destroy(renderer: Renderer) {
    renderer.entities.removeChild(this.view.container);
    this.view.container.destroy(WHOLE);
  }
}

export function tickWreckages(wreckages: Map<string, Wreckage>, dt: number, serverNow: number, fx: Fx) {
  for (const w of wreckages.values()) w.tick(dt, serverNow, fx);
}

function oresOf(snap: WreckageSnapshot): number[] {
  return FINE_ORES.map((ore) => snap[ore]);
}
