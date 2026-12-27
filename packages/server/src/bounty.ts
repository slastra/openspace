import { type ArenaState, type GameEvent, type Player, type WantedEvent, alliesOf, isPilot } from "@openspace/shared";
import { shipWorth } from "./core-blast.js";
import { shareBounty } from "./simulation.js";

/**
 * The bounty: whoever is far ahead is marked on everyone's map, and worth a
 * reward that grows for as long as they stay there. They may have allies, who
 * can't collect. It takes a pilot outside their alliance to be ahead of, so
 * nobody is marked while everyone flies together.
 */

/** A ship worth this much, and this many times the next best outside its
 *  alliance, gets a bounty. */
export const BOUNTY_WORTH = 600;
export const BOUNTY_LEAD = 1.5;
/** It keeps it down to these, so it doesn't come and go with every lost drone. */
const KEEP_WORTH = 480;
const KEEP_LEAD = 1.2;
/** Minerals to begin with, per minute after that, and at most. */
export const BOUNTY_START = 100;
export const BOUNTY_PER_MINUTE = 40;
export const BOUNTY_MAX = 400;
/** Ticks between two looks at who leads, and two reports of where they are. */
export const BOUNTY_REPORT_TICKS = 90;

export interface BountyHost {
  readonly state: ArenaState;
  announce(event: GameEvent): void;
  /** Hand a pilot minerals, now or with their next ship if this one is gone. */
  pay(pilot: Player, minerals: number): void;
}

export class Bounty {
  private on: { ship: Player; since: number; /** Allies, former ones too. */ barred: Set<string> } | null = null;
  private ticks = 0;

  constructor(private readonly host: BountyHost) {}

  /** The pilot it is on. */
  get wanted(): Player | null {
    return this.on?.ship ?? null;
  }

  /** Run after the simulation step, with what happened in it. */
  update(events: readonly GameEvent[]) {
    const { state } = this.host;
    if (this.on) {
      const { ship } = this.on;
      const kill = events.find((e) => e.kind === "kill" && e.victimId === ship.id);
      if (kill?.kind === "kill") this.settle(kill.killerId);
      else if (state.players.get(ship.id) !== ship || ship.hp <= 0) this.end("over");
    }
    if (++this.ticks % BOUNTY_REPORT_TICKS === 0) this.look();
  }

  private look() {
    if (this.on) {
      if (!this.leads(this.on.ship, KEEP_WORTH, KEEP_LEAD)) return this.end("over");
      for (const id of alliesOf(this.host.state, this.on.ship.id)) this.on.barred.add(id);
      return this.report("here");
    }
    for (const ship of this.host.state.players.values()) {
      if (!isPilot(ship.id) || ship.hp <= 0 || !this.leads(ship, BOUNTY_WORTH, BOUNTY_LEAD)) continue;
      this.on = { ship, since: this.host.state.serverTime, barred: new Set(alliesOf(this.host.state, ship.id)) };
      return this.report("on");
    }
  }

  private leads(ship: Player, worth: number, lead: number): boolean {
    const { state } = this.host;
    const own = shipWorth(state, ship.id);
    if (own < worth) return false;
    const allies = alliesOf(state, ship.id);
    let rivals = 0;
    for (const p of state.players.values()) {
      if (p === ship || !isPilot(p.id)) continue;
      const theirs = shipWorth(state, p.id);
      // Of an alliance, only its biggest ship can be the one.
      if (allies.includes(p.id)) {
        if (theirs > own) return false;
        continue;
      }
      rivals++;
      if (own < theirs * lead) return false;
    }
    return rivals > 0;
  }

  private reward(): number {
    const minutes = (this.host.state.serverTime - this.on!.since) / 60_000;
    return Math.min(BOUNTY_MAX, Math.floor(BOUNTY_START + BOUNTY_PER_MINUTE * minutes));
  }

  /** The ship with the bounty was destroyed. */
  private settle(killerId: string) {
    const { state } = this.host;
    const { ship, barred } = this.on!;
    const killer = state.players.get(killerId);
    if (!killer || !isPilot(killerId) || barred.has(killerId)) return this.end("over");
    for (const [pilot, share] of shareBounty(state, killer, ship, this.reward())) {
      if (!barred.has(pilot.id)) this.host.pay(pilot, share);
    }
    this.end("claimed", killer);
  }

  private end(phase: "over" | "claimed", by?: Player) {
    this.report(phase, by);
    this.on = null;
  }

  private report(phase: WantedEvent["phase"], by?: Player) {
    const { ship } = this.on!;
    this.host.announce({
      kind: "wanted",
      phase,
      id: ship.id,
      name: ship.name,
      color: ship.color,
      x: Math.round(ship.x),
      y: Math.round(ship.y),
      reward: this.reward(),
      by: by ? { id: by.id, name: by.name, color: by.color } : null,
    });
  }
}
