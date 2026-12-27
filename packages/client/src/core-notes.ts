import {
  CORE_TYPE_META,
  type CorePart,
  type CoreType,
  type HullCell,
  MODULE_KIND_META,
  type MassPart,
  coreBonus,
  hullDragFactor,
  hullWeight,
  isGun,
} from "@openspace/shared";

/** A module as far as these notes go. */
export type NotePart = HullCell & CorePart & MassPart;

/** What a core of this type gives at `level`, in a few words. */
export function coreEffect(type: CoreType, level: number): string {
  const percent = Math.round((CORE_TYPE_META[type].bonus[level - 1] ?? 0) * 100);
  switch (type) {
    case "bastion":
      return `${percent}% less damage`;
    case "fury":
      return `${percent}% faster guns`;
    case "rift":
      return `${percent}% lighter ship`;
    case "harvest":
      return `${percent}% more minerals`;
  }
}

/** The cells a new or upgraded core would do more for than what is there now.
 *  `after` is the ship with it. Empty for a type that works on the whole ship. */
export function coreCovers(type: CoreType, before: readonly NotePart[], after: readonly NotePart[]): HullCell[] {
  if (CORE_TYPE_META[type].scope === "ship") return [];
  const own = { gx: 0, gy: 0 };
  const helped = type === "fury" ? after.filter((m) => isGun(MODULE_KIND_META[m.kind])) : [own, ...after];
  return helped.filter((m) => coreBonus(after, type, m) > coreBonus(before, type, m)).map(({ gx, gy }) => ({ gx, gy }));
}

/** What placing or upgrading a core would do for this ship. `ok` is false when
 *  its bonus would go to waste; it can be done all the same. */
export function coreNote(
  type: CoreType,
  level: number,
  before: readonly NotePart[],
  after: readonly NotePart[],
): { ok: boolean; text: string } {
  const effect = coreEffect(type, level);
  if (CORE_TYPE_META[type].scope === "ship") {
    if (coreBonus(after, type) <= coreBonus(before, type)) return { ok: false, text: "Room to build, but no extra bonus" };
    if (type !== "rift") return { ok: true, text: effect };
    const speed = (hull: readonly NotePart[]) => Math.round(hullDragFactor(hullWeight(hull)) * 100);
    return { ok: true, text: `${effect} · Speed ${speed(before)}% → ${speed(after)}%` };
  }
  const n = coreCovers(type, before, after).length;
  if (n === 0) return { ok: false, text: type === "fury" ? "No guns in its circle yet" : "Nothing new in its circle" };
  if (type === "bastion") return { ok: true, text: `${effect} on ${n} ${n === 1 ? "part" : "parts"}` };
  return { ok: true, text: `${n} ${n === 1 ? "gun fires" : "guns fire"} ${effect.replace(" guns", "")}` };
}
