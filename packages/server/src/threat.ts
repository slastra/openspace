import { type ArenaState, type GameEvent, PACKS_FROM, type Player } from "@openspace/shared";
import { shipWorth } from "./core-blast.js";

/**
 * The threat level: how hard the pirates come. It is one number for the whole
 * arena, so everybody works on it together. Every Dreadnought or named boss
 * that is sunk raises it, a pilot who loses a real ship brings it down, and it
 * starts over once nobody is left. What each level changes is in the functions
 * below and in shared/threat.ts; `pirates.ts` asks them.
 */

/** Losing a ship worth less than this costs nothing: beginners die a lot, and
 *  a bare core thrown at somebody for fun is no defeat. */
export const THREAT_LOSS_WORTH = 150;
/** Levels lost with a ship, for one or two pilots and for more. */
const LOSS_FEW = 2;
const LOSS_MANY = 1;
const MANY_PILOTS = 3;
export const THREAT_MAX = 99;
/** Ticks between two looks at what each ship is worth. */
const WORTH_TICKS = 30;

/** How much more a pirate has to spend than at level 1. */
export const budgetFactor = (level: number) => 1 + 0.12 * (level - 1);
/** The most one has, whatever its mark is worth. */
export const budgetCap = (level: number) => Math.min(1100, 480 + 70 * (level - 1));
/** How many arrive together. */
export const packSize = (level: number) => (level < PACKS_FROM ? 1 : Math.min(4, 1 + Math.floor(level / 3)));
/** How many may roam at once. */
export const roamersCap = (level: number) => Math.min(8, 5 + Math.floor(level / 3));
/** Past this one it gets harder faster, for those who have learned how. */
const STEEP_FROM = 6;
/** How much more a boss's parts and core take than at level 1. */
export const bossToughness = (level: number) => Math.min(3.5, 1 + 0.08 * (level - 1) + 0.06 * Math.max(0, level - STEEP_FROM));
/** Seconds between two packs that come hunting. */
export const raidSeconds = (level: number) => Math.max(40, 75 - 5 * Math.max(0, level - STEEP_FROM));
/** Levels bring the higher tiers of Dreadnought as more pilots would. */
export const tierBonus = (level: number) => Math.floor((level - 1) / 3);

export interface ThreatHost {
  readonly state: ArenaState;
  tell(playerId: string, event: GameEvent): void;
}

export class Threat {
  /** What each living pilot's ship was last worth. */
  private readonly worth = new Map<string, number>();
  private tick = 0;

  constructor(private readonly host: ThreatHost) {}

  get level(): number {
    return this.host.state.threat;
  }

  /** Run once per tick. */
  update(pilots: readonly Player[]) {
    if (pilots.length === 0) {
      this.host.state.threat = 1;
      this.worth.clear();
      return;
    }
    const look = this.tick++ % WORTH_TICKS === 0;
    for (const p of pilots) {
      if (p.hp > 0) {
        if (look) this.worth.set(p.id, shipWorth(this.host.state, p.id));
        continue;
      }
      const lost = this.worth.get(p.id) ?? 0;
      this.worth.delete(p.id);
      if (lost >= THREAT_LOSS_WORTH) this.move(-(pilots.length < MANY_PILOTS ? LOSS_FEW : LOSS_MANY), p.name, pilots);
    }
  }

  /** A boss was sunk. */
  won(boss: string, pilots: readonly Player[]) {
    this.move(1, boss, pilots);
  }

  private move(by: number, name: string, pilots: readonly Player[]) {
    const { state } = this.host;
    const level = Math.max(1, Math.min(THREAT_MAX, state.threat + by));
    if (level === state.threat) return;
    state.threat = level;
    for (const p of pilots) this.host.tell(p.id, { kind: "threat", level, up: by > 0, name });
  }
}
