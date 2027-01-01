<script lang="ts">
  import { CORE_BLAST_FUSE_MS, FINE_ORES, WRECKAGE_LIFETIME_MS } from "@openspace/shared";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onRespawn }: { onRespawn: () => void } = $props();

  /** The fine ores that are in the wreck. */
  const wreckOres = $derived(FINE_ORES.map((ore, i) => ({ ore, n: hud.wreckOres[i] ?? 0 })).filter((o) => o.n > 0));

  let now = $state(performance.now());
  /** Hold the panel back so the pilot sees their core go up, and whom it takes
   *  along. */
  const REVEAL_DELAY_MS = CORE_BLAST_FUSE_MS + 700;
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
      <div class="head">
      <h2 class="kicker display">Ship destroyed</h2>
      {#if hud.killedBy}
        <div class="by">
          by <span class="killer" style:color={hud.killedBy.color}>{hud.killedBy.name}</span>
        </div>
      {/if}
      </div>
      {#if hud.lastRun}
        <dl class="run">
          <div><dt>Survived</dt><dd>{clock(hud.lastRun.seconds)}</dd></div>
          <div><dt>Kills</dt><dd>{hud.lastRun.kills}</dd></div>
          <div><dt>Ship value</dt><dd class="minerals">{hud.lastRun.peak}</dd></div>
        </dl>
        <p class="cell best" class:record={hud.lastRun.record}>
          {hud.lastRun.record ? "Your biggest ship yet" : `Your best is ${hud.lastRun.best}`}
        </p>
      {/if}
      <div class="cell">
      {#if (hud.wreckCredits > 0 || hud.wreckDrones > 0 || wreckOres.length > 0) && wreckSecondsLeft > 0}
        <p class="wreck">
          {#if hud.wreckCredits > 0 || wreckOres.length > 0}
            Your wreck holds <span class="minerals">{hud.wreckCredits.toLocaleString("en-US")}</span>
            minerals{#each wreckOres as { ore, n } (ore)}, <span class="ore {ore}">{n.toLocaleString("en-US")} {ore}</span>{/each}{hud.wreckDrones > 0 ? " and your surviving drones" : ""}.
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
      </div>
      <button type="button" class="btn btn-primary" onclick={onRespawn}>
        Respawn{#if !isTouch}<Key k="Enter" />{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .panel {
    width: min(420px, calc(100vw - 32px));
    box-sizing: border-box;
  }
  /* Cells from edge to edge, down to the button. */
  .panel > :global(* + *) {
    border-top: 1px solid var(--line);
  }
  .head {
    padding: 26px 28px 22px;
  }
  .kicker {
    margin: 0;
    font-size: 36px;
    color: var(--danger);
  }
  .by {
    margin-top: 10px;
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text-dim);
  }
  .killer {
    font-weight: 600;
  }
  .run {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    margin: 0;
  }
  .run > div {
    padding: 13px 8px 13px 16px;
  }
  .run > div:first-child {
    padding-left: 28px;
  }
  .run > div + div {
    border-left: 1px solid var(--line);
  }
  .run dt {
    font-family: var(--font-ui);
    font-size: var(--label-size);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--text-faint);
  }
  .run dd {
    margin: 5px 0 0;
    font-family: var(--font-num);
    font-size: 20px;
    font-weight: 600;
    line-height: 1;
    color: var(--text-strong);
  }
  .run dd.minerals {
    color: var(--mineral);
  }
  .cell {
    margin: 0;
    padding: 16px 28px;
    font-family: var(--font-ui);
  }
  .best {
    padding-top: 10px;
    padding-bottom: 10px;
    font-size: 11px;
    color: var(--text-dim);
  }
  .best.record {
    color: var(--mineral);
  }
  .wreck {
    margin: 0 0 8px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--text);
  }
  .where {
    margin: 0;
    font-size: 11px;
    line-height: 1.5;
    color: var(--text-dim);
  }
  .minerals {
    font-family: var(--font-num);
    font-weight: 600;
    color: var(--mineral);
  }
  .ore {
    font-family: var(--font-num);
    font-weight: 600;
  }
  .ore.jade {
    color: var(--jade);
  }
  .ore.cobalt {
    color: var(--cobalt);
  }
  .ore.ruby {
    color: var(--ruby);
  }
  .ore.iron {
    color: var(--iron);
  }
  .secs {
    font-family: var(--font-num);
    font-weight: 600;
    color: var(--text-strong);
  }
  .btn {
    width: 100%;
    height: 48px;
  }
  @media (--short) {
    .head {
      padding: 14px 28px 12px;
    }
    .kicker {
      font-size: 28px;
    }
    .by {
      margin-top: 5px;
    }
    .cell {
      padding-top: 10px;
      padding-bottom: 10px;
    }
    .best {
      display: none;
    }
    .run > div {
      padding-top: 9px;
      padding-bottom: 9px;
    }
    .btn {
      height: 44px;
    }
  }
</style>
