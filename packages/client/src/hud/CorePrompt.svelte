<script lang="ts">
  import { MAX_SUB_CORES } from "@openspace/shared";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  // The same key path as the keyboard, so a refusal explains itself too.
  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
</script>

<!-- A captured core is aboard: grow the ship with it, or repair with it. -->
<div class="core hud-panel">
  <span class="title">Core aboard</span>
  <button
    type="button"
    class:off={!hud.core?.canPlace}
    class:on={hud.placing === "subcore"}
    onpointerdown={tap("KeyI")}
  >
    {#if !isTouch}<span class="keycap">I</span>{/if}
    {hud.core?.canPlace ? "Place it" : `${MAX_SUB_CORES} of ${MAX_SUB_CORES} placed`}
  </button>
  <button type="button" class:off={!hud.core?.canRepair} onpointerdown={tap("KeyC")}>
    {#if !isTouch}<span class="keycap">C</span>{/if}
    Full repair
  </button>
</div>

<style>
  .core {
    position: absolute;
    left: 50%;
    bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 12px);
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    width: max-content;
    padding: 6px 6px 6px 14px;
    font-family: var(--font-ui);
    font-size: 12px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .title {
    margin-right: 4px;
    color: var(--mineral);
    white-space: nowrap;
  }
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    margin: 0;
    padding: 0 12px 0 8px;
    background: var(--inset-bg);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    color: var(--text);
    font: inherit;
    white-space: nowrap;
    touch-action: none;
    cursor: pointer;
  }
  button:hover,
  button.on {
    border-color: var(--text);
  }
  button.off {
    color: var(--text-faint);
  }
  .keycap {
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
  }
  @media (hover: none) {
    button {
      height: 44px;
      padding: 0 14px;
    }
  }
  /* Portrait: sit above the row of action buttons over the dock. */
  @media (--narrow) {
    .core {
      bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 8px + var(--action-rail-h));
    }
  }
</style>
