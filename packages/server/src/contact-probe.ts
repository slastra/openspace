import { shortestAngleDelta, lengthOf } from "@openspace/shared";
import { type Telemetry, round } from "./telemetry.js";

/** One ship of a pair that is near enough to touch, as of the end of a tick. */
export interface ProbedShip {
  id: string;
  x: number;
  y: number;
  rotation: number;
  /** The rotation its pilot's steering asked for, before the hull beside it held it back. */
  wanted: number;
  /** How far the other ships shoved it this tick. */
  pushed: number;
  /** Where it is steering to. */
  targetX: number;
  targetY: number;
}

/** What the probe needs to know about a ship beyond where it is. */
export interface ShipFacts {
  name: string;
  hull: readonly { kind: string; gx: number; gy: number }[];
}

/** Ticks of a contact kept for a trace: five seconds. */
const RING_TICKS = 150;
/** A contact is over when the two haven't touched for this long. */
const APART_TICKS = 30;
/** Contacts shorter than this aren't worth a line. */
const MIN_TOUCH_TICKS = 5;
/** A long contact is summed up this often rather than only at its end. */
const SUMMARY_TICKS = 900;
/** This many changes of turn direction inside `FLIP_WINDOW` is a ship shaking. */
const FLIPS_ARE_ODD = 6;
const FLIP_WINDOW = 90;
/** Turns smaller than this in a tick, about a degree, don't count as a change of direction. */
const TURN_NOISE = 0.0175;
/** A turn this soon after one was held back counts toward the worst lurch. */
const LURCH_TICKS = 3;
/** One trace a pair at most this often. */
const TRACE_GAP_TICKS = 300;
/** And one for shaking in the whole arena at most this often: a brawl would fill the day's file. */
const SHAKING_GAP_TICKS = 90;

const COLUMNS = ["tick", "ax", "ay", "arot", "awant", "apush", "atx", "aty", "bx", "by", "brot", "bwant", "bpush", "btx", "bty"];

interface Side {
  id: string;
  flips: number;
  held: number;
  /** The biggest turn in one tick right after a turn was held back, still touching, in radians. */
  lurch: number;
  sinceHeld: number;
  /** Jumps it made while in this contact. A jump isn't a jolt: `skip` keeps it out of `hop`. */
  jumps: number;
  skip: number;
  /** The tick it was last sampled in. */
  tick: number;
  /** As last seen with a hull: a ship that died has neither name nor parts to ask for. */
  name: string;
  parts: number;
  hop: number;
  pushed: number;
  way: number;
  at: { x: number; y: number; rotation: number } | null;
  moved: { x: number; y: number } | null;
}

interface Episode {
  a: Side;
  b: Side;
  from: number;
  lastTouch: number;
  touch: number;
  ticks: number;
  flipTicks: number[];
  ring: number[][];
  tracedAt: number;
}

const side = (id: string, name = id, parts = 0): Side => ({ id, name, parts, jumps: 0, skip: 0, tick: -1, flips: 0, held: 0, hop: 0, lurch: 0, sinceHeld: Infinity, pushed: 0, way: 0, at: null, moved: null });

/**
 * Watches ships that are touching, to find out afterwards why contact looked
 * wrong. Each contact gets a `contact` line when it ends (how long, how often
 * each ship's turn was held or changed direction, the worst jolt), and one
 * that shakes, or that a pilot marks, gets a `contact-trace`: both hulls and
 * every tick of the last five seconds, enough to fly it again in a test.
 */
export class ContactProbe {
  private readonly episodes = new Map<string, Episode>();
  private shakingAt = -Infinity;

  constructor(
    private readonly telemetry: Telemetry,
    private readonly facts: (id: string) => ShipFacts,
  ) {}

  /** A pair near enough to touch, once a tick, in the same order every tick. */
  sample(tick: number, a: ProbedShip, b: ProbedShip, touching: boolean) {
    const key = `${a.id}|${b.id}`;
    let ep = this.episodes.get(key);
    if (!ep) {
      if (!touching) return;
      ep = { a: this.side(a.id), b: this.side(b.id), from: tick, lastTouch: tick, touch: 0, ticks: 0, flipTicks: [], ring: [], tracedAt: -Infinity };
      this.episodes.set(key, ep);
    }
    ep.ticks++;
    if (touching) {
      ep.touch++;
      ep.lastTouch = tick;
    }
    if (this.step(ep.a, a, touching, tick)) ep.flipTicks.push(tick);
    if (this.step(ep.b, b, touching, tick)) ep.flipTicks.push(tick);
    const row = [tick];
    for (const s of [a, b]) row.push(round(s.x), round(s.y), round(s.rotation, 3), round(s.wanted, 3), round(s.pushed, 2), round(s.targetX), round(s.targetY));
    ep.ring.push(row);
    if (ep.ring.length > RING_TICKS) ep.ring.shift();
    while (ep.flipTicks.length > 0 && tick - ep.flipTicks[0]! > FLIP_WINDOW) ep.flipTicks.shift();
    if (ep.flipTicks.length >= FLIPS_ARE_ODD && tick - ep.tracedAt > TRACE_GAP_TICKS && tick - this.shakingAt > SHAKING_GAP_TICKS) {
      this.shakingAt = tick;
      this.trace(ep, tick, "shaking");
    }
  }

