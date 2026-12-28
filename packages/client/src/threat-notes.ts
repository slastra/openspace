import { AMBUSHERS_FROM, NAMED_BOSS_NAMES, PACKS_FROM, WARDENS_FROM, namedBossAt } from "@openspace/shared";

const BEST_KEY = "openspace.threat";

/** The highest threat level this browser has been part of. */
export function bestThreat(): number {
  try {
    const best = Number(localStorage.getItem(BEST_KEY));
    return Number.isInteger(best) && best > 1 ? best : 1;
  } catch {
    return 1; // Blocked: it starts over each time.
  }
}

export function saveBestThreat(level: number) {
  try {
    localStorage.setItem(BEST_KEY, String(level));
  } catch {
    // Blocked.
  }
}

/** What is new when the threat reaches this level. */
export function threatNote(level: number): string {
  const boss = namedBossAt(level);
  const news =
    level === PACKS_FROM
      ? "Pirates fly in packs now, and some will hunt you down"
      : level === AMBUSHERS_FROM
        ? "Ambushers jump at you from out of sight, and Scouts come to look at your ship"
        : level === WARDENS_FROM
          ? "Wardens shield their pack. Sink them first"
          : boss === null
            ? "Pirates are getting bigger"
            : "";
  const next = boss === null ? "" : `${NAMED_BOSS_NAMES[boss]} is on its way`;
  return [news, next].filter(Boolean).join(". ");
}
