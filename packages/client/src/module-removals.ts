import { MODULE_RADIUS, inReach, isDerelict, liveCores, moduleLevel } from "@openspace/shared";
import { sfx } from "./audio.js";
import { createBulletPop } from "./effects/bullet-pop.js";
import { createExplosion } from "./effects/explosion.js";
import { createDelayedBlast, createDriftingModule } from "./effects/hull-breakup.js";
import type { EffectManager } from "./effects/manager.js";
import type { Hulls, Module } from "./entities/modules.js";
import type { LocalPlayer, RemotePlayer } from "./entities/players.js";
import { hud } from "./hud/hudState.svelte.js";
import type { NetClient } from "./net/client.js";
import type { Renderer } from "./render/renderer.js";

/** How long a recycled module may take to come off before it is treated as
 *  refused. Well past a slow round trip. */
const RECYCLE_WAIT_MS = 2000;
const MODULE_BLAST_RADIUS = MODULE_RADIUS * 1.75;

export interface ModuleRemovalsDeps {
  net: NetClient;
  renderer: Renderer;
  effects: EffectManager;
  hulls: Hulls;
  /** The ship of this id while it is in view, the player's own included. */
  shipOf(id: string): LocalPlayer | RemotePlayer | null | undefined;
}

/**
 * How a module leaves its ship: recycled without a bang, blown off, set
 * adrift with the piece that held it, or going up with the whole ship.
 */
export function createModuleRemovals({ net, renderer, effects, hulls, shipOf }: ModuleRemovalsDeps) {
  const { fx } = renderer;
  /** Modules removed since the last frame. How each one goes depends on what
   *  is left of its ship, known once the whole patch is in. */
  const removed: Module[] = [];
  /** Modules this player asked to recycle, which come off without a bang, and
   *  when to give up on each: the server may refuse one it knows more about. */
  const recycled = new Map<string, number>();

  return {
    /** The server took this module away. */
    removed: (m: Module) => void removed.push(m),
    /** The player asked for this one to be recycled. */
    recycle: (id: string, now: number) => void recycled.set(id, now + RECYCLE_WAIT_MS),
    isRecycled: (id: string) => recycled.has(id),
    /** Give up on the recycling the server never answered. */
    forget(now: number) {
      for (const [id, giveUpAt] of recycled) if (now > giveUpAt) recycled.delete(id);
    },
    /** Once a frame, with the whole patch in. */
    show() {
      if (removed.length === 0) return;
      const byShip = new Map<string, Module[]>();
      for (const m of removed) {
        const list = byShip.get(m.ownerId);
        if (list) list.push(m);
        else byShip.set(m.ownerId, [m]);
      }
      removed.length = 0;
      for (const [shipId, gone] of byShip) {
        const ship = shipOf(shipId);
        if (!ship) continue; // the whole ship left view, or its pilot left
        const { rotation, x: sx, y: sy } = ship.pose;
        const attached = new Set(["0,0", ...hulls.of(shipId).map((m) => `${m.gx},${m.gy}`)]);
        const cores = liveCores(hulls.of(shipId));
        const lostSubCore =
          shipId === net.sessionId && ship.hp > 0 && gone.some((m) => m.kind === "subcore" && !recycled.has(m.id));
        if (lostSubCore) {
          const others = gone.length - 1;
          hud.pushFeedEntry({
            kind: "notice",
            text: others > 0 ? `Sub core lost, and ${others} ${others === 1 ? "module" : "modules"} with it.` : "Sub core lost.",
          });
          sfx.play("partLost");
        }
        let adrift = 0;
        for (const m of gone) {
          const at = { x: m.worldX, y: m.worldY, rotation };
          const boom = () => sfx.play("explode", { x: at.x, y: at.y, volume: 1.5 });
          const swapped = m.kind === "hull" && hulls.of(shipId).some((o) => o.gx === m.gx && o.gy === m.gy);
          if (recycled.delete(m.id) || swapped) {
            if (!swapped && shipId === net.sessionId) sfx.play("recycle", at);
            effects.add(createBulletPop(at.x, at.y, "#e6ba62"));
          } else if (ship.hp <= 0) {
            // The blast travels outward from the core.
            const delay = Math.hypot(m.gx, m.gy) * 0.11 + Math.random() * 0.08;
            effects.add(createDelayedBlast(fx, at, m.kind, m.color, moduleLevel(m), m.facing, delay, MODULE_BLAST_RADIUS, boom));
          } else if (
            // Shot off: it was touching the hull that remains. Anything else
            // came away because the piece holding it did, or the sub core.
            (m.kind === "subcore" || isDerelict(shipId) || inReach(cores, m.gx, m.gy)) &&
            [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => attached.has(`${m.gx + dx!},${m.gy + dy!}`))
          ) {
            effects.add(createExplosion(fx, at.x, at.y, MODULE_BLAST_RADIUS, m.color));
            boom();
          } else {
            effects.add(createDriftingModule(fx, at, m.kind, m.color, moduleLevel(m), m.facing, { x: sx, y: sy }));
            adrift++;
          }
        }
        if (adrift > 0 && shipId === net.sessionId) {
          if (!lostSubCore) {
            hud.pushFeedEntry({
              kind: "notice",
              text: adrift === 1 ? "A module broke away." : `${adrift} modules broke away.`,
            });
            sfx.play("partLost");
          }
          renderer.camera.shake(8);
        }
      }
    },
  };
}

export type ModuleRemovals = ReturnType<typeof createModuleRemovals>;
