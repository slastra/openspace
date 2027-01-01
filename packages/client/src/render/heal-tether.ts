import type { LocalPlayer, RemotePlayer } from "../entities/players.js";
import type { Module } from "../entities/modules.js";
import type { Unit } from "../entities/units.js";
import { resolveRenderedPosition } from "../entities/lookup.js";
import { lighten } from "./colors.js";
import type { Fx } from "./fx.js";
import { INK, VAGUE } from "./palette.js";
import { WorkSpot } from "./work-spot.js";

/** Light runs along a tether this fast, in packets this far apart. */
const FLOW_SPEED = 150;
const FLOW_GAP = 34;
const FLOW = lighten(INK.heal, 0.4);

/**
 * Draws live heal-tethers from each repair unit to its current target.
 * Held by `game.ts` and called once per frame after entity rendering.
 *
 * Unlike the laser's single pulse it stays on, with light running from the
 * drone to whoever it is working on.
 *
 * Hidden when the source unit has no target or the target isn't on screen.
 */
export class HealTetherLayer {
  /** Where the repairs are this frame, for their sound. */
  readonly work = new WorkSpot();

  constructor(private readonly fx: Fx) {}

  /**
   * `time` in seconds drives the alpha pulse so all tethers shimmer in sync.
   * `localSessionId` lets us look up the local player by id.
   */
  render(
    units: Map<string, Unit>,
    modules: Map<string, Module>,
    local: LocalPlayer | null,
    remotes: Map<string, RemotePlayer>,
    localSessionId: string,
    time: number,
  ): void {
    const { fx, work } = this;
    work.clear();
    // Pulse 0.7..1.0 alpha — lively without being distracting.
    const pulse = 0.85 + 0.15 * Math.sin(time * 6);

    for (const u of units.values()) {
      const range = u.stats.repairRange;
      if (range <= 0 || u.docked) continue;
      const sx = u.view.container.x;
      const sy = u.view.container.y;
      // A twin beam has a second, thinner one.
      for (const [id, strength] of [[u.targetId, 1], [u.aidId, 0.7]] as const) {
        if (!id) continue;
        const tgt = resolveRenderedPosition(id, local, localSessionId, remotes, units, modules);
        if (!tgt) continue;
        const dx = tgt.x - sx;
        const dy = tgt.y - sy;
        const dist = Math.hypot(dx, dy);
        // Server only heals when in range; mirror that gate visually so a
        // tether doesn't render across the map while the drone is closing.
        if (dist > range) continue;
        // Fade alpha by distance like the laser beam — close-tether is bold,
        // edge-of-range tether is wispy.
        const distFade = Math.max(0.4, 1 - 0.55 * (dist / range));
        const alpha = pulse * distFade * strength;

        work.add(tgt.x, tgt.y);
        const angle = Math.atan2(dy, dx);
        fx.streak((sx + tgt.x) / 2, (sy + tgt.y) / 2, angle, dist * 1.08, 9 * strength, INK.heal, 0.6 * alpha);
        fx.streak((sx + tgt.x) / 2, (sy + tgt.y) / 2, angle, dist * 1.08, 3 * strength, VAGUE.fg, 0.5 * alpha);
        for (let d = (time * FLOW_SPEED) % FLOW_GAP; d < dist; d += FLOW_GAP) {
          fx.light(sx + (dx * d) / dist, sy + (dy * d) / dist, 5, FLOW, alpha);
        }
        fx.light(tgt.x, tgt.y, 20 * strength, INK.heal, 0.55 * alpha);
      }
    }
  }
}

