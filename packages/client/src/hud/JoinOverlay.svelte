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

  const keepFocus = (ev: Event) => ev.preventDefault();

  function submit(ev: Event) {
    ev.preventDefault();
    const trimmed = name.trim().slice(0, 16);
    onSubmit(trimmed.length > 0 ? trimmed : "Pilot");
  }

  type Keys = ReadonlyArray<readonly [string, string]>;
  // What a first game takes. The build and drone cards show their own keys in
  // play, so the rest waits behind "All".
  const BASICS: Keys = [
    ["[Mouse]", "Steer"],
    ["[Click]", "Attack or mine"],
    ["[Space]", "Hold to jump"],
    ["[S]", "Launch a miner"],
    ["[Q]", "Build hull"],
    ["[X]", "Recycle a part"],
  ];
  // Three columns of about the same height.
  const ALL: ReadonlyArray<ReadonlyArray<{ title: string; keys: Keys }>> = [
    [
      {
        title: "Fly",
        keys: [
          ["[Mouse]", "Steer"],
          ["[Click]", "Attack or mine"],
          ["[Space]", "Hold to jump"],
          ["[Wheel]", "Zoom"],
          ["[RightClick]", "Drag for emotes"],
        ],
      },
      {
        title: "Sound",
        keys: [
          ["[M]", "Game sounds"],
          ["[N]", "Music"],
        ],
      },
      {
        title: "Allies",
        keys: [
          ["[J]", "Join who asks"],
          ["[K]", "Decline"],
        ],
      },
    ],
    [
      {
        title: "Build",
        keys: [
          ["[Q]", "Hull"],
          ["[W]", "Armor"],
          ["[E]", "Turret"],
          ["[R]", "Drone bay"],
          ["[T]", "Medbay"],
          ["[Y]", "Engine"],
          ["[U]", "Cannon"],
          ["[O]", "Shield"],
          ["[X]", "Recycle"],
          ["[Esc]", "Cancel"],
        ],
      },
    ],
    [
      {
        title: "Drones",
        keys: [
          ["[A]", "Rammer"],
          ["[S]", "Miner"],
          ["[D]", "Gunner"],
          ["[F]", "Laser"],
          ["[G]", "Repair"],
          ["[H]", "Shielder"],
        ],
      },
      {
        title: "Cores",
        keys: [
          ["[1]-[4]", "Repair"],
          ["[I]", "Upgrade"],
          ["[C]", "Heal"],
        ],
      },
    ],
  ];
  let showAll = $state(false);
  const TOUCH_CONTROLS: ReadonlyArray<readonly [string, string]> = [
    ["Hold", "Steer toward your finger"],
    ["Tap", "Attack a ship or mine a rock"],
    ["Pinch", "Zoom"],
    ["Build", "Pick a card, tap your ship"],
    ["Jump", "Hold, aim, let go"],
    ["Recycle", "Turn a part into minerals"],
    ["Core", "Win, repair and place"],
    ["Rank", "Tap to see other pilots"],
  ];
</script>

