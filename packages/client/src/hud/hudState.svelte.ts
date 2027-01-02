import type { Channel, ChannelLevel } from "../audio.js";
import type { Tip } from "../onboarding.js";
import type { CoreType, BuildInfo, ModuleKindName } from "@openspace/shared";

/**
 * One row in the leaderboard panel. Pushed each frame from the game loop.
 */
export interface LeaderboardEntry {
  id: string;
  name: string;
  color: string;
  /** Live unit count. */
  fleet: number;
  kills: number;
  /** Leaderboard sort key: SCORE_PER_KILL per kill plus one per unit. */
  score: number;
  isLocal: boolean;
  isDead: boolean;
  /** Same for everyone in an alliance, "" for nobody. */
  alliance: string;
}

/** Somebody asks to ally. */
export interface AllyInvite {
  id: string;
  name: string;
  color: string;
  /** performance.now() at which it lapses. */
  until: number;
}

/** News of the pilot's alliance, shown large under the top bar: two ships
 *  joining up or parting is easy to miss among the kills. */
export interface TeamNote {
  /** The small heading over it. */
  label: string;
  /** The line itself: a name, in that pilot's color, and what goes around it. */
  before: string;
  name?: string;
  color?: string;
  after: string;
  /** Good news, an ending, or something being waited for. */
  tone: "good" | "over" | "wait";
  /** performance.now() when it went up, and how long it stays. */
  from: number;
  ms: number;
  /** A bar runs down with that time: a truce, or an answer awaited. */
  timed: boolean;
}

/** The way to an ally who is off screen. */
export interface AllyPointer {
  id: string;
  name: string;
  color: string;
  angle: number;
  distance: number;
}

/** One life, from spawn to death. */
export interface RunSummary {
  seconds: number;
  kills: number;
  /** Most the ship and its drones were worth at once, in minerals. */
  peak: number;
  /** This browser's best peak, this life included. */
  best: number;
  /** This life set it. */
  record: boolean;
}

/**
 * Reactive HUD state — the game loop pushes into this each frame, Svelte
 * components subscribe to whatever they need. Replaces the per-panel typed
 * setter interfaces (`StatsPanel`, `UnitHud`, etc.) — single source of truth
 * with built-in equality so unchanged values don't trigger downstream effects.
 *
 * Build icons (Pixi-snapshotted canvases) are non-reactive; they're set once
 * at startup and accessed directly.
 */
class HudState {
  /** Live owned-unit count for the local player. */
  fleetSize = $state(0);
  minerals = $state(0);
  /** The fine ores aboard, in `FINE_ORES` order, and whether the pilot has
   *  had any yet: until then there is nothing to show of them. */
  ores = $state<number[]>([0, 0, 0, 0]);
  oresKnown = $state(false);
  /** The ore the miners take first, as an index into ORES; 0 for none. */
  oreFirst = $state(0);
  /** Whether the map can show less of the arena, and more. */
  mapZoom = $state({ in: true, out: true });
  hp = $state(0);
  maxHp = $state(0);
  shield = $state(0);
  maxShield = $state(0);
  supplyUsed = $state(0);
  supplyCap = $state(0);
  /** Top speed as a share of a well-powered ship's, and whether it has no
   *  engine running. */
  speed = $state({ percent: 100, limping: false });
  /** How hard the pirates come by now, and the most this browser has seen. */
  threat = $state(1);
  bestThreat = $state(1);
  /** Jump cooldown left, 1 right after a jump down to 0 when ready. */
  jumpCooldown = $state(0);
  isDead = $state(false);
  /** Who killed the local ship most recently (empty for environmental
   *  deaths). Set from the kill event, read by the death overlay. */
  killedBy = $state<{ name: string; color: string } | null>(null);
  /** Credits the local ship carried when it died, i.e. what its wreck holds. */
  wreckCredits = $state(0);
  /** The fine ores in it, in `FINE_ORES` order. */
  wreckOres = $state<number[]>([0, 0, 0, 0]);
  /** Drones the ship had when it died, left circling the wreck. */
  wreckDrones = $state(0);
  /** How the life that just ended went. */
  lastRun = $state<RunSummary | null>(null);
  /** performance.now() at the moment of death, for the wreck countdown. */
  diedAt = $state(0);

