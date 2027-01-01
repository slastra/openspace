import { CREDITS_PER_ASTEROID_HP, ENGINE_CARRIES, MODULE_KIND_META, UNIT_KIND_META, droneStats, oreFor } from "@openspace/shared";

/** One-line role blurb plus a few stat chips for a build card tooltip. */
export interface KindInfo {
  blurb: string;
  stats: [label: string, value: string][];
}

const BLURBS: Record<string, string> = {
  hull: "Room for more drones, and the framework that joins other modules to your core. Lose it and whatever hangs from it is lost too.",
  armor: "Tough and heavy. Put it between your core and the enemy.",
  turret: "Fires a laser at the nearest enemy it can see. It fires over your own ship, but not over armor or other guns.",
  bay: "Launches drones, twice as fast as your core. Every bay adds to that, so more bays put your swarm out sooner.",
  medbay: "Heals your ship's modules, which costs minerals, and nearby drones, which doesn't. Works slowly while the hull is under fire. Two per ship.",
  shield: "Shields itself and the eight cells around it. Refills for free a few seconds after the last hit. Two over the same part don't add up.",
  engine: "Moves your ship. A bigger ship needs more of them, and a hurt one pushes less. With none left you limp, and can't jump.",
  cannon: "Heavy shells in one direction, any side of the ship you like. Turn your ship to aim it, and keep the cells in front of it clear.",
  saw: "A blade out of one side of your ship, any side you like. It cuts the enemy part you press it against, bubble or not, and shreds drones that fly into it. Flying it into something doesn't hurt it, a jump does. Keep the cell in front of it empty.",
  rammer: "Cheap kamikaze. Launches at nearby enemies and explodes on contact.",
  miner: "Digs ore out of nearby rocks, one miner to a block, and flies back to a bay or your core to unload. Shot down, it drops what it carries. Click a big rock to have it tunneled.",
  gunner: "Launches at enemies and circles them, firing shots that can be dodged.",
  laser: "Escort. Holds position around your ship in a fight and fires a long-range beam.",
  repair: "Heals damaged modules and drones, and helps build new parts and upgrades. The more of them, the faster. Mending modules costs minerals.",
  shielder: "Escort. Carries a bubble that takes the hits on everything of yours inside it. Drained, it bursts and comes back a few seconds later. More of them over the same spot last longer.",
};

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const titled = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** `level`: for a drone, what the ship's cores have made of its kind (fleet.ts). */
export function kindInfo(kind: string, level = 0): KindInfo {
  const blurb = BLURBS[kind] ?? "";
  const u = UNIT_KIND_META[kind];
  if (u) {
    const now = droneStats(kind, level);
    const stats: KindInfo["stats"] = [
      ["HP", fmt(now.maxHp)],
      ["Supply", fmt(u.supplyCost)],
      ["Speed", fmt(Math.round(now.speed))],
    ];
    if (now.damage && now.cooldown) stats.push(["DPS", fmt(Math.round((now.damage / now.cooldown) * 10) / 10)]);
    if (now.range) stats.push(["Range", fmt(Math.round(now.range))]);
    if (now.blastDamage) stats.push(["Blast", fmt(now.blastDamage)]);
    if (u.miningDps) stats.push(["Minerals/s", fmt(u.miningDps * CREDITS_PER_ASTEROID_HP)]);
    if (now.cargo) stats.push(["Carries", fmt(now.cargo)]);
    if (now.repairHps) stats.push(["Heal/s", fmt(now.repairHps)]);
    if (u.shieldRange) stats.push(["Bubble", fmt(now.maxShield)], ["Reach", fmt(Math.round(now.bubbleRange))]);
    const ore = oreFor(kind);
    if (ore) stats.push(["Ore", titled(ore)]);
    return { blurb: `${blurb} Shift and its key scraps one for up to half its cost.`, stats };
  }
  const s = MODULE_KIND_META[kind];
  if (!s) return { blurb, stats: [] };
  const stats: KindInfo["stats"] = [["HP", fmt(s.hp)], ["Weight", fmt(s.weight)]];
  if (kind === "engine") stats.push(["Carries", fmt(ENGINE_CARRIES)]);
  if (s.supplyContribution) stats.push(["Supply", `+${s.supplyContribution}`]);
  if (s.launchIntervalMs) stats.push(["Launches/s", fmt(1000 / s.launchIntervalMs)]);
  if (s.abilityDamage && s.abilityCooldownSeconds) {
    stats.push(["DPS", fmt(s.abilityDamage / s.abilityCooldownSeconds)]);
  }
  if (s.abilityRange) stats.push(["Range", fmt(s.abilityRange)]);
  if (s.healHps) stats.push(["Heal/s", fmt(s.healHps)]);
  if (s.shieldCapacity) stats.push(["Shield", fmt(s.shieldCapacity)]);
  if (s.maxPerPlayer) stats.push(["Max", fmt(s.maxPerPlayer)]);
  const ore = oreFor(kind);
  if (ore) stats.push(["Ore", titled(ore)]);
  return { blurb: s.upgradable ? `${blurb} Click one you have to upgrade it.` : blurb, stats };
}
