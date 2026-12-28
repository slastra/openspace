/**
 * What the threat level brings and when: what the server goes by
 * (server/src/threat.ts) and the client tells pilots about.
 */

/** A named boss comes instead of the Dreadnought every this many levels. */
export const NAMED_EVERY = 3;
/** In the order they come, round and round. */
export const NAMED_BOSS_NAMES = ["Sunlance", "Hailmaker", "Broodmother"] as const;
/** From these levels on pirates come in packs, hunt pilots down unprovoked, */
export const PACKS_FROM = 3;
/** jump at them from out of sight, */
export const AMBUSHERS_FROM = 4;
/** send Scouts to size them up, */
export const SCOUTS_FROM = 4;
/** and bring one along that shields the rest. */
export const WARDENS_FROM = 5;

/** Which of the named bosses comes at this level, or null for a Dreadnought. */
export function namedBossAt(level: number): number | null {
  return level % NAMED_EVERY === 0 ? (level / NAMED_EVERY - 1) % NAMED_BOSS_NAMES.length : null;
}
