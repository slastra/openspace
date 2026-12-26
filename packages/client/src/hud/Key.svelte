<script lang="ts">
  // Icons from Lucide (lucide.dev), ISC license.
  const ICONS: Record<string, { name: string; key: boolean; paths: string[] }> = {
    Space: { name: "Space", key: true, paths: ["M22 17v1c0 .5-.5 1-1 1H3c-.5 0-1-.5-1-1v-1"] },
    Enter: { name: "Enter", key: true, paths: ["M20 4v7a4 4 0 0 1-4 4H4", "m9 10-5 5 5 5"] },
    Mouse: {
      name: "Mouse",
      key: false,
      paths: [
        "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z",
      ],
    },
    Wheel: {
      name: "Mouse wheel",
      key: false,
      paths: ["M12 2a7 7 0 0 1 7 7v6a7 7 0 0 1-14 0V9a7 7 0 0 1 7-7z", "M12 6v4"],
    },
    Click: {
      name: "Click",
      key: false,
      paths: ["M12 7.318V10", "M5 10v5a7 7 0 0 0 14 0V9c0-3.527-2.608-6.515-6-7", "M5 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
    },
    RightClick: {
      name: "Right-click",
      key: false,
      paths: ["M12 7.318V10", "M19 10v5a7 7 0 0 1-14 0V9c0-3.527 2.608-6.515 6-7", "M15 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
    },
  };

  /** What to press: a letter as printed on the key, or a name from ICONS.
   *  Its size comes from `--key`, set by whatever it sits in. */
  let { k }: { k: string } = $props();
  const icon = $derived(ICONS[k]);
</script>

{#snippet glyph(paths: string[])}
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {#each paths as d (d)}<path {d} />{/each}
  </svg>
{/snippet}

{#if icon && !icon.key}
  <span class="mouse" role="img" aria-label={icon.name}>{@render glyph(icon.paths)}</span>
{:else if icon}
  <kbd class="keycap" class:space={k === "Space"} aria-label={icon.name}>{@render glyph(icon.paths)}</kbd>
{:else}
  <kbd class="keycap">{k}</kbd>
{/if}
