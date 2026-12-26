import type { HullCell } from "./hull.js";
import type { ModuleKindName } from "./modules.js";

/**
 * The derelict: a huge dead ship that turns up now and then. It is flown by
 * nobody and nothing on it works, but it is built from the same modules as any
 * other ship, so it is shot apart the same way. What comes off is salvage,
 * chunks that only miners can bring home (server/src/derelict.ts).
 */
export const DERELICT_ID_PREFIX = "derelict:";
export const DERELICT_NAME = "Derelict";
/** Old paint. */
export const DERELICT_COLOR = "#8a7f78";

export function isDerelict(id: string): boolean {
  return id.startsWith(DERELICT_ID_PREFIX);
}

/** Rows run port to starboard and columns stern to bow; the core sits where
 *  the `@` is, with armor all round it. The gaps are old damage. */
const PLAN = [
  "......AAAAHH...............",
  ".EHHHAHHHHHHAA.............",
  ".EHHHHHBBHHHHHAA...........",
  "..AHHH.BBH..HHHHHA.T.......",
  "EEAHHHHHHHHHHBBHHHHHAA.....",
  "EEHHBBHHHBBHAAAHHHHHHHHAA..",
  ".HHHBBHHHBBHA@AHHHHTHHHHHKK",
  "EEHHHHHHHBBHAAABHHHHHHHAA..",
  "EEAHHHHHHHHH..BBHHHHAA.....",
  "..AHH.HBBHHHHHHHHA.........",
  ".EHHHH.BBHHHHAA............",
  ".EHHHAHHHHHAA..............",
  "......AAHH.................",
];
const KEY: Record<string, ModuleKindName> = {
  H: "hull", A: "armor", T: "turret", B: "bay", E: "engine", K: "cannon",
};

export interface DerelictPart extends HullCell {
  kind: ModuleKindName;
}

/** Every part of it but the core. */
export const DERELICT_PARTS: readonly DerelictPart[] = (() => {
  const coreRow = PLAN.findIndex((row) => row.includes("@"));
  const coreCol = PLAN[coreRow]!.indexOf("@");
  return PLAN.flatMap((row, y) =>
    [...row].flatMap((mark, x) => {
      const kind = KEY[mark];
      return kind ? [{ kind, gx: x - coreCol, gy: y - coreRow }] : [];
    }),
  );
})();

/** Rust: its parts have this share of the HP they had when new. */
export const DERELICT_HP_SHARE = 0.5;
/** Breaking its core breaks up all that is left of it. */
export const DERELICT_CORE_HP = 3000;

/** Minerals in each part. The holds were full. */
export const DERELICT_CORE_MINERALS = 60;
const MINERALS: Partial<Record<ModuleKindName, number>> = { hull: 3, armor: 5, bay: 10, engine: 8, turret: 8, cannon: 8 };

export function derelictMinerals(kind: string): number {
  return MINERALS[kind as ModuleKindName] ?? 0;
}

/** All there is to be had from one. */
export const DERELICT_WORTH = DERELICT_PARTS.reduce((sum, p) => sum + derelictMinerals(p.kind), DERELICT_CORE_MINERALS);

/** Miners load salvage this much faster than they dig it out of rock. */
export const SALVAGE_LOADING = 2;
/** Size of a chunk of salvage. */
export const SALVAGE_RADIUS = 15;
