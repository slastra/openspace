/**
 * Convert a CSS-style hex string ("#4ade80" or "4ade80") to a Pixi numeric color.
 * Returns 0xffffff on parse failure.
 */
export function parseHexColor(hex: string): number {
  const cleaned = hex.startsWith("#") ? hex.slice(1) : hex;
  return parseInt(cleaned, 16) || 0xffffff;
}

/** Mix `color` toward white by `amount` ∈ [0,1]. */
export function lighten(color: number, amount: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const lr = Math.round(r + (255 - r) * amount);
  const lg = Math.round(g + (255 - g) * amount);
  const lb = Math.round(b + (255 - b) * amount);
  return (lr << 16) | (lg << 8) | lb;
}

/**
 * A team color as its shields show it: pale enough to stand apart from
 * the hull, which is drawn in the plain team color, and from the HP bar.
 * Matches `--shield` in hud/StatsPanel.svelte.
 */
export function shieldTint(color: number): number {
  return lighten(color, 0.45);
}

/** Blend `a` toward `b` by `amount` ∈ [0,1]. */
export function mix(a: number, b: number, amount: number): number {
  let out = 0;
  for (const shift of [16, 8, 0]) {
    const from = (a >> shift) & 0xff;
    out |= Math.round(from + (((b >> shift) & 0xff) - from) * amount) << shift;
  }
  return out;
}
