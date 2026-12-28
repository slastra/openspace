import type { DerelictPointer, WreckPointer } from "./hud/hudState.svelte.js";
import type { Wreckage } from "./entities/wreckages.js";
import { DERELICT_REACH, type DerelictSign, derelictStatus } from "./render/derelict.js";
import { MINER_LOAD } from "./ship-facts.js";
import type { World } from "./world.js";

/** The arrows to things off the screen. */
export function createPointers(w: World, derelictSign: DerelictSign) {
  const { renderer, net, asteroids, wreckages } = w;

  /** Which way the pilot's own richest wreck lies, while it is off screen. */
  function pointToWreck(from: { x: number; y: number }, serverNow: number): WreckPointer | null {
    let wreck: Wreckage | null = null;
    for (const w of wreckages.values()) {
      if (w.ownerId === net.sessionId && w.expiresAt > serverNow && (w.core || w.credits > MINER_LOAD) && w.credits > (wreck?.credits ?? -1)) wreck = w;
    }
    if (!wreck) return null;
    const way = wayTo(from, wreck.view.container);
    return way && { ...way, secondsLeft: Math.ceil((wreck.expiresAt - serverNow) / 1000) };
  }

  function pointToDerelict(from: { x: number; y: number }): DerelictPointer | null {
    const wreck = derelictSign.current;
    if (!wreck || Math.hypot(wreck.x - from.x, wreck.y - from.y) < DERELICT_REACH) return null;
    const way = wayTo(from, wreck);
    return way && { ...way, status: derelictStatus(wreck) };
  }

  /** The way to the nearest asteroid, unless one is on the screen. */
  function pointToRock(from: { x: number; y: number }) {
    let nearest: { x: number; y: number } | null = null;
    let best = Infinity;
    for (const a of asteroids.values()) {
      const { x, y } = a.view.container;
      const d = Math.hypot(x - from.x, y - from.y) - a.radius;
      if (d < best) {
        best = d;
        nearest = { x, y };
      }
    }
    return nearest && wayTo(from, nearest);
  }

  /** Direction and distance to a point off the screen; null when it's on it. */
  function wayTo(from: { x: number; y: number }, { x, y }: { x: number; y: number }) {
    const { camera } = renderer;
    const { width, height } = renderer.app.screen;
    const onScreen =
      Math.abs(x - camera.x) * camera.zoom < width / 2 - 40 && Math.abs(y - camera.y) * camera.zoom < height / 2 - 40;
    if (onScreen) return null;
    return {
      angle: Math.atan2(y - from.y, x - from.x),
      distance: Math.round(Math.hypot(x - from.x, y - from.y) / 10) * 10,
    };
  }

  return { wayTo, toWreck: pointToWreck, toDerelict: pointToDerelict, toRock: pointToRock };
}
