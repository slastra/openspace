import {
  MODULE_KIND_META,
  SHIELD_REACH,
  gunHeading,
  hullDragFactor,
  hullWeight,
  isGun,
  isSaw,
  moduleLevel,
  modulePower,
  moduleRecycleRefund,
  moduleWorth,
  openField,
  withBuilt,
  type HullPart,
  type MassPart,
  upgradePrice,
  shortOf,
  type Purse,
  moduleOreRefund,
} from "@openspace/shared";
import type { Module } from "./entities/modules.js";
import { priceMarks } from "./price-marks.js";
import type { GunField } from "./render/modules.js";

/**
 * What the cursor says while building: prices, what a part would do to the
 * ship, and why a click wouldn't work. All of it from plain facts about the
 * hull, so none of it needs the game running.
 */

/** As much of a module as these need. */
export type BuiltPart = Pick<Module, "kind" | "gx" | "gy" | "level" | "finished" | "upgradesAt" | "hp" | "maxHp">;

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function costOf(kind: string): number {
  return MODULE_KIND_META[kind]?.cost ?? 0;
}

/** Top speed of a ship like this, in percent of a bare core's. */
export function speedPercent(hull: readonly MassPart[]): number {
  return Math.round(hullDragFactor(hullWeight(hull)) * 100);
}

/** How building these changes the ship's top speed, once they are done. */
export function speedNote(own: readonly BuiltPart[], next: readonly HullPart[]): string {
  const now = speedPercent(own);
  const then = speedPercent(withBuilt(own, next));
  return now === then ? "" : `Speed ${now}% → ${then}%`;
}

/** What a click on `m` with its own kind in hand would do, for the cursor.
 *  `busy`: nothing for now, and nothing is wrong. */
export function upgradeOffer(m: BuiltPart, purse: Purse): { ok: boolean; busy?: boolean; text: string } {
  if (!m.finished) return { ok: false, busy: true, text: "Building" };
  const next = moduleLevel(m) + 1;
  if (m.upgradesAt > 0) return { ok: false, busy: true, text: `Upgrading to level ${next}` };
  const price = upgradePrice(m);
  if (price === null) return { ok: false, text: "Highest level" };
  if (shortOf(purse, price) !== null) return { ok: false, text: `Level ${next} costs ${priceMarks(price)}` };
  const gain = modulePower({ kind: m.kind, level: next }) / modulePower(m);
  const what = { turret: "damage", cannon: "damage", saw: "damage", engine: "thrust", bay: "launches", medbay: "healing", shield: "shield", armor: "HP" }[m.kind] ?? "output";
  return { ok: true, text: `Level ${next} for ${priceMarks(price)} · +${Math.round((gain - 1) * 100)}% ${what}` };
}

/** How many parts the shield generator being placed would cover, the core
 *  included and the generator not. */
export function coverNote(own: readonly BuiltPart[], next: readonly HullPart[]): string {
  const s = next.at(-1);
  if (!s || !MODULE_KIND_META[s.kind]?.shieldCapacity) return "";
  const covered = [{ gx: 0, gy: 0 }, ...withBuilt(own, next)].filter(
    (m) => (m.gx !== s.gx || m.gy !== s.gy) && Math.hypot(m.gx - s.gx, m.gy - s.gy) <= SHIELD_REACH,
  );
  return `Shields ${covered.length} ${covered.length === 1 ? "part" : "parts"}`;
}

/** What recycling `m` would give back. A core just placed comes back as one. */
export function recycleNote(m: BuiltPart, hasCore: boolean): string {
  const ore = moduleOreRefund(m, m.hp / m.maxHp, !m.finished);
  const pays = `+${recycleValue(m)}${ore && ore.amount > 0 ? `, +${ore.amount} ${ore.ore}` : ""}`;
  if (m.kind !== "subcore" || m.finished) return pays;
  return hasCore ? `${pays}, core lost` : `${pays}, core back`;
}

/** What recycling `m` pays, as the server works it out. */
export function recycleValue(m: BuiltPart): number {
  const cost = moduleWorth(m);
  return m.finished ? moduleRecycleRefund(cost, m.hp / m.maxHp) : cost;
}


/** What each gun on the ship can hit, with `added` in place. */
export function gunFields(modules: readonly HullPart[], added: readonly HullPart[], picked?: HullPart): GunField[] {
  const hull = withBuilt(modules, added);
  return hull
    .filter((m) => isGun(MODULE_KIND_META[m.kind]))
    .map((m) => {
      const reach = MODULE_KIND_META[m.kind]?.bladeReach;
      const blade = reach ? { heading: gunHeading(m), reach } : undefined;
      return { gx: m.gx, gy: m.gy, open: openField(m, hull), bright: added.includes(m) || m === picked, blade };
    });
}

/** What to say of a cannon or saw with its own ship in the way. */
export function blockedNote(kind: string): string {
  return isSaw(kind) ? "Your ship is in its blade's way" : "Your ship blocks its shots";
}

/** Where a cannon points, by its facing. */
export const FACING_NAMES = ["ahead", "to the right", "behind you", "to the left"];

