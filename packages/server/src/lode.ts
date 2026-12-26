import {
  type ArenaState,
  type Asteroid,
  type LodeEvent,
  LODE_POOL,
  LODE_RADIUS,
  LODE_RATE,
  LODE_RING,
  type Player,
  TICK_DT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  isPirate,
} from "@openspace/shared";

/**
 * The mother lode: a rich rock that turns up now and then, marked on
 * everyone's map. Whoever is alone in the ring around it is paid out of it.
 * With a rival in the ring nobody is, so it has to be fought over.
 *
 * Pirates want it too (pirates.ts sends one). They count as one side among
 * themselves, and like any pirate they leave you be until you attack.
 */

const FIRST_SECONDS = 75;
const AGAIN_SECONDS = 100;
/** From turning up to paying out: time to fly there. */
const OPENS_AFTER_SECONDS = 25;
/** It closes this long after opening, however much is left. */
const OPEN_SECONDS = 180;
/** How often everyone is told, besides whenever it changes hands. */
const REPORT_TICKS = 30;
/** It turns up at least this far from every ship. */
const MIN_DISTANCE = 1500;
const EDGE_MARGIN = 1200;
const TRIES = 60;

export interface LodeHost {
  readonly state: ArenaState;
  /** Whether a rock of this radius fits there. */
  isClear(x: number, y: number, radius: number): boolean;
  addRock(x: number, y: number): Asteroid;
  removeRock(id: string): void;
  /** Returns what they really got: some ships get more out of it. */
  pay(playerId: string, minerals: number): number;
  announce(event: LodeEvent): void;
}

interface Open {
  rock: Asteroid;
  opensAt: number;
  left: number;
  holderId: string;
  contested: boolean;
  earned: Map<string, { name: string; amount: number }>;
}

export class Lode {
  private nextAt = 0;
  private tick = 0;
  private open: Open | null = null;

  constructor(
    private readonly host: LodeHost,
    private readonly random: () => number = Math.random,
  ) {}

  /** Where it is, while there is one. */
  get place(): { x: number; y: number } | null {
    return this.open && { x: this.open.rock.x, y: this.open.rock.y };
  }

  /** Run once per tick, before the simulation step. */
  update(): void {
    this.tick++;
    const { state } = this.host;
    const now = state.serverTime;
    if (!this.open) {
      const pilots = [...state.players.values()].filter((p) => !isPirate(p.id));
      if (pilots.length === 0) this.nextAt = 0;
      else if (this.nextAt === 0) this.nextAt = now + FIRST_SECONDS * 1000;
      else if (now >= this.nextAt) {
        const at = this.findPlace(pilots);
        if (at) this.appear(at);
      }
      return;
    }

    const lode = this.open;
    if (now < lode.opensAt) {
      if (this.tick % REPORT_TICKS === 0) this.report("coming");
      return;
    }
    const before = `${lode.holderId} ${lode.contested}`;
    this.findHolder(lode, now);
    const holder = state.players.get(lode.holderId);
    if (holder) {
      const amount = Math.min(lode.left, LODE_RATE * TICK_DT);
      lode.left -= amount;
      const paid = this.host.pay(holder.id, amount);
      const so = lode.earned.get(holder.id);
      if (so) so.amount += paid;
      else lode.earned.set(holder.id, { name: holder.name, amount: paid });
      lode.rock.hp = Math.max(1, Math.ceil((lode.left / LODE_POOL) * lode.rock.maxHp));
    }
    if (lode.left <= 0 || now >= lode.opensAt + OPEN_SECONDS * 1000) {
      this.report("over");
      this.host.removeRock(lode.rock.id);
      this.open = null;
      this.nextAt = now + AGAIN_SECONDS * 1000;
      return;
    }
    if (this.tick % REPORT_TICKS === 0 || before !== `${lode.holderId} ${lode.contested}`) this.report("open");
  }

  /** Put one there now. */
  appear(at: { x: number; y: number }): void {
    this.open = {
      rock: this.host.addRock(Math.round(at.x), Math.round(at.y)),
      opensAt: this.host.state.serverTime + OPENS_AFTER_SECONDS * 1000,
      left: LODE_POOL,
      holderId: "",
      contested: false,
      earned: new Map(),
    };
    this.report("coming", true);
  }

  private findHolder(lode: Open, now: number) {
    const inside: Player[] = [];
    let pirate: Player | undefined;
    for (const p of this.host.state.players.values()) {
      // Spawn protection would make it a free seat.
      if (p.hp <= 0 || now < p.invulnerableUntil) continue;
      if (Math.hypot(p.x - lode.rock.x, p.y - lode.rock.y) > LODE_RING) continue;
      if (!isPirate(p.id)) inside.push(p);
      else if (!pirate || p.id === lode.holderId) pirate = p;
    }
    if (pirate) inside.push(pirate);
    lode.contested = inside.length > 1;
    lode.holderId = inside.length === 1 ? inside[0]!.id : "";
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
      if (score >= bestScore || !this.host.isClear(x, y, LODE_RADIUS)) continue;
      bestScore = score;
      best = { x, y };
    }
    return best;
  }

  private report(phase: LodeEvent["phase"], fresh = false) {
    const lode = this.open!;
    const holder = this.host.state.players.get(lode.holderId);
    const top = [...lode.earned.values()].sort((a, b) => b.amount - a.amount)[0];
    this.host.announce({
      kind: "lode",
      phase,
      fresh,
      x: lode.rock.x,
      y: lode.rock.y,
      opensAt: lode.opensAt,
      left: Math.ceil(lode.left),
      holderId: holder?.id ?? "",
      holderName: holder?.name ?? "",
      holderColor: holder?.color ?? "",
      contested: lode.contested,
      topName: top?.name ?? "",
      topAmount: Math.round(top?.amount ?? 0),
    });
  }
}
