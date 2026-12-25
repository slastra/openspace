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
  readonly kind: string;
  /** One more of the same. False once it has faded: start a new one. */
  bump(): boolean;
}

/**
 * "+3 miner aboard" beside the ship. A bought drone goes straight inside,
 * so without this nothing in the world would answer the key press.
 * `anchor` returns where to float this frame.
 */
export function createBoardingTally(kind: string, anchor: () => { x: number; y: number }): BoardingTally {
  const container = new Container();
  const text = new Text({ text: "", style: STYLE });
  text.anchor.set(0.5, 1);
  container.addChild(text);
  let count = 0;
  let age = 0;
  const bump = () => {
    if (age >= DURATION) return false;
    age = 0;
    text.text = `+${++count} ${kind} aboard`;
    return true;
  };
  bump();
  return {
    kind,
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
