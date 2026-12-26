<script lang="ts">
  import { WRECKAGE_LIFETIME_MS } from "@openspace/shared";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onRespawn }: { onRespawn: () => void } = $props();

  let now = $state(performance.now());
  /** Hold the panel back so the pilot sees their ship come apart. */
  const REVEAL_DELAY_MS = 1100;
  let revealed = $state(false);

  // While dead: tick the wreck countdown and accept Enter/Space to respawn.
  $effect(() => {
    if (!hud.isDead) return;
    now = performance.now();
    const reveal = window.setTimeout(() => (revealed = true), REVEAL_DELAY_MS);
    const timer = window.setInterval(() => (now = performance.now()), 250);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.repeat || !revealed) return;
      if (ev.code === "Enter" || ev.code === "Space") {
        ev.preventDefault();
        onRespawn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(reveal);
      revealed = false;
      window.removeEventListener("keydown", onKey);
    };
  });

  function clock(seconds: number): string {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  let wreckSecondsLeft = $derived(
    Math.max(0, Math.ceil((WRECKAGE_LIFETIME_MS - (now - hud.diedAt)) / 1000)),
  );
</script>

{#if hud.isDead && revealed}
  <div class="scrim death">
    <div class="modal panel">
      <div class="kicker">Ship destroyed</div>
      {#if hud.killedBy}
        <div class="by">
          by <span class="killer" style:color={hud.killedBy.color}>{hud.killedBy.name}</span>
        </div>
      {/if}
      {#if hud.lastRun}
        <dl class="run">
          <div><dt>Survived</dt><dd>{clock(hud.lastRun.seconds)}</dd></div>
          <div><dt>Kills</dt><dd>{hud.lastRun.kills}</dd></div>
          <div><dt>Ship value</dt><dd class="minerals">{hud.lastRun.peak}</dd></div>
        </dl>
        <p class="best" class:record={hud.lastRun.record}>
          {hud.lastRun.record ? "Your biggest ship yet" : `Your best is ${hud.lastRun.best}`}
        </p>
      {/if}
      {#if (hud.wreckCredits > 0 || hud.wreckDrones > 0) && wreckSecondsLeft > 0}
        <p class="wreck">
          {#if hud.wreckCredits > 0}
            Your wreck holds <span class="minerals">{hud.wreckCredits.toLocaleString("en-US")}</span>
            minerals{hud.wreckDrones > 0 ? " and your surviving drones" : ""}.
          {:else}
            Your surviving drones are circling your wreck.
          {/if}
          Fly back within
          <span class="secs">{wreckSecondsLeft}s</span> to reclaim it.
        </p>
      {:else}
        <p class="wreck">Nothing was left in your wreck.</p>
      {/if}
      <p class="where">
        You'll respawn near the center of the arena with a bare core.
      </p>
      <button type="button" class="btn btn-primary" onclick={onRespawn}>
        Respawn{#if !isTouch}<Key k="Enter" />{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .death {
    background: rgba(20, 20, 21, 0.72);
  }
  .panel {
    padding: 26px 34px 24px;
    width: min(380px, calc(100vw - 32px));
    box-sizing: border-box;
    text-align: center;
    border-color: rgba(216, 100, 126, 0.35);
  }
  .kicker {
    font-family: var(--font-ui);
    font-weight: 500;
    font-size: 16px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--danger);
  }
  .by {
    margin-top: 6px;
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text-dim);
  }
  .killer {
    font-weight: 600;
  }
  .run {
    display: flex;
    justify-content: center;
    gap: 26px;
    margin: 18px 0 0;
  }
  .run dt {
    font-family: var(--font-ui);
    font-size: 9px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  .run dd {
    margin: 3px 0 0;
    font-family: var(--font-num);
    font-size: 20px;
    font-weight: 600;
    color: var(--text-strong);
  }
  .run dd.minerals {
    color: var(--mineral);
  }
  .best {
    margin: 8px 0 0;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text-dim);
  }
  .best.record {
    color: var(--mineral);
  }
  .wreck {
    margin: 16px 0 6px;
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.6;
    color: var(--text);
  }
  .where {
    margin: 0 0 20px;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--text-dim);
  }
  .minerals {
    font-family: var(--font-num);
    font-weight: 600;
    color: var(--mineral);
  }
  .secs {
    font-family: var(--font-num);
    font-weight: 600;
    color: var(--text-strong);
  }
</style>
