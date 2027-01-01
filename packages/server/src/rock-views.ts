import {
  AOI_HYSTERESIS_U,
  AOI_RADIUS_U,
  type ArenaState,
  type GiantsMessage,
  type Player,
  ROCK_MESSAGES,
  type RockBlocksMessage,
  type RockMessage,
  jumpRange,
  packBlocks,
  packRock,
} from "@openspace/shared";
import type { Rock, Rocks } from "./rocks.js";

/** The part of a Colyseus client that rocks are sent to. */
export interface RockViewer {
  sessionId: string;
  send(type: string, message: unknown): void;
}

/** Ticks between two rounds of news about blocks. */
const NEWS_TICKS = 3;

/**
 * Sends each pilot the rocks around them: all the blocks when one comes into
 * view, and from then on those that change. Ore nobody has uncovered is never
 * among it.
 *
 * A jump can land well outside a pilot's sight, so while a ship charges one
 * its client is also sent the rocks around where it would come down.
 */
export class RockViews {
  private readonly known = new Map<string, Set<Rock>>();
  /** The giants each client was last told of. */
  private readonly told = new Map<string, string>();

  constructor(private readonly rocks: Rocks) {}

  forget(sessionId: string) {
    this.known.delete(sessionId);
    this.told.delete(sessionId);
  }

  update(
    tick: number,
    state: ArenaState,
    clients: Iterable<RockViewer>,
    /** Where a player is steering. */
    aimOf: (sessionId: string) => { x: number; y: number } | null = () => null,
  ) {
    const news = new Map<Rock, RockBlocksMessage>();
    if (tick % NEWS_TICKS === 0) {
      for (const r of this.rocks.byId.values()) {
        if (r.changed.size === 0) continue;
        news.set(r, { id: r.id, blocks: packBlocks(r.changed, r.block) });
        r.changed.clear();
      }
    }
    for (const client of clients) {
      const ship = state.players.get(client.sessionId);
      if (!ship) continue;
      let known = this.known.get(client.sessionId);
      if (!known) this.known.set(client.sessionId, (known = new Set()));
      for (const [rock, message] of news) if (known.has(rock)) client.send(ROCK_MESSAGES.blocks, message);
      if (tick % NEWS_TICKS !== 0 && known.size > 0) continue;
      this.lookAround(client, ship, known, aimOf(client.sessionId));
      this.tellGiants(client);
    }
  }

  private lookAround(client: RockViewer, ship: Player, known: Set<Rock>, aim: { x: number; y: number } | null) {
    const kept = new Set<Rock>();
    const look = (x: number, y: number, reach: number) => {
      for (const r of this.rocks.near(x, y, reach + AOI_HYSTERESIS_U)) {
        if (kept.has(r)) continue;
        if (!known.has(r)) {
          const far = reach + r.radius;
          if ((r.x - x) ** 2 + (r.y - y) ** 2 > far * far) continue;
          const { gx, gy, w, h } = r.grid;
          // What is still to be told of it is in here already, and told once
          // more with the next round: the same news twice does no harm.
          const message: RockMessage = { id: r.id, gx, gy, w, h, ore: r.fine, blocks: packRock(r.block, r.grid.fill.length) };
          client.send(ROCK_MESSAGES.rock, message);
          known.add(r);
        }
        kept.add(r);
      }
    };
    look(ship.x, ship.y, AOI_RADIUS_U);
    for (const at of landingLookout(ship, aim)) look(at.x, at.y, LANDING_VIEW);
    for (const r of known) {
      if (kept.has(r)) continue;
      known.delete(r);
      client.send(ROCK_MESSAGES.gone, { id: r.id, mined: !this.rocks.byId.has(r.id) });
    }
  }

  /** The giants are landmarks: everyone knows where they are. */
  private tellGiants(client: RockViewer) {
    const giants = [...this.rocks.byId.values()].filter((r) => r.kind === "giant");
    const key = giants.map((r) => r.id).join();
    if (this.told.get(client.sessionId) === key) return;
    this.told.set(client.sessionId, key);
    const message: GiantsMessage = { giants: giants.map((r) => ({ id: r.id, x: Math.round(r.x), y: Math.round(r.y), radius: Math.round(r.radius), ore: r.fine })) };
    client.send(ROCK_MESSAGES.giants, message);
  }
}

/** How far around a coming landing rocks are sent. */
const LANDING_VIEW = 1000;
/** Ticks of charge looked ahead, so they arrive before they matter. */
const LANDING_LEAD_TICKS = 15;

/** Points along a charging ship's jump whose surroundings its pilot needs:
 *  the landing spot, and the way back to what they can see already. */
function landingLookout(ship: Player, aim: { x: number; y: number } | null): { x: number; y: number }[] {
  if (ship.chargeSeq === 0 || ship.hp <= 0 || !aim) return [];
  const angle = Math.atan2(aim.y - ship.y, aim.x - ship.x);
  const range = jumpRange(ship.lastProcessedInputSeq - ship.chargeSeq + LANDING_LEAD_TICKS);
  const out: { x: number; y: number }[] = [];
  for (let d = range; d > AOI_RADIUS_U - LANDING_VIEW; d -= LANDING_VIEW) {
    out.push({ x: ship.x + Math.cos(angle) * d, y: ship.y + Math.sin(angle) * d });
  }
  return out;
}
