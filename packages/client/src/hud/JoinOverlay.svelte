<script lang="ts">
  import { untrack } from "svelte";
  import Key from "./Key.svelte";
  import KeyText from "./KeyText.svelte";
  import { isTouch } from "./device.js";

  let { initialName = "", onSubmit }: { initialName?: string; onSubmit: (name: string) => void } =
    $props();

  // Capture initialName exactly once at mount — the overlay is created fresh
  // per session, so prop reactivity would never matter here.
  let name = $state(untrack(() => initialName));
  let inputEl: HTMLInputElement;

  $effect(() => {
    // Not on touch: the keyboard would cover how to play.
    if (isTouch) return;
    inputEl?.focus();
    inputEl?.select();
  });

  function submit(ev: Event) {
    ev.preventDefault();
    const trimmed = name.trim().slice(0, 16);
    onSubmit(trimmed.length > 0 ? trimmed : "Pilot");
  }

  // What a first game takes. The build and drone cards show their own keys in
  // play, so the rest waits behind "All controls".
  const FIRST_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["[Mouse]", "Steer"],
    ["[Click]", "Attack or mine"],
    ["[Space]", "Hold to charge a jump"],
    ["[S]", "Launch a miner"],
    ["[Q]", "Build more hull"],
    ["[X]", "Recycle a part"],
  ];
  const MOVE_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["[Mouse]", "Steer"],
    ["[Click]", "Attack or mine"],
    ["[Space]", "Hold to charge a jump"],
    ["[Wheel]", "Zoom"],
    ["[RightClick]", "Drag for emotes"],
    ["[X]", "Recycle a part"],
    ["[Esc]", "Cancel"],
    ["[1]-[4]", "Repair a core"],
    ["[I]", "Upgrade a core"],
    ["[C]", "Heal with a core"],
    ["[M]", "Mute"],
    ["[N]", "Music on or off"],
  ];
  let showAll = $state(false);
  const SPAWN_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["A", "Rammer"],
    ["S", "Miner"],
    ["D", "Gunner"],
    ["F", "Laser"],
    ["G", "Repair"],
    ["H", "Shielder"],
  ];
  const TOUCH_CONTROLS: ReadonlyArray<readonly [string, string]> = [
    ["Hold", "Steer toward your finger"],
    ["Tap", "Attack a ship or mine a rock"],
    ["Pinch", "Zoom"],
    ["Build", "Pick a card, tap your ship"],
    ["Jump", "Hold to charge, then let go"],
    ["Recycle", "Turn a part into minerals"],
    ["Core", "Win one, repair it, place it"],
    ["Rank", "Tap to see other pilots"],
  ];
  const BUILD_KEYS: ReadonlyArray<readonly [string, string]> = [
    ["Q", "Hull"],
    ["W", "Armor"],
    ["E", "Turret"],
    ["R", "Drone bay"],
    ["T", "Medbay"],
    ["Y", "Engine"],
    ["U", "Cannon"],
    ["O", "Shield generator"],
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
      <button type="submit" class="btn btn-primary">Launch{#if !isTouch}<Key k="Enter" />{/if}</button>
    </div>

    {#if isTouch}
      <div class="touch-help">
        {#each TOUCH_CONTROLS as [k, label] (k)}
          <div class="touch-row">
            <Key {k} />
            <span class="gesture" aria-hidden="true">{k}</span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
    {:else if !showAll}
      <div class="first">
        {#each FIRST_KEYS as [k, label] (k)}
          <div class="row">
            <span class="keys"><KeyText text={k} /></span>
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
            <span class="keys"><KeyText text={k} /></span>
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
      <div class="col col-build">
        <div class="hud-label heading">Build</div>
        {#each BUILD_KEYS as [k, label] (k)}
          <div class="row">
            <Key {k} />
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
      <div class="col col-spawn">
        <div class="hud-label heading">Drones</div>
        {#each SPAWN_KEYS as [k, label] (k)}
          <div class="row">
            <Key {k} />
            <span class="label">{label}</span>
          </div>
        {/each}
      </div>
    </div>
    {/if}
    {#if !isTouch}
      <button type="button" class="more" aria-expanded={showAll} onclick={() => (showAll = !showAll)}>
        {showAll ? "Just the basics" : "All controls"}
      </button>
    {/if}
    <footer class="hint">Launch a few miners first, then spend what they bring in on your ship.</footer>
  </form>
</div>

<style>
  .join {
    background: linear-gradient(90deg, rgba(20, 20, 21, 0) 25%, rgba(20, 20, 21, 0.6) 62%);
    /* Short screens (landscape phones): scroll instead of clipping. */
    overflow-y: auto;
    align-items: safe center;
    justify-content: center;
    padding: 16px 0;
    box-sizing: border-box;
    touch-action: pan-y;
  }
  /* Room beside the form: it moves over for the ship cruising past. */
  @media (min-width: 1151px) {
    .join {
      justify-content: flex-end;
      padding-right: 48px;
    }
  }
  .touch-help {
    --key: 20px;
    display: grid;
    grid-template-columns: 1fr;
    gap: 11px 24px;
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
    padding: 30px 36px 0;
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
  .first {
    --key: 21px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 24px;
    margin: 26px -36px 0;
    padding: 22px 36px 0;
    border-top: 1px solid var(--line);
  }
  .first .label {
    font-size: 12px;
    color: var(--text);
  }
  .more {
    display: block;
    margin: 18px auto 0;
    padding: 6px 12px;
    background: none;
    border: 0;
    border-radius: 4px;
    font-family: var(--font-ui);
    font-stretch: inherit;
    font-size: 11px;
    color: var(--text-dim);
    text-decoration: underline;
    text-decoration-color: var(--text-faint);
    text-underline-offset: 4px;
    cursor: pointer;
  }
  .more:hover {
    color: var(--text-strong);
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
  .controls {
    --key: 21px;
  }
  .keys {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 60px;
    font-size: 11px;
    color: var(--text-dim);
  }
  /* What a finger does: words, not keys. */
  .gesture {
    min-width: 56px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 600;
    color: var(--text);
  }
  .label {
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text-dim);
  }
  /* Runs edge to edge along the bottom of the card. */
  .hint {
    margin: 18px -36px 0;
    padding: 14px 36px;
    background: var(--inset-bg);
    border-top: 1px solid var(--line);
    border-radius: 0 0 7px 7px;
    font-family: var(--font-ui);
    font-size: 11px;
    text-align: center;
    text-wrap: balance;
    color: var(--text-dim);
  }
  @media (--slim) {
    .panel {
      padding: 22px 20px 0;
    }
    .controls,
    .first,
    .touch-help,
    .hint {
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
  /* Landscape phones: all of it on one screen, the help in two columns. */
  @media (--short) {
    .panel {
      padding-top: 16px;
    }
    .brand {
      margin-bottom: 12px;
    }
    .wordmark {
      font-size: 28px;
    }
    .tagline {
      margin-top: 6px;
    }
    .touch-help {
      grid-template-columns: 1fr 1fr;
      gap: 9px 20px;
      margin-top: 16px;
      padding-top: 14px;
    }
    .touch-row {
      gap: 9px;
    }
    .hint {
      margin-top: 14px;
      padding-top: 10px;
      padding-bottom: 10px;
    }
  }
</style>
