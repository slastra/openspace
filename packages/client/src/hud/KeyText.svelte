<script lang="ts">
  import Key from "./Key.svelte";

  /** Words with keys in them: "Press [S] twice". See Key.svelte for names. */
  let { text }: { text: string } = $props();
  // Every other piece is what stood between brackets.
  const pieces = $derived(text.split(/\[(\w+)\]/));
</script>

{#each pieces as piece, i (i)}{#if i % 2}<Key k={piece} />{:else}{piece}{/if}{/each}
