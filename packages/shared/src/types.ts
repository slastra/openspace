import type { CoreType } from "./cores.js";

/**
 * One tick of player intent. Everything that sets the ship's speed rides
 * on the input itself, so the server simulates each input with exactly the
 * parameters the client predicted it with (see `stepPlayer` and `stepJump`).
 */
export interface PlayerInput {
  seq: number;
  targetX: number;
  targetY: number;
  /** Space held: charging a jump, or about to once it has cooled down. */
  charge: boolean;
  /** Space let go this tick: jump. A charge that ends without this was
   *  canceled. */
  jump: boolean;
  /** Hull weight the client applied drag and turn rate with. The server
   *  floors it at the ship's recent weights, so claiming a lighter hull
   *  can't buy speed. */
  weight: number;
}

export interface SpawnUnitMessage {
  kind: string;
}

export interface BuildModuleMessage {
  kind: string;
  /** Cell on the ship's own grid (see hull.ts). */
  gx: number;
  gy: number;
  /** What a sub core is repaired into. */
  core?: CoreType;
  /** Which way a cannon points (gunHeading). */
  facing?: number;
}

/** Scrap one of your drones of this kind. */
export interface ScrapDroneMessage {
  kind: string;
}

/** Point a cannon to another side of the ship. */
export interface TurnGunMessage {
  id: string;
  facing: number;
}

/** Drop the broken core aboard onto this sub core. */
export interface UpgradeCoreMessage {
  id: string;
}

/** Pay for the next level of a module (upgradeCost). */
export interface UpgradeModuleMessage {
  id: string;
}

export interface RecycleModuleMessage {
  /** Schema id of the module being recycled. Server validates ownership. */
  id: string;
}

/**
 * Click-to-designate focus target. The id is either a combatant
 * (player/unit/module) or an asteroid; empty string clears focus.
 * Server validates ownership/team rules and writes through to
 * `Player.focusTargetId`, where unit AI overrides auto-acquire to pursue.
 */
export interface DesignateTargetMessage {
  targetId: string;
}

/** Which ore the miners are to take first: an index into ORES, 0 for none. */
export interface OreFirstMessage {
  ore: number;
}

/**
 * Event broadcast from server to clients via Colyseus message channel
 * (NOT schema state — these are one-shot, transient, no persistence).
 * Drives the top-center toast feed and (for emotes) the world-space
 * bubble above the sender's ship.
 *
 * Discriminated union on `kind`. Add new event kinds here as features
 * land (killstreaks, etc.).
 */
export type GameEvent = KillEvent | CoreBlastEvent | EmoteEvent | ModuleKillEvent | CoreUsedEvent | HuntedEvent | FuryEvent | ScoutEvent | ScrappedEvent | FleetLevelEvent | WantedEvent | BossEvent | ThreatEvent | StrikeEvent | DerelictEvent | AllyInvitedEvent | AllyNewsEvent | AllyWhereEvent;

export interface KillEvent {
  kind: "kill";
  /** Killer sessionId. Empty string when the kill is environmental
   *  (perimeter wall, asteroid impact) — client renders
   *  these as a dim "☠ {victim}" toast with no killer attribution. */
  killerId: string;
  killerName: string;
  killerColor: string;
  victimId: string;
  victimName: string;
  victimColor: string;
  /** Nobody did it: the ship flew into the edge of the arena. */
  byEdge?: boolean;
  /** The last knock was against a rock. */
  byRock?: boolean;
}

/** A core is about to go up, hurting everybody within `radius` who isn't on
 *  `ownerId`'s side. */
export interface CoreBlastEvent {
  kind: "core-blast";
  ownerId: string;
  x: number;
  y: number;
  radius: number;
  color: string;
  /** From now until it does; 0 for a placed core, which goes at once. */
  fuseMs: number;
}

export interface EmoteEvent {
  kind: "emote";
  senderId: string;
  senderName: string;
  senderColor: string;
  emote: EmoteKind;
}

/** Routed PRIVATELY to the player credited with destroying an enemy
 *  module, so their HUD can show the bounty they just earned. */
export interface ModuleKillEvent {
  kind: "module-kill";
  moduleKind: string;
  /** Owner of the destroyed module. */
  victimId: string;
  victimName: string;
  victimColor: string;
  /** Credits paid to the recipient. */
  reward: number;
  x: number;
  y: number;
}

/** Somebody used up a broken core to heal their ship. */
export interface CoreUsedEvent {
  kind: "core-used";
  playerId: string;
}

/** Routed PRIVATELY to a pilot who has just provoked a pirate, and again if
 *  it runs out of weapons and starts ramming. */
export interface HuntedEvent {
  kind: "hunted";
  name: string;
  color: string;
  ramming: boolean;
  /** Nobody provoked it: it wants the bounty on you. */
  bounty: boolean;
  /** A pack came for you on its own, and this many are in it. 0 otherwise. */
  pack: number;
  /** It is a boss, and called those `pack` pirates on you. */
  called: boolean;
  /** A Scout told that pack what your ship is weak against. */
  scouted: boolean;
}

/** Routed PRIVATELY to the pilot a Scout was sent to look at: it has come near,
 *  it got away with what it saw, or it was sunk first. */
