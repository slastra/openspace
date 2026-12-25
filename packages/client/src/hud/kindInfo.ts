import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";

/** One-line role blurb plus a few stat chips for a build card tooltip. */
export interface KindInfo {
  blurb: string;
  stats: [label: string, value: string][];
}

const BLURBS: Record<string, string> = {
  hull: "Room for more drones, and the framework that joins other modules to your core. Lose it and whatever hangs from it is lost too.",
  armor: "Tough and heavy. Put it between your core and the enemy.",
  turret: "Fires a laser at the nearest enemy it can see. Your own ship blocks it, so mount it on the outside.",
  bay: "Launches drones, twice as fast as your core. Every bay adds to that, so more bays put your swarm out sooner.",
  medbay: "Heals your ship's modules and nearby drones. Docked drones heal faster too. Works slowly while the hull is under fire. Two per ship.",
  engine: "Carries weight, so a heavy ship flies and turns like a light one.",
  cannon: "Heavy shells straight ahead. Turn your ship to aim it, and keep the cells in front of it clear.",
  subcore: "A second center to build around, so your ship can outgrow its first circle. Whatever only it reaches breaks off if it dies. Four per ship.",
  rammer: "Cheap kamikaze. Launches at nearby enemies and explodes on contact.",
  miner: "Launches near asteroids and mines them for minerals. Ignores fights.",
  gunner: "Launches at enemies and circles them, firing shots that can be dodged.",
  laser: "Escort. Holds position around your ship in a fight and fires a long-range beam.",
  repair: "Launches when a module or drone is damaged and heals it with a beam.",
  shielder: "Escort. Shields your ship and drones around it during a fight.",
};

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function kindInfo(kind: string): KindInfo {
  const blurb = BLURBS[kind] ?? "";
  const u = UNIT_KIND_META[kind];
  if (u) {
    const stats: KindInfo["stats"] = [
      ["HP", fmt(u.maxHp)],
      ["Supply", fmt(u.supplyCost)],
      ["Speed", fmt(u.attackSpeed)],
    ];
    if (u.abilityDamage && u.abilityCooldownSeconds) {
      stats.push(["DPS", fmt(u.abilityDamage / u.abilityCooldownSeconds)]);
    }
    if (u.abilityRange) stats.push(["Range", fmt(u.abilityRange)]);
    if (u.explodeDamage) stats.push(["Blast", fmt(u.explodeDamage)]);
    if (u.miningDps) stats.push(["Mining/s", fmt(u.miningDps)]);
    if (u.repairHps) stats.push(["Heal/s", fmt(u.repairHps)]);
    if (u.shieldGrant) stats.push(["Shield", fmt(u.shieldGrant)]);
    return { blurb, stats };
  }
  const s = MODULE_KIND_META[kind];
  if (!s) return { blurb, stats: [] };
  const stats: KindInfo["stats"] = [["HP", fmt(s.hp)], s.weight < 0 ? ["Lifts", fmt(-s.weight)] : ["Weight", fmt(s.weight)]];
  if (s.supplyContribution) stats.push(["Supply", `+${s.supplyContribution}`]);
  if (s.launchIntervalMs) stats.push(["Launches/s", fmt(1000 / s.launchIntervalMs)]);
  if (s.abilityDamage && s.abilityCooldownSeconds) {
    stats.push(["DPS", fmt(s.abilityDamage / s.abilityCooldownSeconds)]);
  }
  if (s.abilityRange) stats.push(["Range", fmt(s.abilityRange)]);
  if (s.healHps) stats.push(["Heal/s", fmt(s.healHps)]);
  if (s.maxPerPlayer) stats.push(["Max", fmt(s.maxPerPlayer)]);
  return { blurb, stats };
}
