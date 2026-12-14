/**
 * The HUD's breakpoints, written once. Stylesheets name them with CSS
 * custom-media syntax, `@media (--narrow) { ... }`, and the build swaps in
 * the query from this table (see the PostCSS step in vite.config.ts).
 * Scripts read the same strings through `matchMedia(MEDIA.touch)`.
 */

/** Phone width: narrower than this and the desktop panels no longer fit. */
const SLIM_MAX_PX = 719;
/** Phone-on-its-side height. */
const SHORT_MAX_PX = 500;
/** Below this width the dock and the minimap can't share the bottom edge. */
const CROWDED_MAX_PX = 1080;

const slim = `(max-width: ${SLIM_MAX_PX}px)`;
const short = `(max-height: ${SHORT_MAX_PX}px)`;

export const MEDIA = {
  /** Phone width, either way up. */
  slim,
  /** Landscape phone: too short for stacked panels. Wins over `narrow`. */
  short,
  /** Portrait phone: phone width and tall enough to stack. */
  narrow: `${slim} and (min-height: ${SHORT_MAX_PX + 1}px)`,
  /** Either phone layout. A list, so it can't be combined with `and`. */
  compact: `${slim}, ${short}`,
  /** Too narrow for the minimap beside the dock. */
  crowded: `(max-width: ${CROWDED_MAX_PX}px)`,
  /** Touch-first device (phone or tablet): no hover, coarse pointer. */
  touch: "(hover: none) and (pointer: coarse)",
} as const;

export type MediaName = keyof typeof MEDIA;

function isMediaName(name: string): name is MediaName {
  return Object.hasOwn(MEDIA, name);
}

/**
 * Replace each `(--name)` in a media query with the query it stands for.
 * Throws on an unknown name, so a typo fails the build instead of quietly
 * never matching.
 */
export function expandMedia(params: string): string {
  return params.replace(/\(--([a-z][a-z-]*)\)/g, (token, name: string) => {
    if (!isMediaName(name)) {
      throw new Error(`Unknown breakpoint ${token}. Known: ${Object.keys(MEDIA).join(", ")}`);
    }
    const query = MEDIA[name];
    if (query.includes(",") && params.trim() !== token) {
      throw new Error(`${token} is a list of queries, so it can only be used on its own`);
    }
    return query;
  });
}
