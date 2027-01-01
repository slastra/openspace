import { type HullCell, type HullPose, type RockGrid, rockGraze } from "@openspace/shared";
import type { Fx } from "./render/fx.js";
import { INK, VAGUE } from "./render/palette.js";

/** Units a second along a rock from which a hull throws sparks. */
const SLOWEST = 45;
/** The speed at which it throws the most. */
const FASTEST = 320;
/** How often a ship is looked at, in seconds. */
const EVERY = 0.045;

interface Track {
  x: number;
  y: number;
  /** Seconds until it is looked at again. */
  wait: number;
  seen: boolean;
  /** How hard it grinds as of the last look, 0 to 1, and where. */
  grind: number;
  gx: number;
  gy: number;
}

export interface Scraper {
  id: string;
  pose: HullPose;
  hull: readonly HullCell[];
}

/**
 * What a hull throws off as it slides along a rock: sparks trailing behind
 * the place they meet, and the stone it grinds away. Nothing is sent for
 * this: it is worked out from where ships are drawn, with the same outline
 * the collision uses.
 */
export function createScrapes(fx: Pick<Fx, "sparks" | "chips" | "smoke" | "light">) {
  const tracks = new Map<string, Track>();
  return {
    tick(dt: number, ships: Iterable<Scraper>, rocks: () => Iterable<RockGrid>) {
      if (dt <= 0) return;
      for (const t of tracks.values()) t.seen = false;
      for (const { id, pose, hull } of ships) {
        let t = tracks.get(id);
        if (!t) {
          t = { x: pose.x, y: pose.y, wait: Math.random() * EVERY, seen: true, grind: 0, gx: pose.x, gy: pose.y };
          tracks.set(id, t);
          continue;
        }
        t.seen = true;
        t.wait -= dt;
        if (t.wait > 0) continue;
        const since = EVERY - t.wait;
        t.wait = EVERY;
        t.grind = 0;
        const vx = (pose.x - t.x) / since;
        const vy = (pose.y - t.y) / since;
        t.x = pose.x;
        t.y = pose.y;
        const speed = Math.hypot(vx, vy);
        // Slower is resting against it, much faster is a jump.
        if (speed < SLOWEST || speed > 2000) continue;
        const at = rockGraze(pose, hull, rocks());
        if (!at) continue;
        // Only what runs along the rock grinds: flying off it doesn't.
        const along = Math.abs(vx * -at.ny + vy * at.nx);
        if (along < SLOWEST) continue;
        const hard = Math.min(1, (along - SLOWEST) / (FASTEST - SLOWEST));
        t.grind = 0.45 + 0.55 * hard;
        t.gx = at.x;
        t.gy = at.y;
        const back = Math.atan2(-vy, -vx);
        // Thrown back along the rock, and a little out from it.
        const out = Math.atan2(Math.sin(back) + at.ny * 0.6, Math.cos(back) + at.nx * 0.6);
        fx.sparks(at.x, at.y, 1 + Math.round(2 * hard), VAGUE.amber, 90 + 220 * hard, out, 0.45);
        if (Math.random() < 0.35 + 0.4 * hard) fx.chips(at.x, at.y, 1, INK.stone, 40 + 60 * hard, 3, out, 0.8);
        if (hard > 0.3 && Math.random() < 0.3) fx.smoke(at.x, at.y, 1, 9, 10);
        fx.light(at.x, at.y, 9 + 9 * hard, VAGUE.amber, 0.35 + 0.3 * hard);
      }
      for (const [id, t] of tracks) if (!t.seen) tracks.delete(id);
    },
    /** The scrape that sounds loudest from (x, y): how hard, and where. */
    loudest(x: number, y: number): { strength: number; x: number; y: number } {
      let best: Track | null = null;
      let most = 0;
      for (const t of tracks.values()) {
        const heard = t.grind / (1 + Math.hypot(t.gx - x, t.gy - y) / 300);
        if (heard > most) [best, most] = [t, heard];
      }
      return best ? { strength: best.grind, x: best.gx, y: best.gy } : { strength: 0, x, y };
    },
  };
}
