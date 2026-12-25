<script lang="ts">
  import { hud } from "./hudState.svelte.js";

  let p = $derived(hud.wreckPointer);
</script>

<!-- Sits on a ring around the ship, in the direction of the pilot's wreck. -->
{#if p}
  <div class="pointer" style:--dx={Math.cos(p.angle)} style:--dy={Math.sin(p.angle)}>
    <svg viewBox="-8 -8 16 16" style:transform="rotate({p.angle}rad)" aria-hidden="true">
      <path d="M-5 -6 L7 0 L-5 6 L-2 0 Z" />
    </svg>
    <span class="text">Your wreck<br />{p.distance.toLocaleString("en-US")}u · {p.secondsLeft}s</span>
  </div>
{/if}

<style>
  .pointer {
    --ring: min(30vw, 27vh);
    position: absolute;
    left: calc(50% + var(--dx) * var(--ring));
    top: calc(50% + var(--dy) * var(--ring));
    width: 0;
    height: 0;
    pointer-events: none;
    color: var(--mineral);
  }
  svg {
    position: absolute;
    left: -9px;
    top: -9px;
    width: 18px;
    height: 18px;
    fill: currentColor;
  }
  .text {
    position: absolute;
    top: 14px;
    left: 0;
    transform: translateX(-50%);
    font-family: var(--font-num);
    font-size: 10px;
    line-height: 1.5;
    text-align: center;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
</style>
