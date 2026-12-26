<script lang="ts">
  import KeyText from "./KeyText.svelte";
  import { hud } from "./hudState.svelte.js";

  function skip(ev: PointerEvent) {
    ev.preventDefault();
    hud.skipTip();
  }
</script>

{#if hud.tip}
  {@const { id, text, step = 0, steps = 0, done } = hud.tip}
  {#key id}
    <div class="hint" class:done role="status">
      {#if steps > 0}
        <span class="steps" aria-label="Step {step} of {steps}">
          {#each { length: steps } as _, i (i)}
            <i class:past={i < step - 1 || done && i < step} class:now={i === step - 1 && !done}></i>
          {/each}
        </span>
      {:else}
        <span class="tag">Tip</span>
      {/if}
      <span class="words"><KeyText {text} /></span>
      <button type="button" aria-label={steps > 0 ? "Skip the tips" : "Dismiss"} onpointerdown={skip}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if done}<path d="M5 12.5l5 5L19 7" />{:else}<path d="M7 7l10 10M17 7L7 17" />{/if}
        </svg>
      </button>
    </div>
  {/key}
{/if}

<style>
  /* Stands on the bottom bar. */
  .hint {
    position: absolute;
    left: 50%;
    bottom: calc(var(--bottom-bar-h) - 1px);
    transform: translateX(-50%);
    display: flex;
    align-items: stretch;
    width: max-content;
    max-width: min(620px, 100vw);
    box-sizing: border-box;
    background: var(--panel-bg);
    border: 1px solid var(--line);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 400;
    color: var(--text-strong);
    pointer-events: none;
    user-select: none;
    animation: hint-in 260ms ease-out;
  }
  .hint > * {
    display: flex;
    align-items: center;
    flex: none;
    padding: 0 14px;
  }
  .hint > * + * {
    border-left: 1px solid var(--line);
  }
  /* One mark per step of the guided start. */
  .steps {
    gap: 3px;
  }
  .steps i {
    width: 6px;
    height: 12px;
    background: var(--line);
    transition: background 200ms ease;
  }
  .steps .past {
    background: var(--ok);
  }
  .steps .now {
    background: var(--accent-hi);
    animation: blink 1.4s ease-in-out infinite;
  }
  .tag {
    font-size: var(--label-size);
    letter-spacing: var(--label-spacing);
    text-transform: uppercase;
    color: var(--mineral);
  }
  .hint .words {
    --key: 17px;
    display: block;
    flex: 0 1 auto;
    min-width: 0;
    padding: 10px 16px;
    line-height: 20px;
  }
  .words :global(:is(.keycap, .mouse)) {
    margin: 0 2px;
    vertical-align: middle;
  }
  .hint button {
    margin: 0;
    background: none;
    border-width: 0 0 0 1px;
    color: var(--text-dim);
    cursor: pointer;
    pointer-events: auto;
    touch-action: none;
  }
  .hint button:hover {
    background: var(--control);
    color: var(--text-strong);
  }
  .hint svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
  }
  .hint.done .words {
    color: var(--text-dim);
  }
  .hint.done button {
    color: var(--ok);
    pointer-events: none;
  }
  @keyframes hint-in {
    from {
      opacity: 0;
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
    }
    .hint > * {
      padding: 0 11px;
    }
    .hint .words {
      padding: 8px 12px;
    }
  }
  /* Portrait: on top of the row of action buttons. */
  @media (--narrow) {
    .hint {
      bottom: calc(var(--bottom-bar-h) + var(--action-rail-h) - 2px);
    }
  }
  /* Landscape: clear of the thumb buttons. */
  @media (--short) {
    .hint {
      max-width: min(560px, calc(100vw - 2 * var(--thumb-w) - 2 * var(--safe-r)));
    }
  }
</style>
