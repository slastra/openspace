import { Container, Graphics, Text, TextStyle } from "pixi.js";
import { LODE_POOL, LODE_RING, type LodeEvent, asteroidRadius, LODE_RADIUS } from "@openspace/shared";
import { parseHexColor } from "./colors.js";
import { CANVAS_FONT, INK, VAGUE } from "./palette.js";

/** Not heard of for this long, it's gone. */
const STALE_MS = 4000;
const DASHES = 48;
/** Motes on their way to the holder at any one time. */
const MOTES = 14;
const MOTE_SECONDS = 0.9;

const STYLE = new TextStyle({
  fontFamily: CANVAS_FONT,
  fontSize: 15,
  fontWeight: "600",
  fill: VAGUE.fg,
  stroke: { color: VAGUE.bg, width: 4 },
  align: "center",
});

/**
 * The ring around the mother lode, what's left in it, and the stream of
 * minerals to whoever holds it. Knows only what the server's reports say.
 */
export class LodeView {
  private readonly container = new Container({ label: "lode", zIndex: -1 });
  private readonly ring = new Graphics();
  private readonly motes = new Graphics();
  private readonly text = new Text({ text: "", style: STYLE });
  private latest: LodeEvent | null = null;
  private heardAt = 0;
  private spin = 0;
  private clock = 0;

  constructor(parent: Container) {
    this.text.anchor.set(0.5, 0);
    this.container.addChild(this.ring, this.motes, this.text);
    this.container.visible = false;
    parent.addChild(this.container);
  }

  hear(event: LodeEvent) {
    this.latest = event.phase === "over" ? null : event;
    this.heardAt = performance.now();
  }

  /** The latest report, or null while there is no lode. */
  get current(): LodeEvent | null {
    return this.latest && performance.now() - this.heardAt < STALE_MS ? this.latest : null;
  }

  /** `holderAt` is where the holding ship is drawn, if it's in view. */
  render(serverNow: number, localId: string, holderAt: { x: number; y: number } | null, dt: number) {
    const lode = this.current;
    this.container.visible = lode !== null;
    if (!lode) return;
    this.clock += dt;
    this.container.position.set(lode.x, lode.y);
    const coming = lode.phase === "coming";
    const held = lode.holderId !== "";
    const color = lode.contested ? INK.danger : held ? parseHexColor(lode.holderColor) : coming ? VAGUE.dim : INK.mineral;

    // Turns while it pays.
    this.spin += held ? dt * 0.25 : 0;
    const g = this.ring;
    g.clear();
    const step = (Math.PI * 2) / DASHES;
    for (let i = 0; i < DASHES; i++) {
      const a = this.spin + i * step;
      g.moveTo(Math.cos(a) * LODE_RING, Math.sin(a) * LODE_RING);
      g.arc(0, 0, LODE_RING, a, a + step * 0.55);
    }
    const alpha = lode.contested ? 0.55 + 0.35 * Math.sin(this.clock * 9) : coming ? 0.4 : 0.75;
    g.stroke({ color, width: 2.5, alpha });
    // How much is left, close around the rock.
    const frac = lode.left / LODE_POOL;
    const gauge = LODE_RADIUS + 18;
    g.circle(0, 0, gauge).stroke({ color: VAGUE.visual, width: 4, alpha: 0.8 });
    g.moveTo(0, -gauge).arc(0, 0, gauge, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    g.stroke({ color: coming ? VAGUE.dim : INK.mineral, width: 4, alpha: 0.95 });

    this.text.y = gauge + 12;
    this.text.text = `${lode.left}\n${lodeStatus(lode, serverNow, localId)}`;

    this.motes.clear();
    if (!holderAt) return;
    const from = asteroidRadius(LODE_RADIUS, lode.left, LODE_POOL);
    const dx = holderAt.x - lode.x;
    const dy = holderAt.y - lode.y;
    const angle = Math.atan2(dy, dx);
    for (let i = 0; i < MOTES; i++) {
      const t = (this.clock / MOTE_SECONDS + i / MOTES) % 1;
      const eased = t * t;
      // Each leaves from its own spot on the near side, and they close in.
      const off = angle + ((((i * 7) % MOTES) / MOTES) - 0.5) * 1.6;
      const x = Math.cos(off) * from * (1 - eased) + dx * eased;
      const y = Math.sin(off) * from * (1 - eased) + dy * eased;
      this.motes.circle(x, y, 2.6 - t).fill({ color: INK.mineralBright, alpha: Math.min(1, t * 6) });
    }
  }
}

/** One line on how it stands, for the lode itself and the pointer to it. */
export function lodeStatus(lode: LodeEvent, serverNow: number, localId: string): string {
  if (lode.phase === "coming") return `Opens in ${Math.max(0, Math.ceil((lode.opensAt - serverNow) / 1000))}s`;
  if (lode.contested) return "Contested";
  if (lode.holderId === localId) return "Yours";
  return lode.holderId ? `Held by ${lode.holderName}` : "Unclaimed";
}
