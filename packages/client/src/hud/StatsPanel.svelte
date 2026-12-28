<script lang="ts">
  import { NAMED_EVERY } from "@openspace/shared";
  import Wordmark from "./Wordmark.svelte";
  import { hud } from "./hudState.svelte.js";
  import { onMount } from "svelte";
  import { Tween } from "svelte/motion";
  import { cubicOut } from "svelte/easing";
  import PilotStrip from "./PilotStrip.svelte";
  import SoundToggle from "./SoundToggle.svelte";
  import SuggestBox from "./SuggestBox.svelte";

  /** Minerals run up and down to the new total instead of switching to it. */
  const shown = new Tween(hud.minerals, { duration: 260, easing: cubicOut });
  $effect(() => {
    void shown.set(hud.minerals);
  });

  let { onSuggest }: { onSuggest: (text: string) => Promise<boolean> } = $props();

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

<!-- The bar along the top: a row of cells, and under them the pilots' strip. -->
<header class="stats" class:alarm={hud.hp > 0 && hpPct <= 35} style:--team={teamColor}>
  <div class="cell name" aria-hidden="true"><Wordmark size={15} gap={6} line={1} /></div>
  <!-- On a compact screen the rank is the button that opens the pilot list. -->
  <button
    type="button"
    class="cell place"
    aria-label={place > 0 ? `Rank ${place} of ${hud.players.length}. Show pilots` : "Show pilots"}
    aria-expanded={hud.pilotsOpen}
    onpointerdown={togglePilots}
  >
    <span class="hud-label">Rank</span>
    <span class="place-value">
      {#if place > 0}#{place}<span class="of">/{hud.players.length}</span>{:else}–{/if}
    </span>
  </button>

  <div class="cell minerals">
    <span class="hud-label">Minerals</span>
    <span class="amount">
    <!-- One gem of render/minerals.ts. -->
    <svg class="crystal" viewBox="1 1 14 14" aria-hidden="true">
      <path fill="#45291e" stroke="#45291e" stroke-width="1.2" stroke-linejoin="round" d="M13.1 1.8 7.4 3.4 3.1 8.6 2.8 14.1 8.8 12.9 12.7 8.1Z" />
      <path fill="#fae6cf" d="M13.1 1.8 8.7 6.9 7.4 3.4ZM8.7 6.9 5.3 11 3.1 8.6 7.4 3.4Z" />
      <path fill="#efc7a2" d="M2.8 14.1 3.1 8.6 5.3 11Z" />
      <path fill="#c98a60" d="M13.1 1.8 11.1 8 8.7 6.9ZM11.1 8 7.2 12.7 5.3 11 8.7 6.9Z" />
      <path fill="#8a553a" d="M2.8 14.1 5.3 11 7.2 12.7ZM13.1 1.8 12.7 8.1 8.8 12.9 2.8 14.1 7.2 12.7 11.1 8Z" />
    </svg>
    <span class="mineral-value" bind:this={mineralEl}>{Math.round(shown.current).toLocaleString("en-US")}</span>
    </span>
  </div>

  <div class="cell threat" class:high={hud.threat >= NAMED_EVERY} title="Sink a Dreadnought or a named boss to raise it. Your best: {hud.bestThreat}">
    <span class="hud-label">Threat</span>
    <span class="threat-value">{hud.threat}{#if hud.bestThreat > hud.threat}<span class="of best">best {hud.bestThreat}</span>{/if}</span>
  </div>

  <div class="cell fleet">
    <span class="hud-label">Drones out</span>
    <span class="fleet-value">{launched}<span class="of">/{hud.fleetSize}</span></span>
  </div>

  <div class="meters">
    <div class="cell meter">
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

    <div class="cell meter">
      <div class="meter-head">
        <span class="hud-label">Supply</span>
        <span class="num">{hud.supplyUsed}<span class="dim">/{hud.supplyCap}</span></span>
      </div>
      <div class="track">
        <div class="fill supply {supplyState}" style:width="{supplyPct}%"></div>
      </div>
    </div>

    <div class="cell meter">
      <div class="meter-head">
        <span class="hud-label">Speed</span>
        <span class="num" class:limping={hud.speed.limping}>{hud.speed.percent}<span class="dim">%</span></span>
      </div>
      <div class="track">
        <div class="fill supply" class:high={hud.speed.percent < 60} class:full={hud.speed.limping} style:width="{Math.min(100, hud.speed.percent)}%"></div>
      </div>
    </div>
  </div>

  <div class="tools">
    <SuggestBox {onSuggest} />
    <SoundToggle />
  </div>
  <div class="strip"><PilotStrip /></div>
</header>

<style>
  .stats {
    /* Shields show in a pale tint of your own color, the same mix as
     * shieldTint() on the canvas. */
    --shield: color-mix(in srgb, var(--team, var(--text)) 55%, white);
    position: absolute;
    inset: 0 0 auto;
    height: var(--top-bar-h);
    padding: var(--safe-t) var(--safe-r) 0 var(--safe-l);
    box-sizing: border-box;
    display: grid;
    grid-template-columns: var(--side-w) auto auto auto minmax(0, 1fr) auto 96px;
    grid-template-rows: minmax(0, 1fr) 3px;
    grid-template-areas:
      "name place minerals threat meters fleet tools"
      "strip strip strip strip strip strip strip";
    background: var(--panel-bg);
    pointer-events: none;
    user-select: none;
    z-index: 7;
  }
  .cell {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    box-sizing: border-box;
    padding: 0 16px;
    border-right: 1px solid var(--line);
  }
  /* The wordmark in small. */
  .name {
    grid-area: name;
    flex-direction: row;
    align-items: center;
    justify-content: center;
  }
  /* Centered on its letters: the foot of the p hangs below them. */
  .name :global(svg) {
    margin-bottom: calc(-1 * var(--descent));
  }
  .place {
    grid-area: place;
    align-items: flex-start;
    min-width: 84px;
    margin: 0;
    background: none;
    border-width: 0 1px 0 0;
    color: inherit;
    font: inherit;
    font-stretch: inherit;
    text-align: left;
    touch-action: none;
  }
  .minerals {
    grid-area: minerals;
    min-width: 116px;
  }
  .amount {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .threat {
    grid-area: threat;
    min-width: 84px;
  }
  .fleet {
    grid-area: fleet;
    min-width: 116px;
  }
  .meters {
    grid-area: meters;
    display: grid;
    grid-template-columns: 1.5fr 1fr 1fr;
    min-width: 0;
  }
  .meter {
    gap: 7px;
  }
  .tools {
    grid-area: tools;
    display: grid;
    grid-template-columns: 1fr 1fr;
    pointer-events: auto;
  }
  .tools > :global(* + *) {
    border-left: 1px solid var(--line);
  }
  .strip {
    grid-area: strip;
    display: flex;
    margin: 0 calc(-1 * var(--safe-r)) 0 calc(-1 * var(--safe-l));
  }
  .place-value,
  .fleet-value,
  .threat-value,
  .mineral-value {
    font-family: var(--font-num);
    font-weight: 600;
    font-size: 17px;
    line-height: 1;
    color: var(--text-strong);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .mineral-value {
    color: var(--mineral);
  }
  .threat.high .threat-value {
    color: var(--danger);
  }
  .threat .best {
    margin-left: 6px;
  }
  .of {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-faint);
    margin-left: 2px;
  }
  .crystal {
    width: 15px;
    height: 15px;
    flex: none;
  }
  .mineral-value:global(.bump) {
    animation: mineral-pulse 320ms ease-out;
  }
  @keyframes mineral-pulse {
    0% {
      color: #ffffff;
    }
  }
  .meter-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .num {
    font-family: var(--font-num);
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    color: var(--text-strong);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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
    height: 4px;
    background: var(--control);
    overflow: hidden;
  }
  .track:global(.hit) {
    animation: hull-hit 420ms ease-out;
  }
  @keyframes hull-hit {
    0% {
      background: var(--danger);
    }
  }
  .stats.alarm .meter:first-child {
    animation: alarm 1.14s ease-in-out infinite;
  }
  @keyframes alarm {
    50% {
      background: var(--danger-soft);
    }
  }
  .fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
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
  /* The name is the first to go. */
  @media (--crowded) {
    .stats {
      grid-template-columns: auto auto auto minmax(0, 1fr) auto 96px;
      grid-template-areas:
        "place minerals threat meters fleet tools"
        "strip strip strip strip strip strip";
    }
    .name {
      display: none;
    }
    .cell {
      padding: 0 12px;
    }
    .minerals,
    .fleet {
      min-width: 92px;
    }
  }
  /* Phones: the numbers without their labels, and the rank is a button. */
  @media (--compact) {
    .place {
      min-width: 64px;
      pointer-events: auto;
      cursor: pointer;
    }
    .place[aria-expanded="true"] {
      background: var(--control);
    }
    .place .hud-label,
    .minerals .hud-label {
      display: none;
    }
    .minerals {
      min-width: 0;
    }
    .place-value,
    .fleet-value,
    .threat-value,
    .mineral-value {
      font-size: 15px;
    }
    .threat {
      min-width: 0;
    }
    .threat .best {
      display: none;
    }
    .num {
      font-size: 11px;
    }
  }
  /* Portrait: the meters in a row of their own. */
  @media (--narrow) {
    .stats {
      grid-template-columns: auto minmax(0, 1fr) auto auto 80px;
      grid-template-rows: 44px minmax(0, 1fr) 3px;
      grid-template-areas:
        "place minerals threat fleet tools"
        "meters meters meters meters meters"
        "strip strip strip strip strip";
    }
    .fleet,
    .threat {
      gap: 3px;
      padding-inline: 8px;
    }
    .minerals {
      padding-inline: 10px 6px;
    }
    .fleet .hud-label,
    .threat .hud-label {
      font-size: 8px;
      letter-spacing: 0.08em;
      white-space: nowrap;
    }
    .fleet {
      min-width: 0;
    }
    .meters {
      grid-template-columns: 1.4fr 1fr 1fr;
      border-top: 1px solid var(--line);
    }
    .meter {
      gap: 6px;
    }
    .meter:last-child {
      border-right: 0;
    }
  }
  /* Landscape: one slim row. */
  @media (--short) {
    .stats {
      grid-template-columns: auto auto auto minmax(0, 1fr) auto 96px;
    }
    .fleet {
      min-width: 64px;
    }
    .threat .hud-label,
    .fleet .hud-label {
      font-size: 8px;
      letter-spacing: 0.08em;
      white-space: nowrap;
    }
    .cell {
      padding: 0 10px;
      gap: 3px;
    }
    .meter {
      gap: 5px;
    }
    /* No room for three: the bar already shows the proportion. */
    .dim {
      display: none;
    }
  }
</style>
