export interface Reward {
  x: number;
  y: number;
  amount: number;
}

/**
 * Rewards that came in together, as the sums to show: those within `within`
 * of each other are added up into one, at the place most of it came from.
 * A crash or a core's blast takes many parts at once, and their popups
 * would otherwise sit on top of each other.
 */
export function mergeRewards(rewards: readonly Reward[], within: number): (Reward & { count: number })[] {
  const sums: (Reward & { count: number })[] = [];
  for (const r of rewards) {
    const near = sums.find((s) => Math.hypot(s.x - r.x, s.y - r.y) <= within);
    if (!near) {
      sums.push({ ...r, count: 1 });
      continue;
    }
    const total = near.amount + r.amount;
    if (total > 0) {
      near.x = (near.x * near.amount + r.x * r.amount) / total;
      near.y = (near.y * near.amount + r.y * r.amount) / total;
    }
    near.amount = total;
    near.count++;
  }
  return sums;
}
