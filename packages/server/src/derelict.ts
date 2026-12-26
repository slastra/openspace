import {
  type ArenaState,
  type Asteroid,
  DERELICT_CORE_HP,
  DERELICT_CORE_MINERALS,
  DERELICT_ID_PREFIX,
  DERELICT_PARTS,
  DERELICT_WORTH,
  type DerelictEvent,
  type Player,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  derelictMinerals,
  hullRadius,
  isPilot,
} from "@openspace/shared";
import type { LostPart } from "./simulation.js";

/**
 * When and where the derelict turns up, and what comes off it. Everybody is
 * told where it is. Shooting parts off leaves chunks of salvage, which belong
 * to nobody: whoever's miners get there first take them home. A pirate usually
 * wants some too (pirates.ts).
 */

const FIRST_SECONDS = 75;
const AGAIN_SECONDS = 100;
/** It breaks up by itself after this long. */
const STAYS_SECONDS = 300;
const REPORT_TICKS = 30;
/** It turns up at least this far from every ship. */
const MIN_DISTANCE = 1700;
const EDGE_MARGIN = 1200;
const TRIES = 60;
/** The least a chunk holds: a miner's load. */
const CHUNK_MINERALS = 10;
/** Chunks nobody fetched are gone after this long. */
const CHUNK_SECONDS = 150;
/** The dead ship outlasts its hull by this much, so clients that see it can
 *  show it going up. */
const BLAST_SECONDS = 2;

export const DERELICT_RADIUS = hullRadius(DERELICT_PARTS);

/** How far from its core the last chunk of salvage drifts. */
const CORE_CHUNK_OFFSET = 60;

export interface DerelictHost {
  readonly state: ArenaState;
  /** Parts shot or broken off it since last asked. */
  takeLostParts(): LostPart[];
  /** Whether something of this radius fits there. */
  isClear(x: number, y: number, radius: number): boolean;
  /** Put it there, all of its parts included. */
  addDerelict(id: string, x: number, y: number, rotation: number): Player;
  removeModules(id: string): void;
  removeShip(id: string): void;
  addSalvage(x: number, y: number, minerals: number): Asteroid;
  /** Leave its broken core there, for whoever flies to it first. */
  dropCore(ship: Player): void;
  announce(event: DerelictEvent): void;
}

interface Adrift {
  ship: Player;
  /** Minerals still aboard. */
  left: number;
  endsAt: number;
  /** Shot off, but not yet enough for a chunk. */
  loose: number;
}

export class Derelict {
  private nextAt = 0;
  private tick = 0;
  private counter = 0;
  private current: Adrift | null = null;
  private gone: { id: string; at: number } | null = null;
  private chunks: { rock: Asteroid; until: number }[] = [];

  constructor(
    private readonly host: DerelictHost,
    private readonly random: () => number = Math.random,
  ) {}

  /** The ship, while there is one. */
  get ship(): Player | null {
    return this.current?.ship ?? null;
  }

  /** Run once per tick, before the simulation step. */
  update(): void {
    this.tick++;
    const { state } = this.host;
    const now = state.serverTime;
    this.dropOldChunks(now);
    if (this.gone && now >= this.gone.at) {
      this.host.removeShip(this.gone.id);
      this.gone = null;
    }
    const lost = this.host.takeLostParts();
    if (!this.current) {
      this.waitForNext(now);
      return;
    }

    const wreck = this.current;
    for (const part of lost) this.shed(wreck, part, derelictMinerals(part.kind));
    if (wreck.ship.hp <= 0) {
      for (const m of state.modules.values()) {
        if (m.ownerId === wreck.ship.id) this.shed(wreck, m, derelictMinerals(m.kind));
      }
      // Beside the core itself, which is there to be picked up.
      const { x, y } = wreck.ship;
      this.shed(wreck, { x: x + CORE_CHUNK_OFFSET, y }, DERELICT_CORE_MINERALS + wreck.loose, true);
      this.host.dropCore(wreck.ship);
      this.breakUp(wreck, now, true);
    } else if (now >= wreck.endsAt) {
      wreck.ship.hp = 0;
      this.breakUp(wreck, now, false);
    } else if (this.tick % REPORT_TICKS === 0) this.report(wreck);
  }

