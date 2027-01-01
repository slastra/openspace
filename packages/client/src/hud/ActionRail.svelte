<script lang="ts">
  import { isTouch } from "./device.js";
  import Key from "./Key.svelte";
  import { ICONS } from "./icons.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  // Each button drives the same key path as the keyboard (see input.ts).
  function hold(code: string) {
    return {
      down(ev: PointerEvent) {
        ev.preventDefault();
        (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
        onPress(code);
      },
      up() {
        onRelease(code);
      },
    };
  }
  const jump = hold("Space");
  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
  function openEmotes(ev: PointerEvent) {
    ev.preventDefault();
    hud.emoteMenu = { x: window.innerWidth / 2, y: window.innerHeight / 2, tap: true };
  }
</script>

<!--
  The three things a pilot does besides steering and building: jump, recycle
  and emote (plus turn with a cannon aboard, and cancel while in a mode). One set of actions,
  two shapes: thumb buttons at the right edge on a touch screen, and cells that
  show their keys at the left end of the bottom bar with a keyboard.
-->
{#snippet icon(name: "cancel" | "turn" | "jump" | "recycle" | "emote" | "levels")}
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {#if name === "cancel"}
      <path d="M6 6l12 12M18 6L6 18" />
    {:else if name === "turn"}
      <path d={ICONS.Turn!.paths[0]} />
    {:else if name === "jump"}
      <path d={ICONS.Jump!.paths[0]} />
    {:else if name === "levels"}
      <path d="M6 12l6-6 6 6M6 19l6-6 6 6" />
    {:else if name === "recycle"}
      <path d={ICONS.Recycle!.paths[0]} />
    {:else}
      <circle cx="12" cy="12" r="8" /><path d="M9 14.5a4 4 0 0 0 6 0M9 10h.01M15 10h.01" />
    {/if}
  </svg>
{/snippet}

<div class="rail" class:thumb={isTouch} class:keys={!isTouch}>
  {#if hud.inMode}
    <button type="button" class="act cancel" onpointerdown={tap("Escape")} aria-label="Cancel">
      {#if isTouch}{@render icon("cancel")}{:else}<Key k="Esc" />{/if}
      <span class="name">Cancel</span>
    </button>
  {/if}
  {#if hud.canTurn}
    <button type="button" class="act extra" onpointerdown={tap("KeyV")} aria-label="Turn a cannon or saw">
      {#if isTouch}{@render icon("turn")}{:else}<Key k="V" />{/if}
      <span class="name">Turn</span>
    </button>
  {/if}
  <button type="button" class="act" onpointerdown={openEmotes} aria-label="Emote (hold the right mouse button and drag)">
    {#if isTouch}{@render icon("emote")}{:else}<Key k="RightClick" />{/if}
    <span class="name">Emote</span>
  </button>
  {#if hud.oresKnown}
    <button type="button" class="act extra" class:on={hud.fleetMode} onpointerdown={tap("KeyZ")} aria-label="Buy a level for a kind of drone">
      {#if isTouch}{@render icon("levels")}{:else}<Key k="Z" />{/if}
      <span class="name">Levels</span>
    </button>
  {/if}
  <button type="button" class="act" onpointerdown={tap("KeyX")} aria-label="Recycle a module">
    {#if isTouch}{@render icon("recycle")}{:else}<Key k="X" />{/if}
    <span class="name">Recycle</span>
  </button>
  <button
    type="button"
    class="act jump"
    class:cooling={hud.jumpCooldown > 0 || hud.speed.limping}
    style:--cooldown={hud.jumpCooldown}
    onpointerdown={jump.down}
    onpointerup={jump.up}
    onpointercancel={jump.up}
    onlostpointercapture={jump.up}
    aria-label="Charge a jump (hold), then release"
  >
    {#if isTouch}{@render icon("jump")}{:else}<Key k="Space" />{/if}
    <span class="name">Jump</span>
  </button>
</div>

<style>
  .rail {
    position: absolute;
    display: flex;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    z-index: 1;
  }
  .act {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    background: none;
    border: 0 solid var(--line);
    color: var(--text);
    font-family: var(--font-ui);
    font-stretch: inherit;
    touch-action: none;
    cursor: pointer;
  }
  .act:active {
    color: var(--accent-hi);
    background: var(--line);
  }
  @media (hover: hover) {
    .act:hover:not(:active) {
      background: var(--control);
    }
  }
  /* Cooling down: the button fills back up from the left. */
  .act.jump {
    position: relative;
    overflow: hidden;
  }
  .act.jump::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--accent);
    opacity: 0;
    transform-origin: left;
    transform: scaleX(calc(1 - var(--cooldown, 0)));
    pointer-events: none;
  }
  .act.jump.cooling::after {
    opacity: 0.22;
  }
  .act.jump.cooling > * {
    opacity: 0.5;
  }
  .act.cancel {
    color: var(--danger);
  }
  /* The mode it starts is on. */
  .act.on {
    color: var(--accent-hi);
    background: var(--control);
  }

  /* Keyboard and mouse: three cells at the end of the bar. Cancel and Turn come on
   * top of them, so the others stay where they were. */
  .keys {
    left: 0;
    bottom: 0;
    width: var(--rail-w);
    flex-direction: column;
    border-right: 1px solid var(--line);
  }
  .keys .act {
    --key: 18px;
    height: 32px;
    gap: 9px;
    padding: 0 10px;
    font-size: 11px;
    border-top-width: 1px;
  }
  .keys .act:is(.cancel, .extra) {
    background: var(--bg);
    margin-right: -1px;
    border-right-width: 1px;
  }
  /* The icons and keys share a column, so the words line up. */
  .keys :global(:is(.keycap, .mouse)) {
    flex: none;
    min-width: 24px;
  }
  /* Not enough room beside the cards: on top of the bar instead. */
  @media (--crowded), (--short) {
    .keys {
      bottom: calc(var(--bottom-bar-h) - 1px);
      background: var(--panel-bg);
      border-bottom: 1px solid var(--line);
    }
  }

  /* Touch: square cells for the thumb at the right edge, Jump the biggest and
   * nearest the corner. On a big screen they stack above the map. */
  .thumb {
    right: 0;
    bottom: calc(var(--minimap-bottom) + var(--minimap-size) - 1px);
    width: var(--thumb-w);
    flex-direction: column;
    background: var(--panel-bg);
    border: solid var(--line);
    border-width: 0 0 1px 1px;
  }
  .thumb .act {
    height: 48px;
    flex: none;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
    border-top-width: 1px;
  }
  .thumb .act.jump {
    height: 68px;
    color: var(--accent-hi);
  }
  .thumb .name {
    display: none;
    font-size: 8px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .thumb :is(.jump, .extra) .name {
    display: block;
  }
  .thumb svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .thumb .jump svg {
    width: 22px;
    height: 22px;
  }
  /* Portrait: a row on top of the bar. */
  @media (--narrow) {
    .thumb {
      bottom: calc(var(--bottom-bar-h) - 1px);
      width: auto;
      flex-direction: row;
      border-width: 1px 0 1px 1px;
    }
    .thumb .act,
    .thumb .act.jump {
      width: 56px;
      height: 54px;
      border-width: 0 1px 0 0;
    }
    .thumb .act.jump {
      width: 84px;
      border-right-width: 0;
    }
  }
  /* Landscape: a column in the corner, at the end of the cards. */
  @media (--short) {
    .thumb {
      right: 0;
      bottom: 0;
      width: calc(var(--thumb-w) + var(--safe-r));
      border-bottom-width: 0;
    }
    .thumb .act {
      height: 42px;
      padding-right: var(--safe-r);
    }
    .thumb .act.jump {
      height: calc(59px + var(--safe-b));
      padding-bottom: var(--safe-b);
    }
  }
</style>
