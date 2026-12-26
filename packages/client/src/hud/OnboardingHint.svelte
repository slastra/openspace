<script lang="ts">
  import KeyText from "./KeyText.svelte";
  import { hud } from "./hudState.svelte.js";
</script>

{#if hud.hint}
  {#key hud.hint}
    <div class="hint">
      <span class="dot"></span>
      <span class="words"><KeyText text={hud.hint} /></span>
    </div>
  {/key}
{/if}

<style>
  .hint {
    position: absolute;
    left: 50%;
    bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 12px);
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    width: max-content;
    max-width: min(560px, calc(100vw - 2 * var(--gutter-x)));
    box-sizing: border-box;
    padding: 9px 16px;
    background: var(--panel-bg);
    border: 1px solid var(--line-strong);
    border-radius: var(--panel-radius);
    box-shadow: var(--panel-shadow);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 400;
    color: var(--text-strong);
    pointer-events: none;
    user-select: none;
    animation: hint-in 260ms ease-out;
  }
  .dot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    animation: blink 1.4s ease-in-out infinite;
  }
  @keyframes hint-in {
    from {
      opacity: 0;
      transform: translate(-50%, 6px);
    }
  }
  @keyframes blink {
    50% {
      opacity: 0.35;
    }
  }
  @media (--compact) {
    .hint {
      font-size: 11px;
      padding: 7px 12px;
    }
  }
  /* Portrait: sit above the row of action buttons over the dock. */
  @media (--narrow) {
    .hint {
      bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 8px + var(--action-rail-h));
    }
  }
  /* Landscape: stay between the thumbs. */
  @media (--short) {
    .hint {
      max-width: min(560px, calc(100vw - 2 * var(--gutter-x) - 2 * var(--thumb-lane)));
    }
  }
  .words {
    --key: 17px;
  }
  .words :global(:is(.keycap, .mouse)) {
    margin: 0 2px;
    vertical-align: middle;
  }
</style>
