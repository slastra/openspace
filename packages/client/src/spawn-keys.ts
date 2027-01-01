import { type Purse, UNIT_SPAWN_COOLDOWN_MS, dronePrice, fleetLevel, fleetPrice, isFleetKind, priceText, shortOf } from "@openspace/shared";
import { capitalized } from "./build-notes.js";
import { isTouch } from "./hud/device.js";
import { type BlockReason, hud } from "./hud/hudState.svelte.js";
import { refuse } from "./notices.js";
import type { World } from "./world.js";

/** Minimum gap between spawn-refused notices across repeated presses. */
const SPAWN_NOTICE_COOLDOWN_MS = 1500;

/** What the keys are for just now, which the build modes decide. */
interface Modes {
  readonly recycling: boolean;
  readonly leveling: boolean;
  cancel(): void;
}

/** The keys that buy drones. With Shift or while recycling they scrap one,
 *  and in the levels mode they buy the kind its next level. */
export function createSpawnKeys(w: World, modes: Modes) {
  const { input, net } = w;
  // Hold-to-spawn: bindings checked per frame in the ticker. Tapping fires
  // immediately (first frame the key goes down); holding repeats at the
  // server cooldown cadence so the message rate matches what the server
  // will accept — no point firing 60Hz worth of message just to be dropped.
  const SPAWN_BINDINGS: ReadonlyArray<readonly [string, string]> = [
    ["KeyA", "rammer"],
    ["KeyS", "miner"],
    ["KeyD", "gunner"],
    ["KeyF", "laser"],
    ["KeyG", "repair"],
    ["KeyH", "shielder"],
  ];
  /** Keys whose current press did something else, so holding them buys none. */
  const scrapKeys = new Set<string>();
  // Shift and its key scraps one, and so does the key alone while recycling.
  for (const [key, kind] of SPAWN_BINDINGS) {
    input.onKeyTap(key, () => {
      scrapKeys.delete(key);
      if (modes.leveling) {
        scrapKeys.add(key);
        const { local } = w;
        if (!local || local.hp <= 0) return;
        const refusal = levelRefusal(kind, local);
        if (refusal) return refuse(refusal);
        net.upgradeFleet(kind);
        // One at a time: they are dear, and the keys go back to buying drones.
        modes.cancel();
        return;
      }
      if (!modes.recycling && !input.isKeyDown("ShiftLeft") && !input.isKeyDown("ShiftRight")) return;
      scrapKeys.add(key);
      if (!w.local || w.local.hp <= 0) return;
      if (!hud.unitCounts[kind]) return refuse(`You have no ${kind} drones to scrap.`);
      net.scrapDrone(kind);
    });
  }
  const lastSpawnSentAt = new Map<string, number>();
  /** Spawn keys whose current press has already explained why it's refused. */
  const spawnNoticed = new Set<string>();
  let lastSpawnNoticeAt = -Infinity;

  return {
    tick(now: number) {
      // Held-key spawn: tap fires immediately (lastSent at 0); holding repeats
      // at server cooldown cadence so we don't flood with messages the server
      // would just drop.
      for (const [key, kind] of SPAWN_BINDINGS) {
        if (!input.isKeyDown(key)) {
          spawnNoticed.delete(key);
          continue;
        }
        if (scrapKeys.has(key)) continue;
        const last = lastSpawnSentAt.get(key) ?? 0;
        if (now - last < UNIT_SPAWN_COOLDOWN_MS) continue;
        const refusal = spawnRefusal(kind, hud.blocked[kind]);
        if (refusal) {
          // The card only dims for these; say why once per press, and not
          // again for a moment if the player keeps tapping.
          if (!spawnNoticed.has(key) && now - lastSpawnNoticeAt > SPAWN_NOTICE_COOLDOWN_MS) {
            refuse(refusal);
            lastSpawnNoticeAt = now;
          }
          spawnNoticed.add(key);
          lastSpawnSentAt.set(key, now);
          continue;
        }
        net.spawnUnit(kind);
        lastSpawnSentAt.set(key, now);
      }
    },
  };
}

/** Where the ore something is short of comes from. */
export const ORE_SOURCE = "Colored ore is in the bigger rocks.";

/** Why a kind's next level can't be bought, or "" when it can. */
export function levelRefusal(kind: string, purse: Purse & { fleet: number }): string {
  const name = capitalized(kind);
  if (!isFleetKind(kind)) return `${name} drones have no levels.`;
  const price = fleetPrice(purse.fleet, kind);
  if (!price) return `${name} drones are at the highest level.`;
  if (shortOf(purse, price) === null) return "";
  return `${name} level ${fleetLevel(purse.fleet, kind) + 1} costs ${priceText(price)}.`;
}

/** The on-screen explanation for a unit spawn the server would refuse for
 *  lack of supply or minerals, or "" when the spawn should just be sent. */
function spawnRefusal(kind: string, reason: BlockReason | undefined): string {
  if (reason === "supply") {
    return isTouch
      ? "Out of supply. Build Hull for more drones."
      : "Out of supply. Build Hull (Q) for more drones.";
  }
  const price = dronePrice(kind);
  const name = capitalized(kind);
  if (reason === "credits") return `Not enough minerals. ${name} costs ${priceText(price, true)}.`;
  if (reason === "ore") return `${name} costs ${priceText(price)}. ${ORE_SOURCE}`;
  return "";
}
