<script lang="ts">
  import KeyText from "./KeyText.svelte";
  import { hud } from "./hudState.svelte.js";
</script>

{#if hud.status}
  <div class="banner status">{hud.status}</div>
{/if}
{#if hud.modeHint}
  <div class="banner mode"><KeyText text={hud.modeHint} /></div>
{/if}

<style>
  .banner {
    max-width: 100%;
    box-sizing: border-box;
    padding: 7px 18px;
    background: var(--panel-bg);
    border: 1px solid var(--line);
    font-family: var(--font-ui);
    font-weight: 500;
    font-size: 11px;
    text-align: center;
    text-wrap: balance;
  }
  .status {
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--danger);
  }
  .mode {
    --key: 16px;
    line-height: 20px;
    color: var(--text);
    letter-spacing: 0.01em;
  }
  .mode :global(:is(.keycap, .mouse)) {
    margin: 0 2px;
    vertical-align: middle;
  }
  @media (--compact) {
    .banner {
      padding: 7px 12px;
      text-align: left;
    }
  }
</style>
