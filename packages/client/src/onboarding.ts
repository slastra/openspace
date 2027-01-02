/** What the tips need to know about a pilot, looked at every frame. */
export interface PilotState {
  miners: number;
  /** Miners outside the ship. */
  minersOut: number;
  /** Modules on the ship, besides engines. */
  parts: number;
  /** Guns, and drones that fight. */
  arms: number;
  jumped: boolean;
  /** The ship is well under full speed for its weight. */
  slow: boolean;
  /** A part is badly hurt and nothing aboard can mend it. */
  hurt: boolean;
  /** A big rock is near, and there are the miners for it. */
  dig: boolean;
  /** There are plenty of minerals for an upgrade, and none was ever made. */
  rich: boolean;
  /** A rock with an ore of its own is near, and the pilot never held any. */
  ore: boolean;
  /** A broken core is aboard, and the ship has never had one repaired. */
  cores: boolean;
}

export interface Tip {
  id: string;
  text: string;
  /** The build card it is about. */
  kind?: string;
  /** Guided start: which step this is, and how far along. */
  step?: number;
  steps?: number;
  /** It was just done: shown for a moment before the next. */
  done?: boolean;
}

interface Step {
  id: string;
  keys: string;
  touch: string;
  kind?: string;
  isDone: (p: PilotState) => boolean;
}

const STEPS: readonly Step[] = [
  {
    id: "miners",
    keys: "Press [S] twice for two miners",
    touch: "Tap Miner twice for two miners",
    kind: "miner",
    isDone: (p) => p.miners >= 2,
  },
  {
    id: "rock",
    keys: "Fly to a rock with ore in it. Your miners do the rest",
    touch: "Hold to fly to a rock with ore in it. Your miners do the rest",
    isDone: (p) => p.minersOut > 0,
  },
  {
    id: "hull",
    keys: "Press [Q], then [Click] beside your core to add hull",
    touch: "Tap Hull, then a cell beside your core",
    kind: "hull",
    isDone: (p) => p.parts > 0,
  },
  {
    id: "arms",
    keys: "Press [A] for a rammer, then [Click] an enemy to attack",
    touch: "Tap Rammer, then tap an enemy to attack",
    kind: "rammer",
    isDone: (p) => p.arms > 0,
  },
  {
    id: "jump",
    keys: "Hold [Space], aim, and let go to jump",
    touch: "Hold Jump, aim, and let go",
    isDone: (p) => p.jumped,
  },
];

/** Said once each, when they first matter. */
const LATER: readonly { id: "slow" | "hurt" | "dig" | "rich" | "ore" | "cores"; keys: string; touch: string; kind?: string }[] = [
  {
    id: "slow",
    keys: "Your ship is heavy. Add an engine with [Y] to speed up",
    touch: "Your ship is heavy. Add an Engine to speed up",
    kind: "engine",
  },
  {
    id: "hurt",
    keys: "Damaged parts need mending. A repair drone [G] does it, and takes jade to build",
    touch: "Damaged parts need mending. A Repair drone does it, and takes jade to build",
    kind: "repair",
  },
  {
    id: "dig",
    keys: "More ore lies inside big rocks. [Click] anywhere on one and your miners tunnel there",
    touch: "More ore lies inside big rocks. Tap anywhere on one and your miners tunnel there",
  },
  {
    id: "rich",
    keys: "Minerals to spare? Pick a part, then [Click] one you have to upgrade it, or drag across several",
    touch: "Minerals to spare? Pick a part, then tap one you have to upgrade it, or drag across several",
  },
  {
    id: "ore",
    keys: "Colored ore builds what gold can't: jade for mending, cobalt for shields, ruby for lasers, iron for cannons and gunners. Click some and your miners take it first",
    touch: "Colored ore builds what gold can't: jade for mending, cobalt for shields, ruby for lasers, iron for cannons and gunners. Tap some and your miners take it first",
  },
  {
    id: "cores",
    keys: "A broken core is aboard. Repaired, it also makes a family of your drones better, and cores of one type add up. Pick its type with [1] to [4]",
    touch: "A broken core is aboard. Repaired, it also makes a family of your drones better, and cores of one type add up. Pick its type below",
  },
];

