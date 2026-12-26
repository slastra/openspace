<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import Pointer from "./Pointer.svelte";

  let p = $derived(hud.lodePointer);
</script>

{#if p}
  <Pointer angle={p.angle} color="var(--mineral)">
    Mother lode · {p.distance.toLocaleString("en-US")}u<br />{p.status}
  </Pointer>
{/if}
