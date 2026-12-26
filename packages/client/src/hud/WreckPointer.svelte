<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import Pointer from "./Pointer.svelte";

  let p = $derived(hud.wreckPointer);
</script>

{#if p}
  <Pointer angle={p.angle} color="var(--mineral)">
    Your wreck<br />{p.distance.toLocaleString("en-US")}u · {p.secondsLeft}s
  </Pointer>
{/if}
