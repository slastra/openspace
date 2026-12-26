<script lang="ts">
  import { ICONS } from "./icons.js";

  /** What to press: a letter as printed on the key, or a name from ICONS (icons.ts).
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
