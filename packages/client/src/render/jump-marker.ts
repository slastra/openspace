import { Graphics } from "pixi.js";
import { type HullCell, type HullPose, MODULE_CELL, cellToWorld } from "@openspace/shared";
import type { JumpPreview } from "../prediction.js";
import { INK, VAGUE } from "./palette.js";

const HALF = MODULE_CELL / 2 - 1;
/** Gap between the dashes of the line out to the landing spot. */
const DASH = 14;

/**
 * Where your ship would land if you let go now: the outline of your hull at
 * the spot, and a dashed line out to it. Red while the jump is cooling down
 * or nothing along the way has room.
 */
export function createJumpMarker(): {
  graphic: Graphics;
  hide(): void;
  show(pose: HullPose, hull: readonly HullCell[], preview: JumpPreview): void;
} {
  const g = new Graphics({ zIndex: 9 });
  return {
    graphic: g,
    hide() {
      g.visible = false;
    },
    show(pose, hull, preview) {
      g.visible = true;
      g.clear();
      const color = preview.ready && preview.landing ? VAGUE.fg : INK.danger;
      if (!preview.landing) {
        g.circle(pose.x, pose.y, MODULE_CELL).stroke({ color, width: 2, alpha: 0.7 });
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
      g.fill({ color, alpha: 0.05 + 0.12 * preview.charge }).stroke({ color, width: 1.5, alpha: 0.75 });
    },
  };
}
