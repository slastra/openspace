import { Application, Container, RenderLayer } from "pixi.js";
import { BACKGROUND_COLOR } from "@openspace/shared";
import { Camera, createCamera } from "./camera.js";
import { setBakeRenderer } from "./bake.js";
import { Fx } from "./fx.js";
import { buildStarfield, buildVignette, type Vignette } from "./background.js";

export interface Renderer {
  app: Application;
  /** Container that holds everything rendered in world coordinates. */
  world: Container;
  /** Screen-space container behind the world for parallax backdrop layers. */
  background: Container;
  /** The world's layers, bottom to top. Drones fly over ships, with their
   *  flames right under them: a flame never shows without its drone. */
  layers: readonly Container[];
  /** Ships' engine trails, and what lies flat in space: under everything. */
  trails: Container;
  /** Every unit, in its own render group: Pixi rebuilds a group's draw
   *  instructions whenever anything in it is added, removed, or redrawn, and
   *  the effects, trails, and minimap redraw every frame. Kept apart, the
   *  swarm only re-batches when a unit spawns or dies. */
  units: Container;
  /** Shielders' bubbles: domes over the ships and drones they cover. */
  bubbles: Container;
  /** Container for player ships, rocks and wrecks, drawn under units. */
  entities: Container;
  /** Gun barrels: over whole ships, though each belongs to one part. */
  barrels: RenderLayer;
  /** Names, bars and pips, over ships and drones alike. */
  marks: RenderLayer;
  /** Glows, sparks and smoke, over the ships. */
  fx: Fx;
  /** Screen-space damage flash above the world, below the minimap. */
  vignette: Vignette;
  /** Camera owns position + screen↔world transforms. */
  camera: Camera;
}

export async function createRenderer(host: HTMLElement): Promise<Renderer> {
  const app = new Application();
  await app.init({
    background: BACKGROUND_COLOR,
    resizeTo: window,
    antialias: true,
    autoDensity: true,
    // Phones report DPR 3; rendering at 2 is visually identical at arm's
    // length and saves over half the fill work.
    resolution: Math.min(window.devicePixelRatio || 1, 2),
  });
  host.appendChild(app.canvas);
  setBakeRenderer(app.renderer);

  const background = new Container({ label: "background" });
  const world = new Container({ label: "world" });
  const trails = new Container({ label: "trails" });
  const units = new Container({ label: "units", isRenderGroup: true });
  // Sorted by zIndex so ships draw over modules regardless of spawn order.
  const entities = new Container({ label: "entities", sortableChildren: true });
  // Over every part of a ship, its core included.
  const barrels = new RenderLayer();
  barrels.zIndex = 12;
  entities.addChild(barrels);
  const marks = new RenderLayer();
  const fx = new Fx();
  // Apart from the units, so that a bubble's glow doesn't re-batch the swarm.
  const bubbles = new Container({ label: "bubbles", isRenderGroup: true });
  const layers = [trails, entities, fx.flames, units, bubbles, marks, ...fx.layers];
  world.addChild(...layers);

  app.stage.addChild(background);
  app.stage.addChild(world);
  const starfield = buildStarfield(background);
  const vignette = buildVignette(app.stage);

  const camera = createCamera(app, world, (x, y, w, h) => {
    starfield.update(x, y, w, h);
    vignette.resize(w, h);
  });
  camera.apply();

  return { app, world, background, layers, trails, units, bubbles, entities, barrels, marks, fx, vignette, camera };
}
