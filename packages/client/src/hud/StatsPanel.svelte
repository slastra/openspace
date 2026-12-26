<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import { onMount } from "svelte";
  import { Tween } from "svelte/motion";
  import { cubicOut } from "svelte/easing";

  /** Minerals run up and down to the new total instead of switching to it. */
  const shown = new Tween(hud.minerals, { duration: 260, easing: cubicOut });
  $effect(() => {
    void shown.set(hud.minerals);
  });

  let mineralEl: HTMLSpanElement;
  let hpEl: HTMLDivElement;
  let bumpTimer: number | null = null;
  let hitTimer: number | null = null;
  let lastHp = 0;

  // Re-fire the gold-pulse animation on every mineral increase. We toggle
  // a class off→on with a forced reflow between, so consecutive bumps each
  // restart the animation instead of merging.
  $effect(() => {
    void hud.mineralBumpToken;
    if (!mineralEl) return;
    mineralEl.classList.remove("bump");
    void mineralEl.offsetWidth;
    mineralEl.classList.add("bump");
    if (bumpTimer !== null) window.clearTimeout(bumpTimer);
    bumpTimer = window.setTimeout(() => mineralEl.classList.remove("bump"), 360);
  });

  // Same trick for the hull bar: flash red whenever HP drops.
  $effect(() => {
    const hp = hud.hp;
    const dropped = hp < lastHp && hp > 0;
    lastHp = hp;
    if (!dropped || !hpEl) return;
    hpEl.classList.remove("hit");
    void hpEl.offsetWidth;
    hpEl.classList.add("hit");
    if (hitTimer !== null) window.clearTimeout(hitTimer);
    hitTimer = window.setTimeout(() => hpEl.classList.remove("hit"), 420);
  });

  onMount(() => () => {
    if (bumpTimer !== null) window.clearTimeout(bumpTimer);
    if (hitTimer !== null) window.clearTimeout(hitTimer);
  });

  const pct = (v: number, max: number) => (max > 0 ? Math.max(0, Math.min(1, v / max)) * 100 : 0);

  let hpPct = $derived(pct(hud.hp, hud.maxHp));
  let shieldPct = $derived(pct(hud.shield, hud.maxShield));
  let supplyPct = $derived(pct(hud.supplyUsed, hud.supplyCap));
  let supplyState = $derived(
    hud.supplyCap > 0 && hud.supplyUsed >= hud.supplyCap ? "full" : supplyPct >= 90 ? "high" : "ok",
  );
  let launched = $derived(Object.values(hud.launchedCounts).reduce((sum, n) => sum + n, 0));
  let place = $derived(hud.players.findIndex((p) => p.isLocal) + 1);
  let teamColor = $derived(hud.players.find((p) => p.isLocal)?.color);

  function togglePilots(ev: PointerEvent) {
    ev.preventDefault();
    hud.pilotsOpen = !hud.pilotsOpen;
  }
</script>

