import { MODULE_KIND_META } from "@openspace/shared";
import type { RunSummary } from "./hud/hudState.svelte.js";

const BEST_SHIP_KEY = "openspace.bestShip";
/** What a new ship is worth: the engine it starts with. No record until a
 *  pilot has built past that. */
const STARTER_WORTH = MODULE_KIND_META.engine?.cost ?? 0;

/** Where the best is kept between visits. */
export interface ScoreStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Keeps score of one life for the death screen: how long it lasted, the
 *  ships it destroyed, and the most its own ship was ever worth, next to
 *  this browser's best. Without `storage` the best lasts for the visit. */
export function createRun(storage: ScoreStorage | null, now: number) {
  let startedAt = now;
  let peak = 0;
  let best = 0;
  try {
    best = Number(storage?.getItem(BEST_SHIP_KEY)) || 0;
  } catch {
    // Storage blocked: the best only lasts for this visit.
  }
  return {
    kills: 0,
    start(at: number) {
      startedAt = at;
      peak = 0;
      this.kills = 0;
    },
    track(value: number) {
      if (value > peak) peak = value;
    },
    end(at: number): RunSummary {
      const beaten = peak > best;
      if (beaten) {
        best = peak;
        try {
          storage?.setItem(BEST_SHIP_KEY, String(best));
        } catch {
          // Ignore, as above.
        }
      }
      return { seconds: Math.round((at - startedAt) / 1000), kills: this.kills, peak, best, record: beaten && peak > STARTER_WORTH };
    },
  };
}
