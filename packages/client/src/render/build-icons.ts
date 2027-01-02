import { Application, Container, Rectangle } from "pixi.js";
import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import { drawModuleIcon } from "./module-art.js";
import { createUnitBody } from "./units.js";
import { WHOLE } from "./destroy.js";

const ICON_PX = 48;
const ICON_PADDING = 0.85;
const ICON_TINT = "#cdcdcd";

/**
 * Snapshot every buildable kind into a static HTML canvas using the same
 * Pixi view builders as the in-game render — so the HUD icons match the
 * actual unit/module art exactly. Generated once at startup; the cards
 * just replace their placeholder SVG with the returned canvas.
 *
 * Units and modules are drawn bare, without bars. Each is scaled to fit `ICON_PX * ICON_PADDING`, then
 * extracted via `app.renderer.extract.canvas` (resolution 2 for crisp
 * rendering on high-DPR displays). Color is a neutral light-slate so
 * cards read as kind-identifiers, not team-specific.
 */
export function generateBuildIcons(app: Application): Map<string, HTMLCanvasElement> {
  const icons = new Map<string, HTMLCanvasElement>();
  for (const kind of Object.keys(UNIT_KIND_META)) {
    icons.set(kind, snapshot(app, createUnitBody(kind, ICON_TINT)));
  }
  for (const kind of Object.keys(MODULE_KIND_META)) {
    icons.set(kind, snapshot(app, drawModuleIcon(kind, parseHexColor(ICON_TINT))));
  }
  return icons;
}

function snapshot(app: Application, body: Container): HTMLCanvasElement {
  // Auto-fit: scale so the larger bound dimension sits within the padded
  // icon area. Big shapes (modules ~32px) and small shapes (units ~18px)
  // both end up filling the icon nicely.
  const bounds = body.getLocalBounds();
  const max = Math.max(bounds.width, bounds.height);
  if (max > 0) body.scale.set((ICON_PX * ICON_PADDING) / max);

  // Center what was drawn, not its origin: a saw's blade or a gun's barrel
  // reaches well out to one side, and would be cut off.
  const wrap = new Container();
  body.x = ICON_PX / 2 - (bounds.x + bounds.width / 2) * body.scale.x;
  body.y = ICON_PX / 2 - (bounds.y + bounds.height / 2) * body.scale.y;
  wrap.addChild(body);

  const canvas = app.renderer.extract.canvas({
    target: wrap,
    frame: new Rectangle(0, 0, ICON_PX, ICON_PX),
    resolution: 2,
    clearColor: "rgba(0,0,0,0)",
  });

  wrap.destroy(WHOLE);
  return canvas as HTMLCanvasElement;
}
