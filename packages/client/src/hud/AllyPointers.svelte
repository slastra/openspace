<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import Pointer from "./Pointer.svelte";
</script>

{#each hud.allyPointers as p (p.id)}
  <Pointer angle={p.angle} color={p.color}>{p.name}<br />{p.distance.toLocaleString("en-US")}u</Pointer>
{/each}