  /** Take in one ship's tick. True if its turn changed direction. */
  private step(s: Side, now: ProbedShip, touching: boolean, tick: number): boolean {
    let flipped = false;
    const held = now.wanted !== now.rotation;
    if (held) s.held++;
    s.pushed = Math.max(s.pushed, now.pushed);
    // Two that drift a little apart aren't sampled for a while: what it did meanwhile isn't one tick's move.
    if (s.at && s.tick !== tick - 1) Object.assign(s, { at: null, moved: null });
    s.tick = tick;
    if (s.at) {
      const turn = shortestAngleDelta(s.at.rotation, now.rotation);
      if (touching && s.sinceHeld <= LURCH_TICKS) s.lurch = Math.max(s.lurch, Math.abs(turn));
      // A turn this small is the pilot's aim wobbling as the ship is shoved, not a shake.
      const way = Math.abs(turn) < TURN_NOISE ? 0 : Math.sign(turn);
      if (way !== 0) {
        flipped = s.way !== 0 && way !== s.way;
        if (flipped) s.flips++;
        s.way = way;
      }
      const moved = { x: now.x - s.at.x, y: now.y - s.at.y };
      if (s.skip > 0) s.skip--;
      else if (s.moved) s.hop = Math.max(s.hop, lengthOf(moved.x - s.moved.x, moved.y - s.moved.y));
      s.moved = moved;
    }
    s.at = { x: now.x, y: now.y, rotation: now.rotation };
    s.sinceHeld = held ? 0 : s.sinceHeld + 1;
    return flipped;
  }

  /** Once a tick, after the samples: close contacts that have parted. */
  endTick(tick: number) {
    for (const [key, ep] of this.episodes) {
      const over = tick - ep.lastTouch > APART_TICKS;
      if (!over && ep.ticks < SUMMARY_TICKS) continue;
      if (ep.touch >= MIN_TOUCH_TICKS) this.summary(ep, over);
      if (over) this.episodes.delete(key);
      else Object.assign(ep, { a: this.again(ep.a), b: this.again(ep.b), touch: 0, ticks: 0 });
    }
  }

  /** A pilot says something looked wrong: trace every contact they are in. Returns how many. */
  mark(id: string, tick: number): number {
    let traced = 0;
    for (const ep of this.episodes.values()) {
      if (ep.a.id !== id && ep.b.id !== id) continue;
      this.trace(ep, tick, "marked");
      traced++;
    }
    return traced;
  }

  /** A ship jumped `far`, into another ship or not. Its contacts don't count the jump as a jolt. */
  jumped(id: string, far: number, hit: boolean) {
    this.telemetry.log("jump", { id, name: this.facts(id).name, far: round(far), hit });
    for (const ep of this.episodes.values()) {
      for (const s of [ep.a, ep.b]) {
        if (s.id !== id) continue;
        s.jumps++;
        // This tick's move and the next one's are both measured against the jump.
        s.skip = 2;
      }
    }
  }

  /** The arena is closing: write up the contacts still going on. */
  close() {
    for (const ep of this.episodes.values()) if (ep.touch >= MIN_TOUCH_TICKS) this.summary(ep, false);
    this.episodes.clear();
  }

  private side(id: string): Side {
    const { name, hull } = this.facts(id);
    return side(id, name, hull.length);
  }

  /** The same ship in the same contact, counted from nothing again. */
  private again(s: Side): Side {
    return { ...side(s.id, s.name, s.parts), at: s.at, moved: s.moved, way: s.way, skip: s.skip, tick: s.tick };
  }

  private summary(ep: Episode, over: boolean) {
    const tell = (s: Side) => {
      const { name, hull } = this.facts(s.id);
      // A ship that has died since is told as it last was.
      if (hull.length > 0) Object.assign(s, { name, parts: hull.length });
      return this.told(s);
    };
    this.telemetry.log("contact", { ticks: ep.ticks, touch: ep.touch, over, a: tell(ep.a), b: tell(ep.b) });
  }

  private told(s: Side) {
    return ({ id: s.id, name: s.name, parts: s.parts, jumps: s.jumps, flips: s.flips, held: s.held, hop: round(s.hop), lurch: round((s.lurch * 180) / Math.PI), pushed: round(s.pushed) });
  }

  private trace(ep: Episode, tick: number, why: string) {
    ep.tracedAt = tick;
    const tell = (s: Side) => {
      const { name, hull } = this.facts(s.id);
      return { id: s.id, name, hull: hull.map((m) => [m.kind, m.gx, m.gy]) };
    };
    this.telemetry.log("contact-trace", { why, tick, a: tell(ep.a), b: tell(ep.b), columns: COLUMNS, rows: ep.ring });
  }
}
