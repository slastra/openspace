/** Each pilot's part of the strip under the top bar: their share of all the
 *  drones in the arena, biggest first. Empty while nobody has any. */
export function droneShares(
  pilots: readonly { id: string; color: string; fleet: number }[],
): { id: string; color: string; fleet: number }[] {
  return pilots
    .filter((p) => p.fleet > 0)
    .map(({ id, color, fleet }) => ({ id, color, fleet }))
    .sort((a, b) => b.fleet - a.fleet || (a.id < b.id ? -1 : 1));
}