export interface ScoutEvent {
  kind: "scout";
  phase: "here" | "away" | "sunk";
}

/** Routed PRIVATELY to those near a named boss that is half destroyed, and
 *  attacks faster from here on. */
export interface FuryEvent {
  kind: "fury";
  name: string;
  color: string;
}

/** A ship's cores of a type now add up to another level, so its drones of
 *  that family changed (fleet.ts). */
export interface FleetLevelEvent {
  kind: "fleet-level";
  playerId: string;
  core: string;
  level: number;
  was: number;
}

/** Routed PRIVATELY: a drone you asked to scrap is gone. */
export interface ScrappedEvent {
  kind: "scrapped";
  unitKind: string;
  /** Gold it gave back, and how much of its kind's ore. */
  refund: number;
  ore: number;
}

/** The bounty on the pilot who is far ahead. Sent to everyone when it starts
 *  and ends, and every few seconds in between with where they are by then. */
export interface WantedEvent {
  kind: "wanted";
  /** "on" is only the first report. "over": they fell back, left or crashed. */
  phase: "on" | "here" | "claimed" | "over";
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  /** Minerals for whoever destroys them. */
  reward: number;
  /** Who did, once claimed. */
  by: { id: string; name: string; color: string } | null;
}

/** Where the Dreadnought is. Sent to every pilot when it arrives and every
 *  couple of seconds while it lives, since it is mostly out of their view. */
export interface BossEvent {
  kind: "boss";
  name: string;
  color: string;
  x: number;
  y: number;
  /** How many it carries, which is its tier. */
  cores: number;
  /** Only the first report: worth announcing. */
  arrived: boolean;
  /** One of a kind, and not a Dreadnought. */
  named: boolean;
}

/** The threat level moved (server/src/threat.ts). Where it stands is in the
 *  state; this says why it changed. */
export interface ThreatEvent {
  kind: "threat";
  level: number;
  up: boolean;
  /** The boss that was sunk, or the pilot who lost their ship. */
  name: string;
}

/** A named boss is about to strike there (server/src/strikes.ts). */
export interface StrikeEvent {
  kind: "strike";
  ownerId: string;
  shape: "blast" | "beam";
  x: number;
  y: number;
  /** Of the blast, or half the beam's width. */
  radius: number;
  angle: number;
  length: number;
  fuseMs: number;
}

/** How the derelict stands. Sent to everyone every second while there is one,
 *  since it is mostly out of their view. */
export interface DerelictEvent {
  kind: "derelict";
  /** Over once somebody has broken its core. */
  phase: "here" | "over";
  /** Only the first report: worth announcing. */
  fresh: boolean;
  x: number;
  y: number;
  /** Minerals still aboard. */
  left: number;
}

/** Routed PRIVATELY to a pilot somebody wants to fly with. */
export interface AllyInvitedEvent {
  kind: "ally-invited";
  id: string;
  name: string;
  color: string;
  /** Server time it lapses. */
  until: number;
}

/** Routed PRIVATELY: something changed about your alliance, or came of an
 *  invitation. `id`, `name` and `color` are of the pilot it is about. */
export interface AllyNewsEvent {
  kind: "ally-news";
  /** "over": they left, and you were the last one. */
  news: "joined" | "left" | "over" | "declined" | "expired" | "full";
  id: string;
  name: string;
  color: string;
}

/** Routed PRIVATELY, a few times a second: where your allies are. */
export interface AllyWhereEvent {
  kind: "ally-where";
  allies: { id: string; x: number; y: number; hp: number; maxHp: number }[];
}

/** Ask another pilot to ally. */
export interface AllyInviteMessage {
  id: string;
}

/** Answer the pilot who asked. */
export interface AllyAnswerMessage {
  id: string;
  accept: boolean;
}

/** Outbound emote message from client to server. Server validates the
 *  enum, rate-limits to 1/sec/player, and broadcasts an EmoteEvent. */
export interface EmoteMessage {
  emote: EmoteKind;
}

/** Emote enum — the radial-menu choices. Keep this small + game-relevant
 *  so the wheel stays readable and policing isn't needed. */
export type EmoteKind =
  | "greet"
  | "help"
  | "attack"
  | "truce"
  | "thanks"
  | "love"
  | "laugh"
  | "cry"
  | "rip";

export const EMOTE_KINDS: readonly EmoteKind[] = [
  "greet",
  "help",
  "attack",
  "truce",
  "thanks",
  "love",
  "laugh",
  "cry",
  "rip",
] as const;

export function isKnownEmote(kind: string): kind is EmoteKind {
  return (EMOTE_KINDS as readonly string[]).includes(kind);
}

/** Minimum interval (ms) between emote sends per player. Server-enforced. */
export const EMOTE_COOLDOWN_MS = 1000;

/** Something a player would like to see: client sends "suggest" with this, and
 *  hears back "suggested" with whether it was kept. */
export interface SuggestMessage {
  text: string;
}
/** The longest one, in characters. */
export const SUGGESTION_MAX = 600;

/** What a client tells the server about itself, for the record of play
 *  (server `telemetry.ts`): who it is, how it is running, an error, or a
 *  pilot's "that looked wrong". */
export interface TelemetryMessage {
  what: "hello" | "perf" | "error" | "mark";
  data?: Record<string, number | string | boolean>;
}
