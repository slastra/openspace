import type { RemotePlayer } from "../entities/players.js";
import { lighten, parseHexColor } from "./colors.js";
import type { Fx } from "./fx.js";

/** Light runs from the Warden to whom it shields this fast, this far apart. */
const FLOW_SPEED = 320;
const FLOW_GAP = 70;

/** A line from each Warden to every pirate it shields, and a glow over those,
 *  so it is plain to see who has to go first. */
export function renderWards(remotes: ReadonlyMap<string, RemotePlayer>, reachOf: (id: string) => number, time: number, fx: Fx) {
  for (const ship of remotes.values()) {
    const warden = ship.ward ? remotes.get(ship.ward) : undefined;
    if (!warden || warden.hp <= 0 || ship.hp <= 0) continue;
    const color = lighten(parseHexColor(ship.color), 0.3);
    const dx = ship.renderedX - warden.renderedX;
    const dy = ship.renderedY - warden.renderedY;
    const d = Math.hypot(dx, dy) || 1;
    const pulse = 0.8 + 0.2 * Math.sin(time * 5);
    fx.streak(warden.renderedX + dx / 2, warden.renderedY + dy / 2, Math.atan2(dy, dx), d * 1.04, 12, color, 0.35 * pulse);
    for (let at = (time * FLOW_SPEED) % FLOW_GAP; at < d; at += FLOW_GAP) {
      fx.light(warden.renderedX + (dx * at) / d, warden.renderedY + (dy * at) / d, 9, color, 0.8);
    }
    fx.light(ship.renderedX, ship.renderedY, reachOf(ship.id) * 2.6, color, 0.22 * pulse);
    fx.light(warden.renderedX, warden.renderedY, 60, color, 0.5 * pulse);
  }
}
