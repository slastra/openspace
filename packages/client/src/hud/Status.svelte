<script lang="ts">
  import KeyText from "./KeyText.svelte";
  import { hud } from "./hudState.svelte.js";
</script>

{#if hud.status}
  <div class="banner status">{hud.status}</div>
{/if}
{#if hud.modeHint}
  <div class="banner mode" class:second={hud.status}><KeyText text={hud.modeHint} /></div>
{/if}

<style>
  .banner {
    position: absolute;
    top: var(--gutter-top);
    left: 50%;
    transform: translateX(-50%);
    /* Between the pilot list and the stats panel, wrapping when it's tight. */
    width: max-content;
    max-width: calc(100vw - 2 * (var(--gutter-x) + 248px));
    box-sizing: border-box;
    text-align: center;
    text-wrap: balance;
    padding: 6px 16px;
    background: var(--panel-bg);
    border-radius: var(--panel-radius);
    box-shadow: var(--panel-shadow);
    font-family: var(--font-ui);
    font-weight: 500;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    pointer-events: none;
    user-select: none;
    z-index: 5;
  }
  .status {
    border: 1px solid rgba(216, 100, 126, 0.5);
    color: var(--danger);
  }
  .mode {
    --key: 16px;
    line-height: 20px;
    border: 1px solid var(--line-strong);
    color: var(--text);
    letter-spacing: 0.01em;
    text-transform: none;
  }
  .mode :global(:is(.keycap, .mouse)) {
    margin: 0 2px;
    vertical-align: middle;
  }
  .second {
    /* Shift down if both banners are visible. */
    margin-top: 36px;
  }
  @media (--compact) {
    /* Left column under the status strip, clear of the minimap. */
    .banner {
      top: calc(var(--gutter-top) + var(--strip-h) + 8px);
      left: var(--gutter-x);
      transform: none;
      width: max-content;
      max-width: calc(100vw - 2 * var(--gutter-x) - 120px);
      box-sizing: border-box;
      white-space: normal;
      text-align: left;
      font-size: 11px;
    }
  }
</style>