<div class="scrim join" class:still={!isTouch}>
  <form class="modal panel" onsubmit={submit}>
    <div class="brand">
      <h1 class="wordmark">open<span>space</span></h1>
      <p class="tagline serif">Build your ship. Launch your drones. Take the arena.</p>
    </div>

    <div class="join-row">
      <label class="field">
        <span class="hud-label">Pilot name</span>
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
      </label>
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
    {:else}
      <section class="controls">
        <div class="controls-head">
          <span class="hud-label">Controls</span>
          <!-- Clicking keeps the cursor in the name, so Enter still launches. -->
          <div class="views" role="group" aria-label="Which controls to show">
            <button type="button" aria-pressed={!showAll} onmousedown={keepFocus} onclick={() => (showAll = false)}>Basics</button>
            <button type="button" aria-pressed={showAll} onmousedown={keepFocus} onclick={() => (showAll = true)}>All</button>
          </div>
        </div>
        {#if showAll}
          <div class="all">
            {#each ALL as groups, i (i)}
              <div class="col">
                {#each groups as { title, keys } (title)}
                  <div class="group">
                    <div class="hud-label heading">{title}</div>
                    {#each keys as [k, label] (k)}
                      <div class="row">
                        <span class="keys"><KeyText text={k} /></span>
                        <span class="label">{label}</span>
                      </div>
                    {/each}
                  </div>
                {/each}
                <div class="left-over hatch" aria-hidden="true"></div>
              </div>
            {/each}
          </div>
        {:else}
          <div class="basics">
            {#each BASICS as [k, label] (k)}
              <div class="tile">
                <span class="tile-key"><KeyText text={k} /></span>
                <span class="tile-label">{label}</span>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    {/if}
    <footer class="hint">Launch a few miners first, then spend what they bring in on your ship.</footer>
  </form>
</div>

<style>
  .join {
    background: linear-gradient(90deg, rgba(0, 0, 0, 0) 25%, rgba(0, 0, 0, 0.6) 62%);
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
  /* The top stays put when the list of controls opens, so the switch stays
   * under the cursor. Centered for the open one, about 640px tall. */
  .join.still {
    align-items: flex-start;
    padding-top: max(16px, calc(50vh - 320px));
  }
  /* One sheet, ruled into cells from edge to edge. */
  .panel {
    --pad: 32px;
    width: min(640px, calc(100vw - 32px));
    box-sizing: border-box;
  }
  .panel > :global(* + *) {
    border-top: 1px solid var(--line);
  }
  .brand {
    padding: 30px var(--pad) 26px;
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
    margin: 16px 0 0;
    font-size: 21px;
    font-weight: 400;
    text-wrap: balance;
    color: var(--text);
  }
  .join-row {
    display: flex;
  }
  .field {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px var(--pad) 8px;
    cursor: text;
  }
  .field:focus-within {
    background: var(--surface);
  }
  input {
    -webkit-user-select: text;
    user-select: text;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    padding: 4px 0;
    background: none;
    border: 0;
    color: var(--text-strong);
    font-family: var(--font-ui);
    font-weight: 400;
    font-size: 18px;
  }
  input::placeholder {
    color: var(--text-faint);
  }
  input:focus {
    outline: none;
  }
  .join-row .btn {
    flex: none;
    min-width: 168px;
    font-size: 13px;
  }
  .controls-head {
    display: flex;
    align-items: stretch;
    justify-content: space-between;
    height: 34px;
    padding-left: var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .controls-head .hud-label {
    align-self: center;
  }
  .views {
    display: flex;
  }
  .views button {
    min-width: 84px;
    margin: 0;
    padding: 0 12px;
    background: none;
    border: solid var(--line);
    border-width: 0 0 0 1px;
    font-family: var(--font-ui);
    font-stretch: inherit;
    font-size: 11px;
    color: var(--text-dim);
    cursor: pointer;
    transition:
      background 120ms ease,
      color 120ms ease;
  }
  .views button:hover {
    color: var(--text-strong);
  }
  .views button[aria-pressed="true"] {
    background: var(--control);
    color: var(--accent-hi);
  }
  .views button:focus-visible {
    outline: 1px solid var(--text-dim);
    outline-offset: -1px;
  }
  /* The gaps are the rules: whatever is behind the cells shows through. */
  .basics,
  .all {
    display: grid;
    gap: 1px;
    background: var(--line);
  }
  .basics {
    --key: 26px;
    grid-template-columns: repeat(3, 1fr);
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 22px 6px 18px;
    background: var(--bg);
  }
  .tile-key {
    display: flex;
    height: var(--key);
  }
  .tile-label {
    font-family: var(--font-ui);
    font-size: 11px;
    text-align: center;
    color: var(--text);
  }
  .all {
    /* The longest column ends on the footer's line. */
    margin-bottom: -1px;
    --key: 20px;
    grid-template-columns: 1.2fr 1fr 1fr;
  }
  .col {
    display: flex;
    flex-direction: column;
    background: var(--bg);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 14px 16px 15px;
  }
  .col:first-child .group {
    padding-left: var(--pad);
  }
  .group + .group {
    border-top: 1px solid var(--line);
  }
  /* What a shorter column leaves over. */
  .left-over {
    flex: 1;
    border-top: 1px solid var(--line);
  }
  .heading {
    padding-bottom: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  /* As wide as the widest in the column, so the words line up. */
  .keys {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-width: 32px;
    font-size: 11px;
    color: var(--text-dim);
  }
  .col:first-child .keys {
    min-width: 30px;
  }
  .col:last-child .keys {
    min-width: 54px;
  }
  /* What a finger does: words, not keys. */
  .touch-help {
    --key: 20px;
  }
  .touch-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px var(--pad);
  }
  .touch-row + .touch-row {
    border-top: 1px solid var(--line-soft);
  }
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
  .hint {
    padding: 13px var(--pad);
    font-family: var(--font-ui);
    font-size: 11px;
    text-wrap: balance;
    color: var(--text-dim);
  }
  @media (--slim) {
    .panel {
      --pad: 20px;
    }
    .brand {
      padding: 22px var(--pad) 20px;
    }
    .tagline {
      margin-top: 12px;
      font-size: 17px;
    }
    .join-row .btn {
      min-width: 116px;
    }
    .all {
      grid-template-columns: 1fr 1fr;
    }
    .col:first-child {
      grid-column: 1 / -1;
    }
  }
  /* Landscape phones: all of it on one screen, the help in two columns. */
  @media (--short) {
    .brand {
      padding: 14px var(--pad) 12px;
    }
    .wordmark {
      font-size: 26px;
    }
    .tagline {
      margin-top: 6px;
      font-size: 16px;
    }
    .field {
      padding-top: 8px;
      padding-bottom: 4px;
    }
    .touch-help {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    .touch-row {
      gap: 9px;
      padding: 6px 16px;
    }
    .touch-row:nth-child(odd) {
      padding-left: var(--pad);
      border-right: 1px solid var(--line-soft);
    }
    .touch-row:nth-child(2) {
      border-top: 0;
    }
    .hint {
      padding-top: 9px;
      padding-bottom: 9px;
    }
  }
</style>
