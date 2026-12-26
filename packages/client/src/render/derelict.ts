import { Container, Text, TextStyle } from "pixi.js";
import { DERELICT_PARTS, type DerelictEvent, hullRadius } from "@openspace/shared";
import { CANVAS_FONT, INK, VAGUE } from "./palette.js";

/** Not heard of for this long, it's gone. */
const STALE_MS = 4000;

/** Within this distance of its middle a pilot is there. */
export const DERELICT_REACH = hullRadius(DERELICT_PARTS);

const STYLE = new TextStyle({
  fontFamily: CANVAS_FONT,
  fontSize: 15,
  fontWeight: "600",
  fill: VAGUE.fg,
  stroke: { color: VAGUE.bg, width: 4 },
  align: "center",
});

/**
 * What the server last said about the derelict, and the sign over it. The ship
 * itself is drawn like any other; this knows about it from across the map too.
 */
export class DerelictSign {
  private readonly text = new Text({ text: "", style: STYLE, zIndex: 12, visible: false });
  private latest: DerelictEvent | null = null;
  private heardAt = 0;

  constructor(parent: Container) {
    this.text.anchor.set(0.5, 1);
    parent.addChild(this.text);
  }

  hear(event: DerelictEvent) {
    this.latest = event.phase === "over" ? null : event;
    this.heardAt = performance.now();
  }

  /** The latest report, or null while there is no derelict. */
  get current(): DerelictEvent | null {
    return this.latest && performance.now() - this.heardAt < STALE_MS ? this.latest : null;
  }

  render(serverNow: number, orderedOnto: boolean) {
    const wreck = this.current;
    this.text.visible = wreck !== null;
    if (!wreck) return;
    this.text.position.set(wreck.x, wreck.y - DERELICT_REACH - 16);
    const lines = ["Derelict", derelictStatus(wreck, serverNow)];
    if (!orderedOnto) lines.push("Click it to open fire");
    this.text.text = lines.join("\n");
    const secondsLeft = (wreck.endsAt - serverNow) / 1000;
    this.text.tint = secondsLeft < 30 ? INK.danger : 0xffffff;
  }
}

/** One line on how it stands, for the sign and for the pointer to it. */
export function derelictStatus(wreck: DerelictEvent, serverNow: number): string {
  const s = Math.max(0, Math.ceil((wreck.endsAt - serverNow) / 1000));
  return `${wreck.left} minerals · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
