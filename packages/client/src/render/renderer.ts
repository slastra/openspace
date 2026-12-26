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
  /** Engine trails, under every unit and entity. */
  trails: Container;
  /** Every unit, in its own render group: Pixi rebuilds a group's draw
   *  instructions whenever anything in it is added, removed, or redrawn, and
   *  the effects, trails, and minimap redraw every frame. Kept apart, the
   *  swarm only re-batches when a unit spawns or dies. */
  units: Container;
  /** Container for player ships and other entities, drawn over units. */
  entities: Container;
  /** What is drawn over whole ships though it belongs to one part: gun
   *  barrels, and over those the bars and pips. */
  barrels: RenderLayer;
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
  const marks = new RenderLayer();
  marks.zIndex = 13;
  entities.addChild(barrels, marks);
  world.addChild(trails, units, entities);
  const fx = new Fx(world);

  app.stage.addChild(background);
  app.stage.addChild(world);
  const starfield = buildStarfield(background);
  const vignette = buildVignette(app.stage);

  const camera = createCamera(app, world, (x, y, w, h) => {
    starfield.update(x, y, w, h);
    vignette.resize(w, h);
  });
  camera.apply();

  return { app, world, background, trails, units, entities, barrels, marks, fx, vignette, camera };
}
