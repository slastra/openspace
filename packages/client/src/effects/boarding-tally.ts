import { Container, Text, TextStyle } from "pixi.js";
import type { Effect } from "./manager.js";
import { CANVAS_FONT, VAGUE } from "../render/palette.js";

const DURATION = 1.3;
const FADE = 0.4;

const STYLE = new TextStyle({
  fontFamily: CANVAS_FONT,
  fontSize: 12,
  fontWeight: "600",
  fill: VAGUE.fg,
  stroke: { color: VAGUE.bg, width: 3 },
});

export interface BoardingTally extends Effect {
  /** One more drone. False once it has faded: start a new one. */
  bump(kind: string): boolean;
}

/**
 * "+3 miners, +1 gunner aboard" beside the ship. A bought drone goes straight inside,
 * so without this nothing in the world would answer the key press.
 * `anchor` returns where to float this frame.
 */
export function createBoardingTally(first: string, anchor: () => { x: number; y: number }): BoardingTally {
  const container = new Container();
  const text = new Text({ text: "", style: STYLE });
  text.anchor.set(0.5, 1);
  container.addChild(text);
  const counts = new Map<string, number>();
  let age = 0;
  const bump = (kind: string) => {
    if (age >= DURATION) return false;
    age = 0;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    text.text = `${[...counts].map(([k, n]) => `+${n} ${k === "repair" ? "repair drone" : k}${n > 1 ? "s" : ""}`).join(", ")} aboard`;
    return true;
  };
  bump(first);
  return {
    container,
    bump,
    update(dt) {
      age += dt;
      if (age >= DURATION) return false;
      const at = anchor();
      container.position.set(at.x, at.y);
      container.alpha = Math.min(1, (DURATION - age) / FADE);
      container.scale.set(1 + 0.25 * Math.max(0, 1 - age / 0.12));
      return true;
    },
  };
}