  /** Put one there now. */
  appear(at: { x: number; y: number }): Player {
    const id = `${DERELICT_ID_PREFIX}${++this.counter}`;
    const ship = this.host.addDerelict(id, Math.round(at.x), Math.round(at.y), this.random() * Math.PI * 2);
    ship.hp = ship.maxHp = DERELICT_CORE_HP;
    this.current = { ship, left: DERELICT_WORTH, endsAt: this.host.state.serverTime + STAYS_SECONDS * 1000, loose: 0 };
    this.report(this.current, { fresh: true });
    return ship;
  }

  private waitForNext(now: number) {
    const pilots = [...this.host.state.players.values()].filter((p) => isPilot(p.id));
    if (pilots.length === 0) this.nextAt = 0;
    else if (this.nextAt === 0) this.nextAt = now + FIRST_SECONDS * 1000;
    else if (now >= this.nextAt) {
      const at = this.findPlace(pilots);
      if (at) this.appear(at);
    }
  }

  /** A part came off. What it held drifts there, once there is a load of it. */
  private shed(wreck: Adrift, at: { x: number; y: number }, minerals: number, last = false) {
    wreck.left = Math.max(0, wreck.left - minerals);
    wreck.loose = last ? minerals : wreck.loose + minerals;
    if (wreck.loose < CHUNK_MINERALS && !last) return;
    const rock = this.host.addSalvage(at.x, at.y, wreck.loose);
    this.chunks.push({ rock, until: this.host.state.serverTime + CHUNK_SECONDS * 1000 });
    wreck.loose = 0;
  }

  private breakUp(wreck: Adrift, now: number, stripped: boolean) {
    this.host.removeModules(wreck.ship.id);
    this.report(wreck, { phase: "over", stripped });
    this.gone = { id: wreck.ship.id, at: now + BLAST_SECONDS * 1000 };
    this.current = null;
    this.nextAt = now + AGAIN_SECONDS * 1000;
  }

  private dropOldChunks(now: number) {
    if (this.chunks.length === 0) return;
    this.chunks = this.chunks.filter(({ rock, until }) => {
      if (rock.hp > 0 && now >= until) rock.hp = 0; // the simulation clears it away
      return rock.hp > 0;
    });
  }

  /** Away from every ship, and about as near for one pilot as for the next. */
  private findPlace(pilots: Player[]): { x: number; y: number } | null {
    const ships = [...this.host.state.players.values()].filter((p) => p.hp > 0);
    let best: { x: number; y: number } | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < TRIES; i++) {
      const x = EDGE_MARGIN + this.random() * (WORLD_WIDTH - 2 * EDGE_MARGIN);
      const y = EDGE_MARGIN + this.random() * (WORLD_HEIGHT - 2 * EDGE_MARGIN);
      const far = (p: Player) => Math.hypot(p.x - x, p.y - y);
      if (ships.some((p) => far(p) < MIN_DISTANCE)) continue;
      const each = pilots.map(far);
      const score = each.reduce((a, b) => a + b, 0) / each.length + (Math.max(...each) - Math.min(...each));
      if (score >= bestScore || !this.host.isClear(x, y, DERELICT_RADIUS)) continue;
      bestScore = score;
      best = { x, y };
    }
    return best;
  }

  private report(wreck: Adrift, more: Partial<Pick<DerelictEvent, "phase" | "fresh" | "stripped">> = {}) {
    this.host.announce({
      kind: "derelict",
      phase: "here",
      fresh: false,
      stripped: false,
      x: wreck.ship.x,
      y: wreck.ship.y,
      left: wreck.left,
      endsAt: wreck.endsAt,
      ...more,
    });
  }
}