  /** Disconnect / error notice text. Empty by default. */
  status = $state("");
  /** Transient-mode hint (e.g. "RECYCLE — click an owned module"). */
  modeHint = $state("");
  /** Compact screens only: the pilot list is open (toggled by the rank
   *  button in the status strip). Wide screens always show the list. */
  pilotsOpen = $state(false);
  /** How loud each channel is (mirrors sfx.level; M and N switch them off). */
  sound = $state<Record<Channel, ChannelLevel>>({ fx: { volume: 0, off: false }, music: { volume: 0, off: false } });
  /** What to do next, for a pilot who is new to it. */
  tip = $state<Tip | null>(null);
  /** The way to the nearest asteroid, while a tip asks for one. */
  rockPointer = $state<{ angle: number; distance: number } | null>(null);
  /** Dismisses the tip. Set by the game. */
  skipTip: () => void = () => {};

  /** Sorted leaderboard rows, replaced wholesale each frame. */
  players = $state<LeaderboardEntry[]>([]);

  /** Per-kind owned counts. Indexed by kind name (rammer/miner/...). */
  unitCounts = $state<Record<string, number>>({});

  /** Invitations to answer, oldest first. */
  invites = $state<AllyInvite[]>([]);
  /** Pilots asked who haven't answered, and when that lapses. */
  asked = $state<Record<string, number>>({});
  /** The latest news of the alliance, while it is up. */
  teamNote = $state<TeamNote | null>(null);
  allyPointers = $state<AllyPointer[]>([]);
  /** Core health of each ally, 0 to 1. */
  allyHealth = $state<Record<string, number>>({});
  /** What the pilot list can do about alliances. Set by the game. */
  ally: { invite: (id: string) => void; leave: () => void } = { invite: () => {}, leave: () => {} };

  /** Points at the pilot's own wreck while it is off screen. */
  wreckPointer = $state<WreckPointer | null>(null);
  /** The way to the derelict while it is off screen. */
  derelictPointer = $state<DerelictPointer | null>(null);

  /** Of those, the drones outside the ship right now. */
  launchedCounts = $state<Record<string, number>>({});

  /** Per-kind reason the build card is disabled, or absent when it can
   *  be built/spawned right now. */
  blocked = $state<Record<string, BlockReason>>({});

  /** Active build mode: module kind being placed, or null. */
  placing = $state<ModuleKindName | null>(null);

  /** Build-card art keyed by kind. Set once at startup from the Pixi extracts. */
  buildIcons: Map<string, HTMLCanvasElement> = new Map();

  /** Mineral counter pulse — bumped on increase to drive a CSS animation. */
  mineralBumpToken = $state(0);
  private lastMinerals = 0;

  setOres(ores: number[]) {
    this.ores = ores;
    if (ores.some((n) => n > 0)) this.oresKnown = true;
  }

  setMinerals(value: number) {
    if (value > this.lastMinerals) this.mineralBumpToken++;
    this.lastMinerals = value;
    this.minerals = value;
  }

  /** Debug metrics — null when F1 overlay is off. Pushed each frame from
   *  the game loop when the overlay is enabled. */
  debug = $state<DebugMetrics | null>(null);

  /** Top-center event feed entries (kills, emotes, bounties). Each
   *  entry has a `pushedAt` so the Svelte feed can fade out on TTL.
   *  Bounded — pushEvent drops the oldest when over MAX_FEED_ENTRIES. */
  events = $state<FeedEntry[]>([]);

  /** Radial-menu open state. Non-null while right-click is held —
   *  RadialEmoteMenu component renders + tracks pointer to pick wedge,
   *  fires onEmote on release if past dead zone. Cleared by the
   *  component itself on pointerup. */
  emoteMenu = $state<{ x: number; y: number; tap?: boolean } | null>(null);
  /** Placement or recycle mode active (drives the touch Cancel button). */
  inMode = $state(false);
  /** The levels the pilot's cores give their drones, packed (`fleetLevel`). */
  fleet = $state(0);
  /** There is a cannon to turn, on the ship or in hand. */
  canTurn = $state(false);

