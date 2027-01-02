import { Container, Graphics } from "pixi.js";
import { MODULE_CELL, ROCK_CELL, ROCK_FULL, RockGrid, WORLD_HEIGHT, WORLD_WIDTH, oreLevel } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import { WHOLE } from "./destroy.js";
import { createHullLight, drawSilhouette } from "./module-art.js";
import { createModuleView } from "./modules.js";
import { VAGUE } from "./palette.js";
import { mulberry32 } from "./random.js";
import type { Renderer } from "./renderer.js";
import { type RockView, createRockView } from "./rocks.js";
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

/** Rocks go by on either side: how far apart along the way, how far off it
 *  the nearest may reach, and how long one takes to come out of the dark. */
const ROCK_EVERY = 700;
const ROCK_CLEAR = 200;
const ROCK_FADE = 0.6;
/** How far behind the ship a rock is done with. */
const ROCK_BEHIND = 2600;

/** The ship's heading at a time, which is all that decides its way. */
const headingAt = (time: number) => -0.12 + 0.16 * Math.sin(time * 0.23);

/** A rock for show, `blocks` across from its middle, with ore on its face. */
function makeRock(x: number, y: number, blocks: number, rng: () => number): RockGrid {
  const size = Math.ceil(blocks * 1.35) * 2 + 3;
  const mid = size >> 1;
  const grid = new RockGrid("show", Math.round(x / ROCK_CELL) - mid, Math.round(y / ROCK_CELL) - mid, size, size);
  const turn = [rng() * Math.PI * 2, rng() * Math.PI * 2];
  for (let i = 0; i < grid.fill.length; i++) {
    const dx = (i % size) - mid;
    const dy = Math.floor(i / size) - mid;
    const a = Math.atan2(dy, dx);
    const reach = blocks * (1 + 0.2 * Math.sin(a * 2 + turn[0]!) + 0.13 * Math.sin(a * 3 + turn[1]!));
    grid.fill[i] = Math.round(ROCK_FULL * Math.min(1, Math.max(0, 0.5 + (reach - Math.hypot(dx, dy)) / 1.5)));
  }
  // Veins where the rock meets open space, a few blocks to each.
  const solid = (i: number) => (grid.fill[i] ?? 0) > ROCK_FULL / 2;
  const face = [...grid.fill.keys()].filter((i) => solid(i) && [i - 1, i + 1, i - size, i + size, i - size - 1, i - size + 1, i + size - 1, i + size + 1].some((j) => !solid(j)));
  for (let vein = 0; vein < 1 + blocks / 2 && face.length > 0; vein++) {
    const start = face[Math.floor(rng() * face.length)]!;
    const grade = rng() < 0.25 ? 3 : rng() < 0.5 ? 2 : 1;
    // Mostly gold, and now and then one of the other four.
    const kind = rng() < 0.45 ? 1 + Math.floor(rng() * 4) : 0;
    for (const i of face) {
      if (Math.abs((i % size) - (start % size)) + Math.abs(Math.floor(i / size) - Math.floor(start / size)) > 2) continue;
      grid.ore[i] = oreLevel(grade, 1);
      grid.kind[i] = kind;
    }
  }
  return grid;
}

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

  // Rocks are set down ahead, out of sight, beside where the ship will pass.
  const rng = mulberry32(20261231);
  const rocks: { view: RockView; x: number; age: number }[] = [];
  /** How far along its way the next rock goes, and on which side. */
  let nextRock = 380;
  let side = rng() < 0.5 ? 1 : -1;
  let traveled = 0;
  let settled = false;
  const placeRocks = (sight: number) => {
    while (nextRock < traveled + sight) {
      // Where the ship will be by then, and which way it will be heading.
      let px = x;
      let py = y;
      let t = time;
      for (let left = nextRock - traveled; left > 0; left -= 20, t += 20 / SPEED) {
        px += Math.cos(headingAt(t)) * 20;
        py += Math.sin(headingAt(t)) * 20;
      }
      const blocks = 2.2 + rng() * 3.4;
      const off = side * (ROCK_CLEAR + blocks * ROCK_CELL * 1.35 + rng() * 130);
      const a = headingAt(t) + Math.PI / 2;
      const grid = makeRock(px + Math.cos(a) * off, py + Math.sin(a) * off, blocks, rng);
      const view = createRockView(grid);
      // Already there at the start; later ones are made beyond the screen.
      const age = settled ? 0 : ROCK_FADE;
      view.setAlpha(age / ROCK_FADE);
      renderer.entities.addChild(view.container);
      rocks.push({ view, x: px, age });
      nextRock += ROCK_EVERY * (0.55 + 0.9 * rng());
      side = rng() < 0.7 ? -side : side;
    }
  };
  return {
    tick(dt) {
      time += dt;
      heading = headingAt(time);
      x += Math.cos(heading) * SPEED * dt;
      y += Math.sin(heading) * SPEED * dt;
      traveled += SPEED * dt;
      if (x > WORLD_WIDTH * 0.9) {
        // Back to where it began, and the rocks with it.
        x = WORLD_WIDTH * 0.1;
        for (const rock of rocks.splice(0)) rock.view.destroy();
        nextRock = traveled + 300;
      }
      placeRocks(app.screen.width / camera.zoom + 500);
      settled = true;
      for (let i = rocks.length - 1; i >= 0; i--) {
        const rock = rocks[i]!;
        rock.view.tick(dt);
        if (rock.age < ROCK_FADE) {
          rock.age += dt;
          rock.view.setAlpha(Math.min(1, rock.age / ROCK_FADE));
        }
        if (rock.x > x - ROCK_BEHIND) continue;
        rock.view.destroy();
        rocks.splice(i, 1);
      }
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
      for (const rock of rocks) rock.view.destroy();
    },
  };
}
