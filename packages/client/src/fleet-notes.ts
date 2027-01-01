import { type CoreType, coreFleetLevel, fleetKinds, fleetUpgrades, MAX_FLEET_LEVEL, nextUpgrade, tierNumeral, upgradeTier } from "@openspace/shared";

/** What the drones get from a ship's cores, in words. */

/** Several of a kind, as the notes name them. */
const MANY: Record<string, string> = {
  gunner: "gunners",
  laser: "lasers",
  shielder: "shielders",
  repair: "repair drones",
  rammer: "rammers",
  miner: "miners",
};
const ONE: Record<string, string> = {
  gunner: "Gunner",
  laser: "Laser",
  shielder: "Shielder",
  repair: "Repair",
  rammer: "Rammer",
  miner: "Miner",
};

/** The drones a type of core makes better: "gunners and lasers". */
export function familyText(type: CoreType): string {
  return fleetKinds(type)
    .map((kind) => MANY[kind] ?? kind)
    .join(" and ");
}

/** What the level after `level` brings each kind of a family:
 *  "Gunner: Rapid fire II · Laser: Hotter beam II". Empty at the top. */
export function levelGain(type: CoreType, level: number): string {
  return fleetKinds(type)
    .map((kind) => {
      const next = nextUpgrade(kind, level);
      return next ? `${ONE[kind] ?? kind}: ${next.name} ${tierNumeral(next.tier)}` : "";
    })
    .filter(Boolean)
    .join(" · ");
}

/** The same in as few letters as will do, for a button: "Gunners, lasers". */
export function familyBrief(type: CoreType): string {
  const names = fleetKinds(type).map((kind) => (kind === "repair" ? "repair" : (MANY[kind] ?? kind)));
  return capital(names.join(", "));
}

/** What a core would do for the drones of a ship whose levels are `fleet`,
 *  were it `levels` better, or gone with that many: "Gunners and lasers 2 → 3". */
export function familyStep(type: CoreType, fleet: number, levels = 1): string {
  const now = coreFleetLevel(fleet, type);
  const then = Math.max(0, Math.min(MAX_FLEET_LEVEL, now + levels));
  const name = familyText(type);
  const who = name.charAt(0).toUpperCase() + name.slice(1);
  return then === now ? `${who} at the top` : `${who} ${now} → ${then}`;
}

/** The news of a family's level changing, for the pilot whose drones they are. */
export function levelNews(type: CoreType, level: number, was: number): string {
  const who = familyText(type);
  if (level < was) return level > 0 ? `Your ${who} drop to level ${level}` : `Your ${who} lose their upgrades`;
  const gain = level === was + 1 ? levelGain(type, was) : "";
  return gain ? `${capital(who)} level ${level} · ${gain}` : `${capital(who)} are now level ${level}`;
}

/** The three upgrades of a kind at a level, one to a row of a card. */
export function upgradeRows(kind: string, level: number): { name: string; tier: string; stat: string; value: string; then: string; on: boolean }[] {
  const coming = level < MAX_FLEET_LEVEL ? level % 3 : -1;
  return fleetUpgrades(kind, level).map((u, slot) => ({
    name: u.name,
    tier: tierNumeral(upgradeTier(level, slot)),
    stat: u.stat,
    value: u.value,
    // What the next level makes of it, for the one that level raises.
    then: slot === coming && u.next !== null ? u.next : "",
    on: u.tier > 0,
  }));
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
