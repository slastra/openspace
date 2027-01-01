import { AOI_RADIUS_U, firstCellHit } from "@openspace/shared";
import { sfx } from "./audio.js";
import { bubbleStop } from "./bubble-stop.js";
import { createBeam } from "./effects/beam.js";
import { createCrashEffect } from "./effects/crash.js";
import { resolveRenderedPosition } from "./entities/lookup.js";
import type { PlayerSnapshot } from "./net/client.js";
import { lighten, parseHexColor, shieldTint } from "./render/colors.js";
import { INK, VAGUE } from "./render/palette.js";
import type { World } from "./world.js";

/** How far off a blast still shakes the view. */
const RUMBLE_REACH = 900;
/** Closing speed of the hardest crash there is to show. */
const CRASH_HARDEST = 500;
/** Removals this close to the streaming range count as leaving view. It is
 *  more than anything moves between two patches, and well off screen. */
const VIEW_EDGE_MARGIN = 80;

/** Shots, hits, crashes and things falling apart: what they look and sound like. */
export function createImpacts(w: World) {
  const { renderer, effects, hulls, net, remotes, units, modules } = w;
  const { fx } = renderer;

  // Impact sparks + tick sound for anything taking damage, capped per
  // frame so a 200-drone brawl stays readable (and cheap).
  const MAX_SPARKS_PER_FRAME = 10;
  let sparksThisFrame = 0;
  const hitFeedback = (x: number, y: number, color: string) => {
    if (sparksThisFrame >= MAX_SPARKS_PER_FRAME) return;
    sparksThisFrame++;
    // The struck part lights up for an instant.
    const tint = parseHexColor(color);
    fx.emit({ x, y, life: 0.1, size: 19, endSize: 13, color: lighten(tint, 0.6), alpha: 0.75 });
    fx.sparks(x, y, 4, lighten(tint, 0.4), 170);
    sfx.play("hit", { x, y, volume: 0.5 });
  };
  /** Two ships hit each other. Both report it; one report is enough. */
  let lastCrash = "";
  const showCrash = (snap: PlayerSnapshot, own: boolean) => {
    const force = Math.min(1, snap.crashSpeed / CRASH_HARDEST);
    if (own) renderer.camera.shake(5 + 9 * force);
    const key = `${snap.crashX},${snap.crashY},${snap.serverTime}`;
    if (key === lastCrash) return;
    lastCrash = key;
    effects.add(createCrashEffect(fx, snap.crashX, snap.crashY, force));
    sfx.play("crash", { x: snap.crashX, y: snap.crashY, volume: 0.5 + 0.7 * force });
  };

  /** Draw an instant shot. It ends on the first cell of the target's ship in
   *  its way, which is also what the server damaged. */
  function fireBeam(
    from: { x: number; y: number },
    targetId: string,
    range: number,
    color: string,
    volume: number,
    power = 1,
  ): { x: number; y: number } | null {
    const { local } = w;
    const target = resolveRenderedPosition(targetId, local, net.sessionId, remotes, units, modules);
    if (!target) return null;
    const shipId = modules.get(targetId)?.ownerId ?? units.get(targetId)?.ownerId ?? targetId;
    const ship = shipId === net.sessionId ? local : remotes.get(shipId);
    let end = (ship && ship.hp > 0 && firstCellHit(ship.pose, hulls.of(shipId), from, target)) || target;
    // A bubble over the target stops it at the dome, where it shows.
    const stop = bubbleStop(domesOf(shipId), from, end);
    if (stop) {
      end = stop;
      const glare = shieldTint(parseHexColor(stop.color));
      fx.emit({ x: stop.x, y: stop.y, life: 0.22, size: 34, endSize: 14, color: glare, alpha: 0.75 });
      fx.sparks(stop.x, stop.y, 3, glare, 110, stop.out, 1.3);
    }
    // Long shots look wispy, but never so faint they can't be seen.
    const dist = Math.hypot(end.x - from.x, end.y - from.y);
    const intensity = range > 0 ? Math.max(0.3, 1 - 0.7 * (dist / range)) : 1;
    effects.add(createBeam(fx, from.x, from.y, end.x, end.y, color, intensity, power));
    sfx.play("laser", { x: from.x, y: from.y, volume });
    return end;
  }

  /** The bubbles `side` has up, where they are drawn. */
  function* domesOf(side: string) {
    for (const u of units.values()) {
      if (u.bubbleUp && u.ownerId === side) yield { x: u.view.container.x, y: u.view.container.y, reach: u.reach, color: u.color };
    }
  }

  /** Whether something removed at (x, y) just went out of view: the server
   *  stops streaming things this far away, and they shouldn't go bang. */
  function leftView(x: number, y: number): boolean {
    const { camera } = renderer;
    return Math.hypot(x - camera.x, y - camera.y) > AOI_RADIUS_U - VIEW_EDGE_MARGIN;
  }

  /** A blast felt from where the pilot is: less the farther off. */
  function rumble(x: number, y: number, strength: number) {
    const { local } = w;
    if (!local) return;
    const near = 1 - Math.hypot(x - local.pose.x, y - local.pose.y) / RUMBLE_REACH;
    if (near > 0) renderer.camera.shake(strength * near);
  }

  /** A rock mined out: what is left of it falls apart. */
  function rockCrumbles(x: number, y: number, radius: number) {
    fx.smoke(x, y, 7, Math.min(40, radius * 0.7), radius * 0.6);
    fx.sparks(x, y, 10, VAGUE.fg, 60 + radius * 2);
    // What is left of it goes to pieces.
    const pieces = Math.min(16, 6 + Math.round(radius / 6));
    fx.chips(x, y, pieces, INK.stone, 60 + radius * 1.6, 5.5);
    fx.chips(x, y, Math.round(pieces / 2), INK.stoneShaded, 40 + radius, 4.5);
    sfx.play("rockBreak", { x, y, volume: Math.min(1.3, 0.7 + radius / 160) });
  }

  /** Effects for things removed since the last frame. They wait for the camera:
   *  the patch that respawns the player far away also removes everything
   *  around the wreck, which would look like it all just died in view. */
  const removals: { x: number; y: number; show: () => void }[] = [];

  function onRemoved(x: number, y: number, show: () => void) {
    // No frames run in a hidden tab, so these would pile up.
    if (!document.hidden) removals.push({ x, y, show });
  }

  function showRemovals() {
    for (const r of removals) if (!leftView(r.x, r.y)) r.show();
    removals.length = 0;
  }

  return {
    hit: hitFeedback,
    crash: showCrash,
    beam: fireBeam,
    rumble,
    rockCrumbles,
    onRemoved,
    showRemovals,
    /** A new frame: sparks may fly again. */
    nextFrame() {
      sparksThisFrame = 0;
    },
  };
}

export type Impacts = ReturnType<typeof createImpacts>;