  /** Connection lifecycle, drives ReconnectOverlay:
   *  - "connected": normal play, overlay hidden
   *  - "reconnecting": ws closed, polling /build-info to detect server return
   *  - "update-available": server is back with a different SHA — show
   *    update modal with notes + countdown to refresh */
  connectionState = $state<"connected" | "reconnecting" | "update-available">("connected");
  /** The server's BuildInfo at the moment we detected a redeploy.
   *  Populated only when `connectionState === "update-available"`. */
  serverBuildInfo = $state<BuildInfo | null>(null);

  /** Who has a bounty on them, and what it pays by now. */
  wanted = $state<{ id: string; reward: number } | null>(null);

  /** What the broken core aboard can be used for, or null without one. */
  core = $state<CoreUses | null>(null);
  /** The type being placed, or whether a core to upgrade is being picked. */
  coreMode = $state<CoreType | "upgrade" | null>(null);

  pushFeedEntry(entry: FeedEntryInput) {
    // Cast keeps the discriminated union intact — Omit on the union
    // distributes oddly and TypeScript loses the kind narrowing.
    // The feed tells entries apart by their time, and two can come in at once.
    const pushedAt = Math.max(performance.now(), (this.events[0]?.pushedAt ?? 0) + 0.01);
    const next = { ...entry, pushedAt } as FeedEntry;
    const about = next.kind === "notice" ? next.about : undefined;
    const kept = about ? this.events.filter((e) => e.kind !== "notice" || e.about !== about) : this.events;
    // Reassign (not mutate) so $state diffs properly.
    const arr = [next, ...kept];
    if (arr.length > MAX_FEED_ENTRIES) arr.length = MAX_FEED_ENTRIES;
    this.events = arr;
  }

  /** Drop expired entries. Called from the game ticker each frame. */
  pruneFeed(now: number) {
    if (this.events.length === 0) return;
    const cutoff = now - FEED_TTL_MS;
    let firstExpired = -1;
    for (let i = 0; i < this.events.length; i++) {
      if (this.events[i]!.pushedAt < cutoff) {
        firstExpired = i;
        break;
      }
    }
    if (firstExpired >= 0) {
      this.events = this.events.slice(0, firstExpired);
    }
  }
}

/** How long a toast stays in the feed (ms). 5s is the standard MOBA
 *  kill-feed lifetime — enough to read at a glance, short enough that
 *  a busy fight doesn't block the screen. */
export const FEED_TTL_MS = 5000;
/** Max simultaneous toasts before oldest gets pushed off. */
export const MAX_FEED_ENTRIES = 6;

export type FeedEntry =
  | KillFeedEntry
  | EmoteFeedEntry
  | BountyFeedEntry
  | HuntedFeedEntry
  | BossFeedEntry
  | WantedFeedEntry
  | ThreatFeedEntry
  | NoticeFeedEntry;

/** Input shape for `pushFeedEntry` — same union but without the
 *  `pushedAt` timestamp (the method stamps it). */
export type FeedEntryInput =
  | Omit<KillFeedEntry, "pushedAt">
  | Omit<EmoteFeedEntry, "pushedAt">
  | Omit<BountyFeedEntry, "pushedAt">
  | Omit<HuntedFeedEntry, "pushedAt">
  | Omit<BossFeedEntry, "pushedAt">
  | Omit<WantedFeedEntry, "pushedAt">
  | Omit<ThreatFeedEntry, "pushedAt">
  | Omit<NoticeFeedEntry, "pushedAt">;

export interface KillFeedEntry {
  kind: "kill";
  /** Empty when the death was environmental — feed renders dimmed. */
  killerName: string;
  killerColor: string;
  victimName: string;
  victimColor: string;
  /** Nobody did it: they flew into the edge of the arena, or into a rock. */
  byEdge?: boolean;
  byRock?: boolean;
  /** True when YOU were the killer or the victim — feed highlights. */
  involvesLocal: boolean;
  pushedAt: number;
}

