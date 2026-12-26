<script lang="ts">
  import { isTouch } from "./device.js";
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
  and emote (plus cancel while placing or recycling). One set of actions,
  two shapes: thumb buttons in the bottom-right on a touch screen, and small
  buttons that show their keys in the bottom-left with a keyboard.
-->
{#snippet icon(name: "cancel" | "jump" | "recycle" | "emote")}
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {#if name === "cancel"}
      <path d="M6 6l12 12M18 6L6 18" />
    {:else if name === "jump"}
      <path d="M5 12h9M10 7l5 5-5 5M17 7l5 5-5 5" />
    {:else if name === "recycle"}
      <path d="M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4" />
    {:else}
      <circle cx="12" cy="12" r="8" /><path d="M9 14.5a4 4 0 0 0 6 0M9 10h.01M15 10h.01" />
    {/if}
  </svg>
{/snippet}

<div class="rail" class:thumb={isTouch} class:keys={!isTouch}>
  {#if hud.inMode}
    <button type="button" class="act cancel" onpointerdown={tap("Escape")} aria-label="Cancel">
      {#if isTouch}{@render icon("cancel")}{:else}<span class="keycap">Esc</span>{/if}
      <span class="name">Cancel</span>
    </button>
  {/if}
  <button type="button" class="act" onpointerdown={openEmotes} aria-label="Emote">
    {#if isTouch}{@render icon("emote")}{:else}<span class="keycap">Right-drag</span>{/if}
    <span class="name">Emote</span>
  </button>
  <button type="button" class="act" onpointerdown={tap("KeyX")} aria-label="Recycle a module">
    {#if isTouch}{@render icon("recycle")}{:else}<span class="keycap">X</span>{/if}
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
    {#if isTouch}{@render icon("jump")}{:else}<span class="keycap">Space</span>{/if}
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
  }
  .act {
    margin: 0;
    padding: 0;
    display: flex;
    align-items: center;
    background: var(--panel-bg);
    border: 1px solid var(--panel-border);
    box-shadow: var(--panel-shadow);
    color: var(--text);
    font-family: var(--font-ui);
    font-stretch: inherit;
    touch-action: none;
    cursor: pointer;
  }
  .act:active {
    border-color: var(--accent);
    color: var(--accent-hi);
    background: var(--panel-solid);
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
    border-color: rgba(216, 100, 126, 0.55);
    color: var(--danger);
  }

  /* Keyboard and mouse: a quiet column of keyed buttons, bottom-left. Jump
   * is last so it sits nearest the corner. */
  .keys {
    left: var(--gutter-x);
    bottom: var(--gutter-bottom);
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
  .keys .act {
    height: 30px;
    gap: 8px;
    padding: 0 12px 0 6px;
    border-radius: var(--panel-radius);
    font-size: 11px;
  }
  .keys .keycap {
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
  }
  /* Not enough room beside the dock: stack above it instead. */
  @media (--crowded), (--short) {
    .keys {
      bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 8px);
    }
  }

  /* Touch: round thumb buttons, bottom-right, Jump the biggest and nearest
   * the corner. On a big screen they stack above the minimap. */
  .thumb {
    right: var(--gutter-x);
    bottom: calc(var(--minimap-bottom) + var(--minimap-size) + 12px);
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .thumb .act {
    width: 44px;
    height: 44px;
    flex: none;
    flex-direction: column;
    justify-content: center;
    gap: 1px;
    border-color: var(--line-strong);
    border-radius: 50%;
  }
  .thumb .act.jump {
    width: 68px;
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
  .thumb .jump .name {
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
    width: 24px;
    height: 24px;
  }
  /* Portrait: a row just above the dock. */
  @media (--narrow) {
    .thumb {
      bottom: calc(var(--gutter-bottom) + var(--build-bar-h) + 8px);
      flex-direction: row;
      align-items: flex-end;
    }
  }
  /* Landscape: a column in the corner, beside the dock. */
  @media (--short) {
    .thumb {
      bottom: var(--gutter-bottom);
    }
  }
</style>
