import type { CoreType } from "@openspace/shared";

/**
 * The vague.nvim palette as Pixi colors: the one source for canvas colors
 * that aren't a team tint. Mirrors the CSS tokens in hud/theme.css. Every hue
 * drawn is one of the scheme's (its sixteen terminal colors as Gogh lists
 * them, or one of the editor theme's own: mint, salmon, sand and its blue),
 * and art that is shaded, a nugget say, is shades of one of them.
 *
 * The world is monochrome (charcoal surfaces, gray ink); hue is reserved
 * for meaning: team, minerals, health, healing and danger. Shields take
 * the team color (see `shieldTint` in colors.ts).
 */
export const VAGUE = {
  /** Page and world background. */
  bg: 0x000000,
  /** Raised surfaces: module and panel fills. */
  surface: 0x1c1c24,
  /** Hairlines and minor grid. */
  line: 0x252530,
  /** Stronger hairlines, tracks, major grid. */
  visual: 0x333738,
  /** The HUD's ruled lines, where the canvas draws one (--line). */
  rule: 0x383838,
  /** Faint ink: labels, world border. */
  comment: 0x606079,
  /** Dim ink. */
  dim: 0x878787,
  /** Main ink. */
  fg: 0xcdcdcd,

  mint: 0xb4d4cf,
  salmon: 0xc48282,
  sand: 0xe8b589,
  lavender: 0xaeaed1,
  mauve: 0xbb9dbd,
  rose: 0xd8647e,
  amber: 0xf3be7c,
  blue: 0x7e98e8,
  /** The terminal blue, as Gogh has the scheme. */
  steel: 0x6e94b2,
  green: 0x7fa563,
} as const;

/** What each hue means on the canvas. */
export const INK = {
  /** Minerals and credits. */
  mineral: VAGUE.amber,
  mineralBright: 0xf5cb96,
  /** Healthy / hurt / critical meters. */
  ok: VAGUE.green,
  warn: VAGUE.amber,
  /** The scheme has one red, and ruby is it too. What keeps them apart is
   *  where each is used: see hud/theme.css. */
  danger: VAGUE.rose,
  heal: VAGUE.green,
  /** Weapon emitters and muzzles. */
  hot: VAGUE.rose,
  /** The stone of a rock where the light falls on it, and where it doesn't:
   *  what flies off one that is dug, blasted or scraped. */
  stone: 0x6a6a74,
  stoneShaded: 0x3a3a42,
} as const;

/** Each ore, as `oreIndex` numbers them: what it looks like, and where the
 *  light glints off it. Gold first. The rock shader (render/rocks.ts) and
 *  hud/theme.css have the same. */
export const ORE_INK: readonly { main: number; bright: number }[] = [
  { main: INK.mineral, bright: INK.mineralBright },
  { main: VAGUE.green, bright: 0xd2e0c8 },
  { main: VAGUE.steel, bright: 0xccdae4 },
  { main: VAGUE.rose, bright: 0xf1c9d2 },
  { main: VAGUE.mint, bright: 0xe5f0ee },
];

/** The color of an ore, gold for one that isn't known. */
export function oreInk(ore: number): { main: number; bright: number } {
  return ORE_INK[ore] ?? ORE_INK[0]!;
}

/** What each type of core glows. Mirrored in hud/CorePrompt.svelte. */
export const CORE_COLOR: Record<CoreType, number> = {
  bastion: VAGUE.lavender,
  fury: VAGUE.mauve,
  rift: VAGUE.mint,
  harvest: VAGUE.amber,
};

/** Typeface for text drawn on the canvas; matches the HUD's --font-ui. */
export const CANVAS_FONT = '"Martian Mono Variable", ui-monospace, Menlo, monospace';

/** HP meter color for a fill fraction in [0, 1]. */
export function meterColor(frac: number): number {
  return frac > 0.5 ? INK.ok : frac > 0.25 ? INK.warn : INK.danger;
}