export interface EmoteFeedEntry {
  kind: "emote";
  senderName: string;
  senderColor: string;
  emote: string;
  /** From an ally: it is meant for this pilot. */
  mate?: boolean;
  pushedAt: number;
}

/** You destroyed an enemy module and were paid for it. */
export interface BountyFeedEntry {
  kind: "bounty";
  /** Display name of the destroyed module's kind. */
  moduleLabel: string;
  /** How many parts it was, when several went together. */
  count?: number;
  victimName: string;
  victimColor: string;
  reward: number;
  pushedAt: number;
}

/** A pirate has picked you as its prey. */
export interface HuntedFeedEntry {
  kind: "hunted";
  name: string;
  color: string;
  /** Out of weapons, and coming to ram. */
  ramming: boolean;
  /** It wants the bounty on you. */
  bounty: boolean;
  /** How many came for you on their own, 0 when you started it. */
  pack: number;
  /** A boss called them on you. */
  called: boolean;
  /** A Scout told them what to bring. */
  scouted: boolean;
  pushedAt: number;
}

/** The Dreadnought has arrived; the map shows where. */
export interface BossFeedEntry {
  kind: "boss";
  name: string;
  color: string;
  cores: number;
  /** Not a Dreadnought but one of a kind. */
  named: boolean;
  pushedAt: number;
}

/** The threat level moved. */
export interface ThreatFeedEntry {
  kind: "threat";
  level: number;
  up: boolean;
  /** The boss that was sunk, or the pilot who lost their ship. */
  name: string;
  /** What is new at this level. */
  note: string;
  pushedAt: number;
}

/** The bounty on the pilot who leads has started or ended. */
export interface WantedFeedEntry {
  kind: "wanted";
  phase: "on" | "claimed" | "over";
  /** It is on you. */
  own: boolean;
  name: string;
  color: string;
  reward: number;
  by: { name: string; color: string } | null;
  pushedAt: number;
}

/** A local, one-line explanation (e.g. why a spawn was refused). */
export interface NoticeFeedEntry {
  kind: "notice";
  text: string;
  /** Good news rather than a warning. */
  good?: boolean;
  /** What it is about: a later notice about the same takes its place. */
  about?: string;
  pushedAt: number;
}

/** F1 debug panel data. All non-counter fields are smoothed over a rolling
 *  window so single-frame outliers don't make the readouts unreadable. */
export interface DebugMetrics {
  fps: number;
  frameDtMeanMs: number;
  frameDtP99Ms: number;
  snapshotIntervalMeanMs: number;
  snapshotIntervalP99Ms: number;
  snapshotsPerSec: number;
  serverOffsetMs: number;
  rttSpreadMs: number;
  interpDelayMs: number;
  reconcileDriftU: number;
  predictionErrorU: number;
  pendingInputs: number;
  units: number;
  asteroids: number;
  projectiles: number;
  players: number;
}

/** A ship kill is worth this many units on the leaderboard. */
export const SCORE_PER_KILL = 10;

export interface WreckPointer {
  /** Direction from the ship, radians. */
  angle: number;
  /** World units, rounded. */
  distance: number;
  secondsLeft: number;
}

export interface DerelictPointer {
  /** Direction from the ship, radians. */
  angle: number;
  /** World units, rounded. */
  distance: number;
  /** What is left of it, and for how long. */
  status: string;
}

export interface CoreUses {
  /** Why it can't be placed, if it can't. */
  place: "ok" | "credits" | "limit";
  /** Minerals missing to repair it. */
  short: number;
  /** Sub cores aboard. */
  placed: number;
  /** Sub cores that can still go up a level. When it is just one, what the
   *  next level gives. */
  upgradable: number;
  upgrade: string;
  /** The type of that one, "" with none or several. */
  raises: string;
  /** Types for the whole ship that are aboard already: another adds nothing. */
  spare: CoreType[];
  /** HP it would mend if used up now. */
  mends: number;
}

/** Why a build card is greyed out. */
/** Why a card can't be bought: "ore" is short of the ore its kind takes. */
export type BlockReason = "limit" | "supply" | "credits" | "ore";

export const hud = new HudState();
