<script lang="ts">
  import { CORE_HEAL, CORE_TYPES, CORE_TYPE_META, type CoreType, MODULE_KIND_META } from "@openspace/shared";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  // Mirrors CORE_COLOR in render/palette.ts.
  const COLOR: Record<CoreType, string> = { bastion: "#aeaed1", fury: "#d8647e", rift: "#b4d4cf", harvest: "#f3be7c" };
  const cost = MODULE_KIND_META.subcore?.cost ?? 0;

  // The same key path as the keyboard, so a refusal explains itself too.
  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
</script>

<!-- A broken core is aboard: repair it into one of four types, drop it onto a
     core that is already there, or use it up to heal. -->
<div class="core hud-panel" class:busy={hud.coreMode !== null}>
  <div class="title">Broken core <span class="sub">Repair for <span class="cost" class:short={hud.core?.place === "credits"}>{cost}</span></span></div>
  <div class="row types">
    {#each CORE_TYPES as type, i (type)}
      <button
        type="button"
        class:off={hud.core?.place !== "ok"}
        class:on={hud.coreMode === type}
        style:--type={COLOR[type]}
        onpointerdown={tap(`Digit${i + 1}`)}
      >
        <span class="name">{#if !isTouch}<span class="keycap">{i + 1}</span>{/if}<span class="dot"></span>{CORE_TYPE_META[type].name}</span>
        <span class="perk">{CORE_TYPE_META[type].perk}</span>
      </button>
    {/each}
  </div>
  <div class="row">
    <button type="button" class:off={!hud.core?.upgrade} class:on={hud.coreMode === "upgrade"} onpointerdown={tap("KeyI")}>
      <span class="name">{#if !isTouch}<span class="keycap">I</span>{/if}Upgrade</span>
      <span class="perk">Free</span>
    </button>
    <button type="button" class:off={!hud.core?.heal} onpointerdown={tap("KeyC")}>
      <span class="name">{#if !isTouch}<span class="keycap">C</span>{/if}Heal</span>
      <span class="perk">+{CORE_HEAL} HP</span>
    </button>
  </div>
</div>

<style>
  .core {
    position: absolute;
    left: 50%;
    bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 12px);
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    width: max-content;
    max-width: calc(100vw - 2 * var(--gutter-x));
    box-sizing: border-box;
    padding: 6px 6px 6px 12px;
    font-family: var(--font-ui);
    font-size: 11px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .title {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-right: 6px;
    color: var(--mineral);
    white-space: nowrap;
  }
  .sub,
  .perk {
    font-size: 9px;
    color: var(--text-dim);
  }
  .cost {
    color: var(--mineral);
  }
  .cost.short {
    color: var(--danger);
  }
  .row {
    display: flex;
    gap: 6px;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    margin: 0;
    padding: 6px 9px;
    background: var(--inset-bg);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    color: var(--text);
    font: inherit;
    white-space: nowrap;
    touch-action: none;
    cursor: pointer;
  }
  button:hover {
    border-color: var(--text-faint);
  }
  button.on {
    border-color: var(--type, var(--text));
    background: var(--accent-soft);
  }
  button.off {
    opacity: 0.45;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--type);
  }
  .keycap {
    min-width: 15px;
    height: 15px;
    padding: 0 3px;
  }
  /* Portrait: two rows, above the action buttons over the dock. */
  @media (--narrow) {
    .core {
      left: var(--gutter-x);
      right: var(--gutter-x);
      width: auto;
      transform: none;
      bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 8px + var(--action-rail-h));
      flex-direction: column;
      align-items: stretch;
      padding: 8px;
    }
    .title {
      flex-direction: row;
      justify-content: space-between;
      margin: 0;
    }
    .types {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
    }
    button {
      flex: 1;
      min-height: 36px;
      padding: 5px 6px;
      white-space: normal;
      text-align: left;
    }
    .name {
      gap: 4px;
    }
    .row:not(.types) button {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
    }
    /* The ship is behind it, and the ship is what gets tapped next. */
    .busy {
      display: none;
    }
  }
  /* Landscape phones: names only, between the thumbs. */
  @media (--short) {
    .core {
      max-width: calc(100vw - 2 * var(--gutter-x) - 2 * var(--thumb-lane));
      gap: 4px;
      padding: 4px;
    }
    .title,
    .perk,
    .dot {
      display: none;
    }
    .busy {
      display: none;
    }
    .row {
      gap: 4px;
    }
    button {
      min-height: 36px;
      justify-content: center;
      border-color: var(--type, var(--line-strong));
      padding: 4px 7px;
    }
  }
</style>
