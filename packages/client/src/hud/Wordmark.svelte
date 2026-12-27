<script lang="ts">
  /**
   * The name of the game, drawn like the rest of the grid: one thin line and
   * square corners. The line keeps its width when the word is scaled down.
   */
  interface Props {
    /** Width and height of a letter, and the space between two, in px. */
    size: number;
    gap: number;
    line: number;
  }
  let { size, gap, line }: Props = $props();

  const WORD = "openspace";
  /** Letters from here on are bright: "open" recedes, "space" carries the name. */
  const SPACE_AT = 4;

  /** Centers of the lines: a letter's box, its middle, and the foot of a p. */
  let far = $derived(size - line);
  let mid = $derived(Math.round(far / 2));
  let foot = $derived(far + Math.round(size * 0.45));
  let width = $derived(WORD.length * size + (WORD.length - 1) * gap);

  let letters = $derived<Record<string, string>>({
    o: `M0 0H${far}V${far}H0Z`,
    p: `M0 ${foot}V0H${far}V${far}H0`,
    e: `M${far} ${far}H0V0H${far}V${mid}H0`,
    n: `M0 ${far}V0H${far}V${far}`,
    s: `M${far} 0H0V${mid}H${far}V${far}H0`,
    a: `M0 0H${far}V${far}H0V${mid}H${far}`,
    c: `M${far} 0H0V${far}H${far}`,
  });
</script>

<svg viewBox="0 0 {width} {foot + line}" {width} height={foot + line} role="img" aria-label="openspace" stroke-width={line} style:--descent="{foot - far}px">
  {#each WORD as letter, i (i)}
    <path class:bright={i >= SPACE_AT} d={letters[letter]} transform="translate({i * (size + gap) + line / 2} {line / 2})" />
  {/each}
</svg>

<style>
  svg {
    display: block;
    max-width: 100%;
    height: auto;
    overflow: visible;
    fill: none;
    stroke-linecap: square;
  }
  path {
    stroke: var(--text-dim);
    vector-effect: non-scaling-stroke;
  }
  .bright {
    stroke: var(--text-strong);
  }
</style>
