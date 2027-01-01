<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import Pointer from "./Pointer.svelte";

  let p = $derived(hud.rockPointer);
</script>

{#if p}
  <Pointer angle={p.angle} color="var(--text)">Minerals · {p.distance.toLocaleString("en-US")}u</Pointer>
{/if}
