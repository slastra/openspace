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
  /* One mark per step of the guided start. */
  .steps {
    display: flex;
    flex: none;
    gap: 3px;
  }
  .steps i {
    width: 5px;
    height: 12px;
    border-radius: 1px;
    background: var(--line-strong);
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
    flex: none;
    font-size: var(--label-size);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--mineral);
  }
  .hint button {
    flex: none;
    display: flex;
    margin: -6px -10px -6px -4px;
    padding: 7px;
    background: none;
    border: 0;
    color: var(--text-dim);
    cursor: pointer;
    pointer-events: auto;
    touch-action: none;
  }
  .hint button:hover {
    color: var(--text-strong);
  }
  .hint svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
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
    line-height: 20px;
  }
  .words :global(:is(.keycap, .mouse)) {
    margin: 0 2px;
    vertical-align: middle;
  }
</style>
