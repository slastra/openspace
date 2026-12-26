<script lang="ts">
  import { CORE_HEAL, CORE_TYPES, CORE_TYPE_META, type CoreType, MODULE_KIND_META } from "@openspace/shared";
  import { isTouch } from "./device.js";
  import Key from "./Key.svelte";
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
  <div class="title"><span class="serif">Broken core</span> <span class="sub">Repair for <span class="cost" class:short={hud.core?.place === "credits"}>{cost}</span></span></div>
  <div class="row types">
    {#each CORE_TYPES as type, i (type)}
      <button
        type="button"
        class:off={hud.core?.place !== "ok"}
        class:on={hud.coreMode === type}
        style:--type={COLOR[type]}
        onpointerdown={tap(`Digit${i + 1}`)}
      >
        <span class="name">{#if !isTouch}<Key k={`${i + 1}`} />{/if}<span class="dot"></span>{CORE_TYPE_META[type].name}</span>
        <span class="perk">{CORE_TYPE_META[type].perk}</span>
      </button>
    {/each}
  </div>
  <div class="row">
    <button type="button" class:off={!hud.core?.upgrade} class:on={hud.coreMode === "upgrade"} onpointerdown={tap("KeyI")}>
      <span class="name">{#if !isTouch}<Key k="I" />{/if}Upgrade</span>
      <span class="perk">Wider circle</span>
    </button>
    <button type="button" class:off={!hud.core?.heal} onpointerdown={tap("KeyC")}>
      <span class="name">{#if !isTouch}<Key k="C" />{/if}Heal</span>
      <span class="perk">+{CORE_HEAL} HP</span>
    </button>
  </div>
</div>

<style>
  /* Stands on the bottom bar, a row of cells. */
  .core {
    --key: 16px;
    position: absolute;
    left: 50%;
    bottom: calc(var(--bottom-bar-h) - 1px);
    transform: translateX(-50%);
    display: flex;
    align-items: stretch;
    width: max-content;
    max-width: 100vw;
    box-sizing: border-box;
    font-family: var(--font-ui);
    font-size: 11px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .title {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    padding: 0 16px;
    white-space: nowrap;
  }
  .title .serif {
    font-size: 17px;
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
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 6px;
    margin: 0;
    padding: 10px 13px;
    background: none;
    border: solid var(--line);
    border-width: 0 0 0 1px;
    outline: 1px solid transparent;
    outline-offset: -1px;
    color: var(--text);
    font: inherit;
    white-space: nowrap;
    touch-action: none;
    cursor: pointer;
  }
  button:hover {
    background: var(--control);
  }
  button.on {
    outline-color: var(--type, var(--text));
    background: var(--control);
  }
  button.off > * {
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
    background: var(--type);
  }
  /* Portrait: rows across the screen, on top of the action buttons. */
  @media (--narrow) {
    .core {
      left: 0;
      right: 0;
      width: auto;
      transform: none;
      bottom: calc(var(--bottom-bar-h) + var(--action-rail-h) - 2px);
      flex-direction: column;
      border-width: 1px 0;
    }
    .title {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
    }
    .row {
      border-top: 1px solid var(--line);
    }
    .types {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
    }
    button {
      flex: 1;
      min-width: 0;
      min-height: 44px;
      padding: 7px 8px;
      white-space: normal;
      text-align: left;
    }
    .types button {
      justify-content: flex-start;
    }
    button:first-child {
      border-left: 0;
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
  /* Landscape phones: names only, clear of the thumb buttons. */
  @media (--short) {
    .core {
      max-width: calc(100vw - 2 * var(--thumb-w) - 2 * var(--safe-r));
    }
    .title,
    .perk {
      display: none;
    }
    .busy {
      display: none;
    }
    button {
      min-height: 40px;
      padding: 4px 9px;
    }
    .types button:first-child {
      border-left: 0;
    }
  }
</style>
