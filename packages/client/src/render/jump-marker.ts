import { Graphics } from "pixi.js";
import { type HullCell, type HullPose, MODULE_CELL, cellToWorld, hullRadius } from "@openspace/shared";
import type { JumpPreview } from "../prediction.js";
import { INK, VAGUE } from "./palette.js";

const HALF = MODULE_CELL / 2 - 1;
/** How far off the hull the arrowhead of a blind jump sits: near enough to stay
 *  on a phone screen and clear of the HUD. */
const ARROW_GAP = 110;
/** Gap between the dashes of the line out to the landing spot. */
const DASH = 14;

/** A jump longer than this goes in blind, however far the view is zoomed out:
 *  its pilot sees which way, but not where it comes down. */
export const JUMP_SIGHT = 900;

/**
 * Where your ship would land if you let go now: the outline of your hull at
 * the spot, and a dashed line out to it. Red while the jump is cooling down
 * or nothing along the way has room, amber when it would come down inside
 * another ship and crash into it. A blind jump gets only the line, fading
 * out, with an arrowhead.
 */
export function createJumpMarker(): {
  graphic: Graphics;
  hide(): void;
  /** `heading` is the way it is aimed (radians), `blind` whether that is all
   *  the pilot gets to see. */
  show(pose: HullPose, hull: readonly HullCell[], preview: JumpPreview, heading: number, blind: boolean, crash?: boolean): void;
} {
  const g = new Graphics({ zIndex: 9 });
  return {
    graphic: g,
    hide() {
      g.visible = false;
    },
    show(pose, hull, preview, heading, blind, crash = false) {
      g.visible = true;
      g.clear();
      const color = !(preview.ready && preview.landing) ? INK.danger : crash ? INK.warn : VAGUE.fg;
      if (!preview.landing) {
        g.circle(pose.x, pose.y, MODULE_CELL).stroke({ color, width: 2, alpha: 0.7 });
        return;
      }
      if (blind) {
        const c = Math.cos(heading);
        const n = Math.sin(heading);
        for (let d = MODULE_CELL; d < JUMP_SIGHT; d += DASH * 2) {
          g.moveTo(pose.x + c * d, pose.y + n * d).lineTo(pose.x + c * (d + DASH), pose.y + n * (d + DASH));
          g.stroke({ color, width: 1.5, alpha: 0.55 * (1 - (d / JUMP_SIGHT) ** 2) + 0.06 });
        }
        const out = hullRadius(hull) + ARROW_GAP;
        const tip = { x: pose.x + c * out, y: pose.y + n * out };
        for (const side of [2.5, -2.5]) {
          g.moveTo(tip.x + Math.cos(heading + side) * 22, tip.y + Math.sin(heading + side) * 22).lineTo(tip.x, tip.y);
        }
        g.stroke({ color, width: 2.5, alpha: 0.8 });
        return;
      }
      const dx = preview.landing.x - pose.x;
      const dy = preview.landing.y - pose.y;
      const length = Math.hypot(dx, dy);
      for (let d = MODULE_CELL; d < length - MODULE_CELL; d += DASH * 2) {
        const end = Math.min(d + DASH, length - MODULE_CELL);
        g.moveTo(pose.x + (dx / length) * d, pose.y + (dy / length) * d);
        g.lineTo(pose.x + (dx / length) * end, pose.y + (dy / length) * end);
      }
      g.stroke({ color, width: 1.5, alpha: 0.35 });

      const at = { ...preview.landing, rotation: pose.rotation };
      const cos = Math.cos(at.rotation) * HALF;
      const sin = Math.sin(at.rotation) * HALF;
      for (const cell of [{ gx: 0, gy: 0 }, ...hull]) {
        const c = cellToWorld(at, cell.gx, cell.gy);
        g.poly([
          c.x - cos + sin, c.y - sin - cos,
          c.x + cos + sin, c.y + sin - cos,
          c.x + cos - sin, c.y + sin + cos,
          c.x - cos - sin, c.y - sin + cos,
        ]);
      }
      g.fill({ color, alpha: (crash ? 0.2 : 0.05) + 0.12 * preview.charge }).stroke({ color, width: crash ? 2 : 1.5, alpha: crash ? 0.95 : 0.75 });
    },
  };
}
