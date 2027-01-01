import { dronePrice, isGun, isPirate, MODULE_KIND_META, type ModuleKindName, moduleLevel, partPrice, type Price, type Purse, UNIT_KIND_META, FLEET_KINDS, fleetPrice, shortOf, upgradePrice } from "@openspace/shared";
import { speedPercent } from "./build-notes.js";
import type { Module } from "./entities/modules.js";
import type { LocalPlayer } from "./entities/players.js";
import { type BlockReason, hud, type LeaderboardEntry, SCORE_PER_KILL } from "./hud/hudState.svelte.js";
import type { NetClient } from "./net/client.js";
import type { PilotState } from "./onboarding.js";

/** Below this speed (percent of full) a tip suggests another engine, */
const SLOW_PERCENT = 70;
/** if one would add this much. It does little for a ship slowed by its mass. */
const WORTH_AN_ENGINE = 4;
/** A part this hurt is worth a word about repairs. */
const HURT_BELOW = 0.6;
/** Miners worth telling that they can tunnel. */
const DIGGERS = 3;
/** This many times an upgrade's price is minerals to spare. */
const RICH_TIMES = 3;

export function pilotState(
  local: LocalPlayer,
  hull: readonly Module[],
  owned: Record<string, number>,
  launched: Record<string, number>,
  nearBigRock: boolean,
  nearOreRock: boolean,
): PilotState {
  let parts = 0;
  let arms = 0;
  let hurt = false;
  let mends = (owned.repair ?? 0) > 0;
  let upgraded = false;
  let cheapest = Infinity;
  for (const m of hull) {
    if (m.kind !== "engine") parts++;
    if (isGun(MODULE_KIND_META[m.kind])) arms++;
    if (m.kind === "medbay") mends = true;
    if (m.finished && m.hp < m.maxHp * HURT_BELOW) hurt = true;
    if (moduleLevel(m) > 1) upgraded = true;
    // Only what the ore aboard would pay for counts.
    const price = upgradePrice(m);
    if (price && (!price.ore || local[price.ore] >= price.amount)) cheapest = Math.min(cheapest, price.gold);
  }
  for (const [kind, n] of Object.entries(owned)) {
    const meta = UNIT_KIND_META[kind];
    if (kind === "rammer" || meta?.abilityDamage) arms += n;
  }
  return {
    miners: owned.miner ?? 0,
    minersOut: launched.miner ?? 0,
    parts,
    arms,
    jumped: hud.jumpCooldown > 0,
    slow: hud.speed.percent < SLOW_PERCENT && speedPercent([...hull, { kind: "engine" }]) >= hud.speed.percent + WORTH_AN_ENGINE,
    hurt: hurt && !mends,
    dig: nearBigRock && (owned.miner ?? 0) >= DIGGERS,
    rich: !upgraded && local.credits >= cheapest * RICH_TIMES,
    ore: nearOreRock && !hud.oresKnown,
    levels: local.fleet === 0 && FLEET_KINDS.some((kind) => shortOf(local, fleetPrice(0, kind)!) === null),
  };
}

/**
 * Build the rank list from the server-broadcast leaderboard map. Counts are
 * authoritative on the server and survive AOI filtering — without that we'd
 * miss every unit a far-away player owns. Walk is O(players) per frame
 * (≤ MAX_PLAYERS_PER_ROOM), so re-allocating each frame is fine.
 */
export function pushLeaderboard(net: NetClient) {
  const board = net.getLeaderboard();
  const entries: LeaderboardEntry[] = board.filter((e) => !isPirate(e.id)).map((e) => ({
    id: e.id,
    name: e.name,
    color: e.color,
    fleet: e.unitCount,
    kills: e.kills,
    score: e.kills * SCORE_PER_KILL + e.unitCount,
    isLocal: e.id === net.sessionId,
    isDead: e.isDead,
    alliance: e.alliance,
  }));
  entries.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  // Replacing the array re-renders the list, so only do it on a change.
  const prev = hud.players;
  const same =
    prev.length === entries.length &&
    entries.every((e, i) => {
      const p = prev[i]!;
      return (
        p.id === e.id &&
        p.fleet === e.fleet &&
        p.kills === e.kills &&
        p.isDead === e.isDead &&
        p.alliance === e.alliance &&
        p.name === e.name &&
        p.color === e.color
      );
    });
  if (!same) hud.players = entries;
}

export function sameRecord<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  for (const k of ak) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Per-frame: push owned counts, affordability and stats into the HUD.
 */
export function pushHudUpdates(
  unitCounts: Record<string, number>,
  moduleCounts: Record<string, number>,
  totalUnits: number,
  local: LocalPlayer | null,
  placing: ModuleKindName | null,
) {
  const ownedByKind: Record<string, number> = { ...unitCounts, ...moduleCounts };

  const purse: Purse = local ?? { credits: 0, jade: 0, cobalt: 0, ruby: 0, iron: 0 };
  const supplyUsed = local?.supplyUsed ?? 0;
  const supplyCap = local?.supplyCap ?? 0;
  const blocked: Record<string, BlockReason> = {};
  const short = (price: Price): BlockReason | undefined => {
    const of = shortOf(purse, price);
    return of === null ? undefined : of === "gold" ? "credits" : "ore";
  };
  for (const [kind, meta] of Object.entries(UNIT_KIND_META)) {
    const reason = supplyUsed + meta.supplyCost > supplyCap ? "supply" : short(dronePrice(kind));
    if (reason) blocked[kind] = reason;
  }
  for (const [kind, meta] of Object.entries(MODULE_KIND_META)) {
    const full = meta.maxPerPlayer !== undefined && (moduleCounts[kind] ?? 0) >= meta.maxPerPlayer;
    const reason = full ? "limit" : short(partPrice(kind));
    if (reason) blocked[kind] = reason;
  }

  if (!sameRecord(hud.unitCounts, ownedByKind)) hud.unitCounts = ownedByKind;
  if (!sameRecord(hud.blocked, blocked)) hud.blocked = blocked;
  hud.placing = placing;
  hud.fleetSize = totalUnits;
  if (local) {
    hud.hp = local.hp;
    hud.maxHp = local.maxHp;
    hud.shield = local.shield;
    hud.maxShield = local.maxShield;
    hud.supplyUsed = local.supplyUsed;
    hud.supplyCap = local.supplyCap;
  }
}
