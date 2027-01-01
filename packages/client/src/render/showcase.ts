import { Container, Graphics } from "pixi.js";
import { MODULE_CELL, WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import { WHOLE } from "./destroy.js";
import { createHullLight, drawSilhouette } from "./module-art.js";
import { createModuleView } from "./modules.js";
import { VAGUE } from "./palette.js";
import type { Renderer } from "./renderer.js";
import { createShipView } from "./ship.js";
import { createUnitSpriteView } from "./units.js";

const COLOR = `#${VAGUE.blue.toString(16)}`;
const SPEED = 170;

const PARTS: readonly [kind: string, gx: number, gy: number, level: number][] = [
  ["cannon", 2, 0, 2], ["armor", 3, 0, 3], ["hull", 1, 0, 1], ["turret", 1, -1, 3], ["turret", 1, 1, 3],
  ["armor", 2, -1, 1], ["armor", 2, 1, 1], ["hull", 0, -1, 1], ["hull", 0, 1, 1], ["shield", 0, -2, 2],
  ["medbay", 0, 2, 2], ["armor", 1, -2, 1], ["armor", 1, 2, 1], ["bay", -1, -1, 2], ["bay", -1, 1, 2],
  ["hull", -1, 0, 1], ["engine", -2, 0, 3], ["engine", -2, -1, 2], ["engine", -2, 1, 2],
];

/** Drones in formation: kind, and where they fly around the ship. */
const WING: readonly [kind: string, x: number, y: number][] = [
  ["rammer", 190, -40], ["rammer", 190, 40], ["gunner", 120, -140], ["gunner", 120, 140], ["laser", 20, -170],
  ["laser", 20, 170], ["repair", -110, -120], ["shielder", -110, 120],
];

/**
 * What a ship can become, cruising behind the join screen. It is only paint:
 * no server is involved yet.
 */
export function createShowcase(renderer: Renderer): { tick: (dt: number) => void; destroy: () => void } {
  const { fx, camera, app } = renderer;
  const tint = parseHexColor(COLOR);
  const hull = new Container({ zIndex: 5 });
  const outline = new Graphics();
  const parts = PARTS.map(([kind, gx, gy, level]) => {
    const view = createModuleView(kind, COLOR, { bars: false, level });
    view.container.position.set(gx * MODULE_CELL, gy * MODULE_CELL);
    return { kind, gx, gy, level, view };
  });
  const light = createHullLight();
  drawSilhouette(outline, [{ gx: 0, gy: 0 }, ...parts], tint);
  light.draw([{ gx: 0, gy: 0 }, ...parts]);
  hull.addChild(outline, ...parts.map((p) => p.view.container), light.container);
  const ship = createShipView(fx);
  ship.setColor(COLOR);
  const drones = WING.map(([kind, x, y], i) => ({ view: createUnitSpriteView(kind, COLOR), x, y, phase: i * 1.7 }));
  renderer.trails.addChild(ship.trail);
  renderer.entities.addChild(hull, ship.container);
  for (const d of drones) renderer.units.addChild(d.view.container);

  let time = 0;
  let x = WORLD_WIDTH * 0.45;
  let y = WORLD_HEIGHT * 0.5;
  let heading = 0;
  return {
    tick(dt) {
      time += dt;
      heading = -0.12 + 0.16 * Math.sin(time * 0.23);
      x += Math.cos(heading) * SPEED * dt;
      y += Math.sin(heading) * SPEED * dt;
      if (x > WORLD_WIDTH * 0.9) x = WORLD_WIDTH * 0.1;
      const cos = Math.cos(heading);
      const sin = Math.sin(heading);
      hull.position.set(x, y);
      hull.rotation = heading;
      light.turn(heading);
      ship.container.position.set(x, y);
      ship.setRotation(heading);
      ship.setHull(parts);
      ship.updateMotion(dt);
      for (const p of parts) {
        p.view.setHullRotation(heading);
        p.view.tick(dt);
        p.view.setRotation(heading + Math.sin(time * 0.5 + p.gy) * 0.5);
      }
      for (const d of drones) {
        const dx = d.x + Math.sin(time * 0.9 + d.phase) * 12;
        const dy = d.y + Math.cos(time * 1.2 + d.phase) * 9;
        const px = x + dx * cos - dy * sin;
        const py = y + dx * sin + dy * cos;
        d.view.container.position.set(px, py);
        d.view.setRotation(heading);
        fx.flame(px - cos * 7, py - sin * 7, heading + Math.PI, 26 + 3 * Math.sin(time * 31 + d.phase), 9, tint, 0.85);
      }
      // Above the form where the screen is tall, beside it where it is wide.
      const { width, height } = app.screen;
      const wide = width > 1150;
      camera.setTarget(x + (wide ? (width / 2 + 340) / 2 / camera.zoom : 0), y + (wide ? 0 : (height * 0.36) / camera.zoom));
      fx.update(dt);
    },
    destroy() {
      ship.trail.destroy();
      ship.container.destroy(WHOLE);
      hull.destroy(WHOLE);
      for (const d of drones) d.view.container.destroy(WHOLE);
    },
  };
}