/** How long a finished step stays up. */
export const DONE_MS = 1100;
/** How long a later tip stays, and the quiet after it. */
export const LATER_MS = 14_000;
export const QUIET_MS = 20_000;
const KEY = "openspace.tips";
/** Set by the coaching this replaces. */
const OLD_KEY = "openspace.onboarded";

export interface TipStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * A guided start, one step at a time, then a few tips when they first matter.
 * What was done stays done, across deaths and visits.
 */
export class Tips {
  private at = 0;
  private seen: string[] = [];
  private shown = -1;
  private doneAt = -Infinity;
  private later: { index: number; since: number } | null = null;
  private quietUntil = 0;

  constructor(
    private readonly touch: boolean,
    private readonly storage: TipStorage | null,
  ) {
    try {
      if (storage?.getItem(OLD_KEY) === "1") this.at = STEPS.length;
      const saved: unknown = JSON.parse(storage?.getItem(KEY) ?? "null");
      if (saved && typeof saved === "object") {
        if ("step" in saved && typeof saved.step === "number") this.at = Math.max(this.at, saved.step);
        if ("seen" in saved && Array.isArray(saved.seen)) this.seen = saved.seen.filter((s) => typeof s === "string");
      }
    } catch {
      // Storage blocked or garbled: start over.
    }
  }

  /** The tip to show now. `pilot` is null while there is nobody to coach:
   *  dead, or busy placing something. */
  next(pilot: PilotState | null, now: number): Tip | null {
    if (!pilot) return null;
    if (now - this.doneAt < DONE_MS) return this.stepTip(this.at - 1, true);
    const before = this.at;
    while (this.at < STEPS.length && STEPS[this.at]!.isDone(pilot)) {
      this.at++;
      // Only what the pilot was being asked for gets its moment.
      if (this.shown === this.at - 1) {
        this.doneAt = now;
        break;
      }
    }
    if (this.at !== before) {
      this.quietUntil = now + QUIET_MS;
      this.save();
    }
    if (now === this.doneAt) return this.stepTip(this.at - 1, true);
    if (this.at < STEPS.length) {
      this.shown = this.at;
      return this.stepTip(this.at, false);
    }
    return this.laterTip(pilot, now);
  }

  /** The pilot has had enough of this one, or of the whole guided start. */
  skip(now: number) {
    if (this.at < STEPS.length) this.at = STEPS.length;
    else if (this.later) this.endLater(now);
    this.doneAt = -Infinity;
    this.quietUntil = now + QUIET_MS;
    this.save();
  }

  private stepTip(index: number, done: boolean): Tip {
    const s = STEPS[index]!;
    return { id: s.id, text: this.touch ? s.touch : s.keys, kind: done ? undefined : s.kind, step: index + 1, steps: STEPS.length, done };
  }

  private laterTip(pilot: PilotState, now: number): Tip | null {
    if (this.later) {
      const tip = LATER[this.later.index]!;
      if (pilot[tip.id] && now - this.later.since < LATER_MS) return { id: tip.id, text: this.touch ? tip.touch : tip.keys, kind: tip.kind };
      this.endLater(now);
      return null;
    }
    if (now < this.quietUntil) return null;
    const index = LATER.findIndex((t) => pilot[t.id] && !this.seen.includes(t.id));
    if (index < 0) return null;
    this.later = { index, since: now };
    return this.laterTip(pilot, now);
  }

  private endLater(now: number) {
    this.seen.push(LATER[this.later!.index]!.id);
    this.later = null;
    this.quietUntil = now + QUIET_MS;
    this.save();
  }

  private save() {
    try {
      this.storage?.setItem(KEY, JSON.stringify({ step: this.at, seen: this.seen }));
    } catch {
      // Ignore: the tips just come back next session.
    }
  }
}
