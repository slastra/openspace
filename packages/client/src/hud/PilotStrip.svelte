<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import { droneShares } from "./pilotStrip.js";
  import { parseHexColor } from "../render/colors.js";

  const parts = $derived(droneShares(hud.players));
  const css = (color: string) => `#${parseHexColor(color).toString(16).padStart(6, "0")}`;
</script>

<!-- Who has how much of all the drones out there. A plain rule without any. -->
<div class="pilots" class:none={parts.length === 0} aria-hidden="true">
  {#each parts as p (p.id)}
    <i style:flex-grow={p.fleet} style:background={css(p.color)}></i>
  {/each}
</div>

<style>
  .pilots {
    flex: 1;
    display: flex;
    gap: 1px;
    height: 3px;
  }
  .none {
    box-sizing: border-box;
    border-bottom: 1px solid var(--line);
  }
  i {
    flex: 1 1 0;
    transition: flex-grow 400ms ease-out;
  }
</style>
