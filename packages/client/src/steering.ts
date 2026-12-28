import type { LocalPlayer } from "./entities/players.js";
import { isTouch } from "./hud/device.js";
import type { InputState } from "./input.js";
import type { Renderer } from "./render/renderer.js";

/** The cursor in the arena: the ship itself while there is none. */
export function cursorAt(
  local: LocalPlayer,
  input: InputState,
  renderer: Renderer,
): { x: number; y: number } {
  if (!input.active) return local.prediction.position;
  return renderer.camera.screenToWorld(input.screenX, input.screenY);
}

/** The cursor in the world, or for a thumb on the Jump button with no finger
 *  steering, a point off the bow. */
export function steerTarget(local: LocalPlayer, input: InputState, renderer: Renderer): { x: number; y: number } {
  if (isTouch && !input.active && local.prediction.jumping) {
    const { x, y, rotation } = local.pose;
    return { x: x + Math.cos(rotation) * 400, y: y + Math.sin(rotation) * 400 };
  }
  return cursorAt(local, input, renderer);
}
