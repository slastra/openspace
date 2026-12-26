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

/**
 * Event broadcast from server to clients via Colyseus message channel
 * (NOT schema state — these are one-shot, transient, no persistence).
 * Drives the top-center toast feed and (for emotes) the world-space
 * bubble above the sender's ship.
 *
 * Discriminated union on `kind`. Add new event kinds here as features
 * land (killstreaks, etc.).
 */
export type GameEvent = KillEvent | EmoteEvent | ModuleKillEvent | CoreUsedEvent | HuntedEvent | BossEvent | LodeEvent;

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
}

/** Where the Dreadnought is. Sent to every pilot when it arrives and every
 *  couple of seconds while it lives, since it is mostly out of their view. */
export interface BossEvent {
  kind: "boss";
  name: string;
  color: string;
  x: number;
  y: number;
  /** Only the first report: worth announcing. */
  arrived: boolean;
}

/** How the mother lode stands. Sent to everyone every second while there is
 *  one, and at once when it changes hands. */
export interface LodeEvent {
  kind: "lode";
  phase: "coming" | "open" | "over";
  /** Only the first report: worth announcing. */
  fresh: boolean;
  x: number;
  y: number;
  /** Server time at which it starts paying. */
  opensAt: number;
  /** Minerals still in it. */
  left: number;
  /** Who is alone in the ring. Empty when nobody is. */
  holderId: string;
  holderName: string;
  holderColor: string;
  /** Rivals are in the ring together, so nobody is paid. */
  contested: boolean;
  /** Who has had the most out of it so far. */
  topName: string;
  topAmount: number;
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
