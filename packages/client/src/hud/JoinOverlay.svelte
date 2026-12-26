<script lang="ts">
  import { untrack } from "svelte";
  import { isTouch } from "./device.js";

  let { initialName = "", onSubmit }: { initialName?: string; onSubmit: (name: string) => void } =
    $props();

  // Capture initialName exactly once at mount — the overlay is created fresh
  // per session, so prop reactivity would never matter here.
  let name = $state(untrack(() => initialName));
  let inputEl: HTMLInputElement;

  $effect(() => {
    inputEl?.focus();
    inputEl?.select();
  });

  function submit(ev: Event) {
    ev.preventDefault();
    const trimmed = name.trim().slice(0, 16);
    onSubmit(trimmed.length > 0 ? trimmed : "Pilot");
  }

  // Static reference card. Two columns: movement/utility on the left,
  // build + spawn keys on the right. Single source of truth for the
  // controls a new player needs before their first match.
  const MOVE_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["Mouse", "Steer"],
    ["Click", "Attack a ship, or mine a rock"],
    ["Hold Space", "Charge a jump, release to go. Long ones go in blind"],
    ["Right-drag", "Emote wheel"],
    ["I / C", "Place a captured core, or repair with it"],
    ["X", "Recycle module"],
    ["Esc", "Cancel placement"],
    ["Wheel", "Zoom"],
    ["M", "Mute sound"],
    ["F1", "Debug overlay"],
  ];
  const SPAWN_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["A", "Rammer"],
    ["S", "Miner"],
    ["D", "Gunner"],
    ["F", "Laser"],
    ["G", "Repair"],
    ["H", "Shielder"],
  ];
  const TOUCH_CONTROLS: ReadonlyArray<readonly [string, string]> = [
    ["Hold", "Touch and hold anywhere to steer toward your finger"],
    ["Tap", "Tap a ship to attack it, or an asteroid to mine it. Pirates are neutral until you do"],
    ["Pinch", "Zoom in and out"],
    ["Cards", "Tap a module, then tap a cell on your ship, or drag across several. Hold a drone card to keep spawning."],
    ["Jump", "Hold to charge and call your drones in, release to jump the way you're steering"],
    ["Core", "Kill a pilot or the Dreadnought and grab the core. Place it to grow, or repair with it"],
    ["Rank", "Tap your rank to see the other pilots"],
  ];
  const BUILD_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["Q", "Hull"],
    ["W", "Armor"],
    ["E", "Turret"],
    ["R", "Drone bay"],
    ["T", "Medbay"],
    ["Y", "Engine"],
    ["U", "Cannon"],
  ];
</script>

<div class="scrim join">
  <form class="modal panel" onsubmit={submit}>
    <div class="brand">
      <h1 class="wordmark">open<span>space</span></h1>
      <p class="tagline">Build your ship. Launch your drones. Take the arena.</p>
    </div>

    <label class="hud-label field-label" for="pilot-name">Pilot name</label>
    <div class="join-row">
      <input
        id="pilot-name"
        type="text"
        maxlength="16"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="Pilot"
        bind:value={name}
        bind:this={inputEl}
      />
      <button type="submit" class="btn btn-primary">Launch <span class="keycap">↵</span></button>
    </div>

    {#if isTouch}
      <div class="touch-help">
        {#each TOUCH_CONTROLS as [k, label] (k)}
          <div class="touch-row">
            <span class="keycap wide">{k}</span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
    {:else}
    <div class="controls">
      <div class="col col-pilot">
        <div class="hud-label heading">Pilot</div>
        {#each MOVE_KEYS as [k, label] (k)}
          <div class="row">
            <span class="keycap" class:wide={k.length > 1}>{k}</span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
      <div class="col col-build">
        <div class="hud-label heading">Build</div>
        {#each BUILD_KEYS as [k, label] (k)}
          <div class="row">
            <span class="keycap">{k}</span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
      <div class="col col-spawn">
        <div class="hud-label heading">Spawn</div>
        {#each SPAWN_KEYS as [k, label] (k)}
          <div class="row">
            <span class="keycap">{k}</span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
    </div>
    {/if}
    <p class="hint">Launch a few miners first, then spend what they bring in on your ship.</p>
  </form>
</div>

<style>
  .join {
    background: rgba(20, 20, 21, 0.55);
    /* Short screens (landscape phones): scroll instead of clipping. */
    overflow-y: auto;
    align-items: safe center;
    padding: 16px 0;
    box-sizing: border-box;
    touch-action: pan-y;
  }
  .touch-help {
    display: flex;
    flex-direction: column;
    gap: 9px;
    margin: 22px -36px 0;
    padding: 18px 36px 0;
    border-top: 1px solid var(--line);
  }
  .touch-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .panel {
    padding: 30px 36px 22px;
    width: min(680px, calc(100vw - 32px));
    box-sizing: border-box;
  }
  .brand {
    margin-bottom: 28px;
  }
  /* Lowercase, light and wide: the one place the typeface runs at full
   * width. "open" recedes so "space" carries the name. */
  .wordmark {
    margin: 0;
    font-family: var(--font-ui);
    font-stretch: 112.5%;
    font-weight: 300;
    font-size: clamp(28px, 8vw, 40px);
    line-height: 1;
    letter-spacing: -0.02em;
    color: var(--text-faint);
  }
  .wordmark span {
    color: var(--text-strong);
    font-weight: 500;
  }
  .tagline {
    margin: 12px 0 0;
    font-family: var(--font-ui);
    font-size: 12px;
    letter-spacing: 0.02em;
    color: var(--text-dim);
  }
  .field-label {
    display: block;
    margin-bottom: 6px;
  }
  .join-row {
    display: flex;
    gap: 10px;
  }
  input {
    -webkit-user-select: text;
    user-select: text;
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    background: var(--inset-bg);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    color: var(--text-strong);
    font-family: var(--font-ui);
    font-weight: 400;
    font-size: 16px;
    letter-spacing: 0.02em;
    transition: border-color 120ms ease;
  }
  input::placeholder {
    color: var(--text-faint);
  }
  input:focus {
    outline: none;
    border-color: var(--text-dim);
  }
  .controls {
    display: grid;
    grid-template-columns: 1.3fr 1.15fr 0.9fr;
    gap: 22px;
    margin: 26px -36px 0;
    padding: 20px 36px 0;
    border-top: 1px solid var(--line);
    text-align: left;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .heading {
    padding-bottom: 6px;
    margin-bottom: 2px;
    border-bottom: 1px solid var(--line);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .keycap {
    min-width: 22px;
    height: 22px;
  }
  .keycap.wide {
    min-width: 72px;
  }
  .label {
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text-dim);
  }
  .hint {
    margin: 20px 0 0;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text-faint);
  }
  @media (--slim) {
    .panel {
      padding: 22px 20px 18px;
    }
    .controls,
    .touch-help {
      margin-left: -20px;
      margin-right: -20px;
      padding-left: 20px;
      padding-right: 20px;
    }
    .controls {
      grid-template-columns: 1fr 1fr;
    }
    .col-pilot {
      grid-column: 1 / -1;
    }
    .tagline {
      font-size: 11px;
    }
  }
</style>
