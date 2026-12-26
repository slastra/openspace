<script lang="ts">
  import { type Channel, sfx } from "../audio.js";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  const CHANNELS: ReadonlyArray<{ id: Channel; name: string; hotkey: string }> = [
    { id: "fx", name: "Game sounds", hotkey: "M" },
    { id: "music", name: "Music", hotkey: "N" },
  ];

  let open = $state(false);
  let root: HTMLDivElement;
  const silent = (id: Channel) => hud.sound[id].off || hud.sound[id].volume === 0;

  function toggleOpen(ev: PointerEvent) {
    ev.preventDefault();
    sfx.unlock();
    open = !open;
  }
  function toggle(id: Channel) {
    sfx.unlock();
    sfx.toggle(id);
    hud.sound[id] = sfx.level(id);
  }
  function slide(id: Channel, ev: Event & { currentTarget: HTMLInputElement }) {
    sfx.unlock();
    sfx.setVolume(id, ev.currentTarget.valueAsNumber / 100);
    hud.sound[id] = sfx.level(id);
  }
  /** Let go: play something to judge it by, and give the keys back to the game. */
  function settle(id: Channel, ev: Event & { currentTarget: HTMLInputElement }) {
    if (id === "fx") sfx.play("explode");
    ev.currentTarget.blur();
  }

  $effect(() => {
    if (!open) return;
    const close = (ev: PointerEvent) => {
      if (!(ev.target instanceof Node && root.contains(ev.target))) open = false;
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  });
</script>

{#snippet icon(id: Channel, off: boolean)}
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {#if id === "fx"}
      <path class="solid" d="M4 9v6h4l5 4V5L8 9z" />
      <path d={off ? "M17 9.5l5 5M22 9.5l-5 5" : "M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"} />
    {:else}
      <path d="M9 18V6l11-2v12" />
      <circle class="solid" cx="6.5" cy="18" r="2.5" /><circle class="solid" cx="17.5" cy="16" r="2.5" />
      {#if off}<path d="M4 4l16 17" />{/if}
    {/if}
  </svg>
{/snippet}

<div class="sound" bind:this={root}>
  <button
    type="button"
    class="opener"
    class:off={silent("fx") && silent("music")}
    aria-label="Sound"
    aria-expanded={open}
    onpointerdown={toggleOpen}
  >
    {@render icon("fx", silent("fx"))}
  </button>
  {#if open}
    <div class="mixer" role="group" aria-label="Sound">
      {#each CHANNELS as { id, name, hotkey } (id)}
        {@const { volume } = hud.sound[id]}
        {@const shown = silent(id) ? 0 : Math.round(volume * 100)}
        <div class="channel">
          <button
            type="button"
            class="switch"
            class:off={silent(id)}
            aria-label="{hud.sound[id].off ? "Turn on" : "Turn off"} {name.toLowerCase()}"
            onclick={() => toggle(id)}
          >
            {@render icon(id, silent(id))}
          </button>
          <label>
            <span class="name">{name}{#if !isTouch}<Key k={hotkey} />{/if}<span class="value">{shown}</span></span>
            <input
              type="range"
              min="0"
              max="100"
              value={shown}
              style:--at="{shown}%"
              oninput={(ev) => slide(id, ev)}
              onchange={(ev) => settle(id, ev)}
            />
          </label>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .sound {
    position: relative;
    height: 100%;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0;
    background: none;
    border: 0;
    color: var(--text);
    cursor: pointer;
    touch-action: none;
  }
  .opener {
    width: 100%;
    height: 100%;
  }
  .opener:hover,
  .opener[aria-expanded="true"],
  .switch:hover {
    background: var(--control);
    color: var(--accent-hi);
  }
  .off {
    color: var(--text-faint);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .solid {
    fill: currentColor;
    stroke: none;
  }
  /* Hangs from the bar; the strip is between them. */
  .mixer {
    position: absolute;
    top: calc(100% + 3px);
    right: 0;
    width: 248px;
    box-sizing: border-box;
    background: var(--bg);
    border: solid var(--line);
    border-width: 0 0 1px 1px;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text);
  }
  .channel {
    display: flex;
    align-items: stretch;
  }
  .channel + .channel {
    border-top: 1px solid var(--line);
  }
  .switch {
    flex: none;
    width: 48px;
    border-right: 1px solid var(--line);
  }
  label {
    --key: 15px;
    flex: 1;
    min-width: 0;
    padding: 11px 14px 7px;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 16px;
  }
  .value {
    margin-left: auto;
    font-family: var(--font-num);
    color: var(--text-dim);
  }
  input {
    appearance: none;
    display: block;
    width: 100%;
    height: 22px;
    margin: 0;
    background: none;
    cursor: pointer;
    touch-action: none;
  }
  input::-webkit-slider-runnable-track {
    height: 4px;
    background: linear-gradient(90deg, var(--accent) var(--at), var(--line) var(--at));
  }
  input::-moz-range-track {
    height: 4px;
    background: linear-gradient(90deg, var(--accent) var(--at), var(--line) var(--at));
  }
  input::-webkit-slider-thumb {
    appearance: none;
    width: 8px;
    height: 14px;
    margin-top: -5px;
    border-radius: 0;
    background: var(--accent-hi);
  }
  input::-moz-range-thumb {
    width: 8px;
    height: 14px;
    border: 0;
    border-radius: 0;
    background: var(--accent-hi);
  }
  input:focus-visible {
    outline: 1px solid var(--text-dim);
    outline-offset: 2px;
  }
  @media (--touch) {
    input {
      height: 32px;
    }
  }
</style>
