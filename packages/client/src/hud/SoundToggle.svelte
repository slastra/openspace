<script lang="ts">
  import { sfx } from "../audio.js";
  import { hud } from "./hudState.svelte.js";

  function toggle(ev: PointerEvent) {
    ev.preventDefault();
    sfx.unlock();
    hud.muted = sfx.toggleMute();
  }

  function toggleMusic(ev: PointerEvent) {
    ev.preventDefault();
    sfx.unlock();
    hud.musicOff = sfx.toggleMusic();
  }
</script>

<div class="sounds">
<button
  type="button"
  class="sound hud-panel"
  class:muted={hud.muted}
  aria-label={hud.muted ? "Unmute sound (M)" : "Mute sound (M)"}
  title={hud.muted ? "Unmute (M)" : "Mute (M)"}
  onpointerdown={toggle}
>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9h4l5-4v14l-5-4H4z" />
    {#if hud.muted}
      <path class="stroke" d="M16 9l5 6M21 9l-5 6" />
    {:else}
      <path class="stroke" d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
    {/if}
  </svg>
</button>
<button
  type="button"
  class="sound hud-panel"
  class:muted={hud.muted || hud.musicOff}
  aria-label={hud.musicOff ? "Play music (N)" : "Stop music (N)"}
  title={hud.musicOff ? "Music on (N)" : "Music off (N)"}
  onpointerdown={toggleMusic}
>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path class="stroke" d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" />
    {#if hud.musicOff}<path class="stroke" d="M4 4l16 17" />{/if}
  </svg>
</button>
</div>

<style>
  .sounds {
    position: absolute;
    top: calc(var(--gutter-top) + 228px);
    right: var(--gutter-x);
    display: flex;
    gap: 6px;
  }
  .sound {
    position: static;
    width: 34px;
    height: 34px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    cursor: pointer;
    color: var(--text);
    touch-action: none;
  }
  .sound:hover {
    color: var(--text-strong);
  }
  .sound.muted {
    color: var(--text-faint);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
  }
  .stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  /* Portrait: under the minimap. Landscape: beside it. */
  @media (--narrow) {
    .sounds {
      top: calc(var(--gutter-top) + var(--strip-h) + 8px + var(--minimap-size) + 8px);
    }
    .sound {
      width: 44px;
      height: 44px;
    }
  }
  @media (--short) {
    .sounds {
      top: var(--gutter-top);
      right: calc(var(--gutter-x) + var(--minimap-size) + 8px);
      flex-direction: column;
    }
    .sound {
      width: 44px;
      height: 44px;
    }
  }
</style>
