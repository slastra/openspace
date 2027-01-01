import type { EffectManager } from "./effects/manager.js";
import type { Asteroid } from "./entities/asteroids.js";
import type { Hulls, Module } from "./entities/modules.js";
import type { LocalPlayer, RemotePlayer } from "./entities/players.js";
import type { Rocks } from "./entities/rocks.js";
import type { Unit } from "./entities/units.js";
import type { Wreckage } from "./entities/wreckages.js";
import type { InputState } from "./input.js";
import type { NetClient } from "./net/client.js";
import type { Minimap } from "./render/minimap.js";
import type { Renderer } from "./render/renderer.js";

/** Everything the client has in the arena, and what it is drawn and heard
 *  with. The parts of the game (building, jumps, events, ...) share it. */
export interface World {
  readonly renderer: Renderer;
  readonly input: InputState;
  readonly net: NetClient;
  readonly effects: EffectManager;
  readonly minimap: Minimap;
  /** The player's own ship, once it is there. */
  readonly local: LocalPlayer | null;
  readonly remotes: ReadonlyMap<string, RemotePlayer>;
  readonly units: ReadonlyMap<string, Unit>;
  readonly rocks: Rocks;
  /** Chunks of the derelict. */
  readonly asteroids: ReadonlyMap<string, Asteroid>;
  readonly modules: ReadonlyMap<string, Module>;
  /** The same modules, grouped into ships. */
  readonly hulls: Hulls;
  readonly wreckages: ReadonlyMap<string, Wreckage>;
}
