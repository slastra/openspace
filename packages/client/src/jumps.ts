import {
  type HullCell,
  JUMP_CRASH_WIDTH,
  LIMP_WEIGHT,
  MODULE_RADIUS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  cellToWorld,
  hullDragFactor,
  hullRadius,
  hullWeight,
  jumpCooldownTicks,
} from "@openspace/shared";
import { sfx } from "./audio.js";
import { createJumpEffect } from "./effects/jump.js";
import type { LocalPlayer } from "./entities/players.js";
import { hud } from "./hud/hudState.svelte.js";
import { JUMP_SIGHT, createJumpMarker } from "./render/jump-marker.js";
import type { World } from "./world.js";

/** Jumps as the player sees them: the charge, where it would land, the
 *  cooldown, and everybody's flash. */
export function createJumps(w: World, inTruce: (id: string) => boolean, serverTime: () => number) {
  const { renderer, effects, hulls, minimap, remotes } = w;
  const { fx } = renderer;
  const jumpMarker = createJumpMarker();
  renderer.entities.addChild(jumpMarker.graphic);
  let jumpWasCooling = false;

  const showJump = (
    from: { x: number; y: number },
    to: { x: number; y: number },
    hull: readonly HullCell[],
    color: string,
  ) => {
    effects.add(createJumpEffect(fx, from, to, hullRadius(hull), color));
    minimap.jumped(from, to, color);
    sfx.play("jump", { x: to.x, y: to.y });
  };

  /** Whether your hull, landing at `spot`, would come down inside a ship it
   *  can crash into (the server's `jumpCrash`). */
  const landsInShip = (ship: LocalPlayer, hull: readonly HullCell[], spot: { x: number; y: number }): boolean => {
    if (ship.invulnerableUntil > serverTime()) return false;
    const at = { ...spot, rotation: ship.pose.rotation };
    const own = [{ gx: 0, gy: 0 }, ...hull].map((c) => cellToWorld(at, c.gx, c.gy));
    const reach = hullRadius(hull);
    const touch = 2 * MODULE_RADIUS * JUMP_CRASH_WIDTH;
    for (const r of remotes.values()) {
      if (r.hp <= 0 || r.ally || r.invulnerableUntil > serverTime() || inTruce(r.id)) continue;
      const theirs = hulls.of(r.id);
      if (Math.hypot(r.pose.x - spot.x, r.pose.y - spot.y) >= reach + hullRadius(theirs)) continue;
      for (const cell of [{ gx: 0, gy: 0 }, ...theirs]) {
        const p = cellToWorld(r.pose, cell.gx, cell.gy);
        if (own.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < touch)) return true;
      }
    }
    return false;
  };

  /** Your own jump's charge, landing marker and cooldown. */
  const showCharge = (ship: LocalPlayer, target: { x: number; y: number }) => {
    const { prediction } = ship;
    const hull = hulls.of(ship.id);
    const weight = hullWeight(hull);
    const limping = weight >= LIMP_WEIGHT;
    if (limping) prediction.cancelJump();
    const percent = Math.round(hullDragFactor(weight) * 100);
    if (percent !== hud.speed.percent || limping !== hud.speed.limping) hud.speed = { percent, limping };
    if (prediction.jumping) {
      const preview = prediction.jumpPreview(target);
      const heading = Math.atan2(target.y - ship.pose.y, target.x - ship.pose.x);
      // The view stays on the ship, so a landing off the screen is out of sight
      // too: from there on the marker only shows the way, and the map the spot
      // it is aimed at.
      const spot = preview.landing;
      const blind = preview.range > JUMP_SIGHT || (spot !== null && !renderer.camera.sees(spot.x, spot.y));
      jumpMarker.show(ship.pose, hull, preview, heading, blind, !blind && spot !== null && landsInShip(ship, hull, spot));
      const landing = blind
        ? {
            x: Math.min(WORLD_WIDTH, Math.max(0, ship.pose.x + Math.cos(heading) * preview.range)),
            y: Math.min(WORLD_HEIGHT, Math.max(0, ship.pose.y + Math.sin(heading) * preview.range)),
          }
        : spot;
      minimap.jump = landing ? { ...landing, ready: preview.ready } : null;
      ship.ship.setCharge(preview.ready ? preview.charge : null);
      sfx.charge(preview.ready ? preview.charge : null);
    } else {
      jumpMarker.hide();
      minimap.jump = null;
      ship.ship.setCharge(null);
      sfx.charge(null);
    }
    const cooling = prediction.jumpCooldown > 0;
    if (jumpWasCooling && !cooling) sfx.play("jumpReady");
    jumpWasCooling = cooling;
    hud.jumpCooldown = Math.min(1, prediction.jumpCooldown / jumpCooldownTicks(weight));
  };

  return {
    show: showJump,
    charge: showCharge,
    /** The ship is gone, and its charge with it. */
    reset() {
      jumpMarker.hide();
      minimap.jump = null;
      hud.jumpCooldown = 0;
      jumpWasCooling = false;
      sfx.charge(null);
    },
  };
}
