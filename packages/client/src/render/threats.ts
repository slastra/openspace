import { type Application, Container, Graphics } from "pixi.js";
import { AOI_RADIUS_U, isDerelict } from "@openspace/shared";
import type { RemotePlayer } from "../entities/players.js";
import type { Camera } from "./camera.js";
import { lighten, parseHexColor } from "./colors.js";
import { VAGUE } from "./palette.js";

/** The arrows sit on a circle this share of the screen's short side across,
 *  clear of the HUD panels in the corners. */
const RING = 0.36;
/** A ship this far (px) past the screen's edge or more gets an arrow. */
const EDGE = 10;

/**
 * Arrows around your ship toward every other ship that is near but off
 * screen, in that ship's color. They grow and brighten as it comes closer,
 * and stay faint for a pirate that is at peace with you. Allies have a
 * pointer of their own (hud/AllyPointers.svelte).
 */
export class Threats {
  private readonly container = new Container({ label: "threats" });
  private readonly arrows: Graphics[] = [];

  constructor(private readonly app: Application) {
    app.stage.addChild(this.container);
  }

  render(remotes: Iterable<RemotePlayer>, camera: Camera, show: boolean) {
    const { width: w, height: h } = this.app.screen;
    let used = 0;
    if (show) {
      for (const r of remotes) {
        if (r.hp <= 0 || r.ally || isDerelict(r.id)) continue;
        const dx = (r.renderedX - camera.x) * camera.zoom;
        const dy = (r.renderedY - camera.y) * camera.zoom;
        if (Math.abs(dx) < w / 2 + EDGE && Math.abs(dy) < h / 2 + EDGE) continue;
        const arrow = (this.arrows[used] ??= this.addArrow());
        used++;
        const angle = Math.atan2(dy, dx);
        const ring = Math.min(w, h) * RING;
        const near = 1 - Math.min(1, Math.hypot(dx, dy) / camera.zoom / AOI_RADIUS_U);
        arrow.visible = true;
        arrow.position.set(w / 2 + Math.cos(angle) * ring, h / 2 + Math.sin(angle) * ring);
        arrow.rotation = angle;
        arrow.scale.set(0.8 + near * 0.7);
        arrow.alpha = (0.45 + near * 0.55) * (r.peaceful ? 0.4 : 1);
        arrow.tint = lighten(parseHexColor(r.color), 0.2);
      }
    }
    for (let i = used; i < this.arrows.length; i++) this.arrows[i]!.visible = false;
  }

  /** White, so the tint is the ship's color. */
  private addArrow(): Graphics {
    const g = new Graphics()
      .poly([12, 0, -6, -9, -2, 0, -6, 9])
      .fill({ color: 0xffffff })
      .stroke({ color: VAGUE.bg, width: 1.5, alignment: 0 });
    this.container.addChild(g);
    return g;
  }
}