<div class="stats hud-panel" class:alarm={hud.hp > 0 && hpPct <= 35} style:--team={teamColor}>
  <!-- On a compact screen the rank is the button that opens the pilot list. -->
  <button
    type="button"
    class="place"
    aria-label={place > 0 ? `Rank ${place} of ${hud.players.length}. Show pilots` : "Show pilots"}
    aria-expanded={hud.pilotsOpen}
    onpointerdown={togglePilots}
  >
    <span class="hud-label">Rank</span>
    <span class="place-value">
      {#if place > 0}#{place}<span class="of">/{hud.players.length}</span>{:else}–{/if}
    </span>
  </button>

  <div class="minerals">
    <!-- The crystal of render/minerals.ts, two of them. -->
    <svg class="crystal" viewBox="0 0 16 16" aria-hidden="true">
      <g transform="translate(11.2 9.6) rotate(28) scale(5.6)">
        <path d="M.04-1 .46-.36.36.62 0 .86-.36.62-.44-.42Z" />
        <path class="shade" d="M.04-1 .46-.36.36.62.16.76.2-.28Z" />
      </g>
      <g transform="translate(6.2 8.4) rotate(-6) scale(8)">
        <path d="M.04-1 .46-.36.36.62 0 .86-.36.62-.44-.42Z" />
        <path class="lit" d="M.04-1-.12-.3-.09.78-.36.62-.44-.42Z" />
        <path class="shade" d="M.04-1 .46-.36.36.62.16.76.2-.28Z" />
        <path class="shine" d="M.04-1-.12-.3.2-.28Z" />
      </g>
    </svg>
    <span class="mineral-value" bind:this={mineralEl}>{Math.round(shown.current).toLocaleString("en-US")}</span>
  </div>

  <div class="fleet">
    <span class="hud-label">Drones out</span>
    <span class="fleet-value">{launched}<span class="of">/{hud.fleetSize}</span></span>
  </div>

  <div class="meters">
    <div class="meter">
      <div class="meter-head">
        <span class="hud-label">Core</span>
        <span class="num">
          {Math.max(0, Math.round(hud.hp))}<span class="dim">/{hud.maxHp}</span>
          {#if hud.maxShield > 0}<span class="shield-num"> +{Math.round(hud.shield)}</span>{/if}
        </span>
      </div>
      <div class="track" bind:this={hpEl}>
        <div
          class="fill hp"
          class:warn={hpPct <= 50}
          class:crit={hpPct <= 25}
          style:width="{hpPct}%"
        ></div>
        {#if hud.maxShield > 0}
          <div class="fill shield" style:width="{shieldPct}%"></div>
        {/if}
      </div>
    </div>

    <div class="meter">
      <div class="meter-head">
        <span class="hud-label">Supply</span>
        <span class="num">{hud.supplyUsed}<span class="dim">/{hud.supplyCap}</span></span>
      </div>
      <div class="track thin">
        <div class="fill supply {supplyState}" style:width="{supplyPct}%"></div>
      </div>
    </div>

    <div class="meter">
      <div class="meter-head">
        <span class="hud-label">Speed</span>
        <span class="num" class:limping={hud.speed.limping}>{hud.speed.percent}<span class="dim">%</span></span>
      </div>
      <div class="track thin">
        <div class="fill supply" class:high={hud.speed.percent < 60} class:full={hud.speed.limping} style:width="{hud.speed.percent}%"></div>
      </div>
    </div>
  </div>
</div>

<style>
  .stats {
    /* Shields show in a pale tint of your own color, the same mix as
     * shieldTint() on the canvas. */
    --shield: color-mix(in srgb, var(--team, var(--text)) 55%, white);
    position: absolute;
    top: var(--gutter-top);
    right: var(--gutter-x);
    width: 208px;
    padding: 12px 14px 14px;
    box-sizing: border-box;
    pointer-events: none;
    user-select: none;
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas:
      "place fleet"
      "minerals minerals"
      "meters meters";
    gap: 10px;
  }
  .stats.alarm {
    animation: alarm 1.14s ease-in-out infinite;
  }
  @keyframes alarm {
    50% {
      border-color: var(--danger);
    }
  }
  .place {
    grid-area: place;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    margin: 0;
    padding: 0;
    background: none;
    border: 0;
    color: inherit;
    font: inherit;
    font-stretch: inherit;
    touch-action: none;
  }
  .fleet {
    grid-area: fleet;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }
  .minerals {
    grid-area: minerals;
  }
  .meters {
    grid-area: meters;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .place-value {
    font-family: var(--font-num);
    font-weight: 600;
    font-size: 26px;
    line-height: 1;
    color: var(--text-strong);
  }
  .of {
    font-size: 13px;
    color: var(--text-faint);
    margin-left: 2px;
  }
  .fleet-value {
    font-family: var(--font-num);
    font-weight: 600;
    font-size: 26px;
    line-height: 1;
    color: var(--text-strong);
  }
  .minerals {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    background: var(--inset-bg);
    border: 1px solid var(--line);
    border-radius: 4px;
  }
  .crystal {
    width: 18px;
    height: 18px;
    fill: var(--mineral);
  }
  .crystal .lit {
    fill: #f3d3b3;
  }
  .crystal .shade {
    fill: #ac7752;
  }
  .crystal .shine {
    fill: #fff1de;
  }
  .mineral-value {
    font-family: var(--font-num);
    font-weight: 600;
    font-size: 18px;
    color: var(--mineral);
    font-variant-numeric: tabular-nums;
  }
  .mineral-value:global(.bump) {
    animation: mineral-pulse 320ms ease-out;
  }
  @keyframes mineral-pulse {
    0% {
      color: #ffffff;
    }
  }
  .meter {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .meter-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .num {
    font-family: var(--font-num);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-strong);
    font-variant-numeric: tabular-nums;
  }
  .dim {
    color: var(--text-faint);
    font-weight: 500;
  }
  .limping {
    color: var(--danger);
  }
  .shield-num {
    color: var(--shield);
  }
  .track {
    position: relative;
    height: 6px;
    background: var(--line);
    border: 1px solid transparent;
    border-radius: 2px;
    overflow: hidden;
  }
  .track.thin {
    height: 3px;
  }
  .track:global(.hit) {
    animation: hull-hit 420ms ease-out;
  }
  @keyframes hull-hit {
    0% {
      border-color: var(--danger);
      background: var(--danger-soft);
    }
  }
  .fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 1px;
    transition: width 180ms ease-out;
  }
  .fill.hp {
    background: var(--ok);
  }
  .fill.hp.warn {
    background: var(--warn);
  }
  .fill.hp.crit {
    background: var(--danger);
  }
  .fill.shield {
    top: auto;
    height: 2px;
    background: var(--shield);
  }
  .fill.supply {
    background: var(--text-dim);
  }
  .fill.supply.high {
    background: var(--warn);
  }
  .fill.supply.full {
    background: var(--danger);
  }
  /* Compact screens: the same data as one slim strip along the top. */
  @media (--compact) {
    .stats {
      right: auto;
      left: var(--gutter-x);
      width: auto;
      align-items: center;
      gap: 6px 14px;
    }
    .place {
      flex-direction: row;
      align-items: center;
      align-self: stretch;
      min-height: 44px;
      padding: 0 12px;
      border-right: 1px solid var(--line);
      pointer-events: auto;
      cursor: pointer;
    }
    .place .hud-label {
      display: none;
    }
    .place[aria-expanded="true"] {
      background: var(--accent-soft);
    }
    .place-value,
    .fleet-value,
    .mineral-value {
      font-size: 16px;
    }
    .of {
      font-size: 11px;
    }
    .fleet {
      flex-direction: row;
      align-items: baseline;
      gap: 6px;
    }
    .minerals {
      padding: 0;
      background: none;
      border: 0;
      gap: 6px;
    }
    .meters {
      flex-direction: row;
      gap: 14px;
    }
    .meter {
      flex: 1 1 0;
      min-width: 56px;
    }
    .num {
      font-size: 11px;
      white-space: nowrap;
    }
  }
  /* Portrait: full width, numbers on top and the two bars under them. */
  @media (--narrow) {
    .stats {
      right: var(--gutter-x);
      padding: 0 10px 10px 0;
      grid-template-columns: auto 1fr auto;
      grid-template-areas:
        "place minerals fleet"
        "meters meters meters";
    }
    .meters {
      padding-left: 10px;
    }
  }
  /* Landscape: one row in the top-left, clear of the minimap and sound. */
  @media (--short) {
    .stats {
      height: var(--strip-h);
      max-width: calc(100vw - 2 * var(--gutter-x) - var(--minimap-size) - 44px - 16px);
      padding: 0 12px 0 0;
      grid-template-columns: auto auto auto minmax(0, 1fr);
      grid-template-areas: "place minerals fleet meters";
    }
    .meter {
      flex: 1 1 132px;
      max-width: 140px;
    }
    .meter-head {
      gap: 8px;
    }
    /* No room for three: the bar already shows the proportion. */
    .dim {
      display: none;
    }
  }
</style>
