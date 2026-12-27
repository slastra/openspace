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

export interface PartKill {
  /** What the part was. */
  label: string;
  /** Whose it was: parts of one ship make one line. */
  victimId: string;
  victimName: string;
  victimColor: string;
  reward: number;
}

/** Parts destroyed together, as lines for the feed: one per ship they were
 *  shot off, with how many it was and what they paid in all. */
export function mergeKills(kills: readonly PartKill[]): (PartKill & { count: number })[] {
  const lines: (PartKill & { count: number })[] = [];
  for (const k of kills) {
    const same = lines.find((l) => l.victimId === k.victimId);
    if (same) {
      same.reward += k.reward;
      same.count++;
    } else lines.push({ ...k, count: 1 });
  }
  return lines;
}
