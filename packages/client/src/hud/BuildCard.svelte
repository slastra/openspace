<script lang="ts">
  import { CORE_TYPE_META, FINE_ORES, type Price, fleetCore, fleetLevel } from "@openspace/shared";
  import { upgradeRows } from "../fleet-notes.js";
  import { CORE_CSS } from "./core-colors.js";
  import { hud, type BlockReason } from "./hudState.svelte.js";
  import { kindInfo } from "./kindInfo.js";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";

  let {
    kind,
    label,
    hotkey,
    price,
    onPress,
    onRelease,
  }: {
    kind: string;
    label: string;
    hotkey: string;
    /** What one more costs: gold, and for some kinds an ore as well. */
    price: Price;
    onPress: (code: string) => void;
    onRelease: (code: string) => void;
  } = $props();

  const code = $derived(`Key${hotkey}`);
  let held = false;

  // A press runs the same path as the hotkey: tap a module card to
  // toggle placement, hold a unit card to keep spawning.
  function down(ev: PointerEvent) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    held = true;
    onPress(code);
  }
  function up() {
    if (!held) return;
    held = false;
    onRelease(code);
  }

  let iconHost: HTMLDivElement;
  let installed = false;

  // The build-card art is a Pixi-extracted canvas keyed by kind. Inject it
  // into our slot once it's available; the canvas is created at startup.
  $effect(() => {
    if (installed || !iconHost) return;
    const canvas = hud.buildIcons.get(kind);
    if (!canvas) return;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    iconHost.replaceChildren(canvas);
    installed = true;
  });

  // Out-of-credits and out-of-supply cards just dim: whichever of gold and
  // ore is short loses its color (red would read as ruby), and pressing a
  // card with no supply left explains in the feed.
  const REASON_TEXT: Partial<Record<BlockReason, string>> = {
    limit: "Max",
  };

  // A drone's level comes from the ship's cores of the type that is its
  // family's (fleet.ts), and the card wears it in that core's color.
  const family = $derived(fleetCore(kind));
  let level = $derived(family ? fleetLevel(hud.fleet, kind) : 0);
  const info = $derived(kindInfo(kind, level));
  const upgrades = $derived(family ? upgradeRows(kind, level) : []);
  // Each of the two prices says by itself whether there is enough for it.
  let shortGold = $derived(hud.minerals < price.gold);
  let shortOre = $derived(price.ore !== null && (hud.ores[FINE_ORES.indexOf(price.ore)] ?? 0) < price.amount);
  // How much of each is still to come, for the tooltip.
  let lackGold = $derived(Math.max(0, price.gold - hud.minerals));
  let lackOre = $derived(price.ore === null ? 0 : Math.max(0, price.amount - (hud.ores[FINE_ORES.indexOf(price.ore)] ?? 0)));

  let count = $derived(hud.unitCounts[kind] ?? 0);
  let launched = $derived(hud.launchedCounts[kind] ?? 0);
  let reason = $derived<BlockReason | undefined>(hud.blocked[kind]);
  let placing = $derived(hud.placing === kind);

  let ready = $state(false);
  let wasShort = false;
  $effect(() => {
    const short = reason === "credits" || reason === "ore";
    const nowReady = wasShort && !short;
    wasShort = short;
    if (short) ready = false;
    if (nowReady) ready = true;
  });
</script>

<div
  class="card"
  class:blocked={reason !== undefined}
  class:placing
  class:two={price.ore !== null}
  style:--family={family ? CORE_CSS[family] : null}
  class:ready
  class:owned={count > 0}
  class:out={launched > 0}
  class:suggested={hud.tip?.kind === kind}
  onanimationend={() => (ready = false)}
  role="button"
  tabindex="-1"
  aria-label="{label} ({hotkey})"
  onpointerdown={down}
  onpointerup={up}
  onpointercancel={up}
  onlostpointercapture={up}
>
  {#if !isTouch}<span class="key"><Key k={hotkey} /></span>{/if}
  <span class="cost" class:short={shortGold}>{price.gold}</span>
  {#if price.ore}<span class="cost ore {price.ore}" class:short={shortOre}>{price.amount}</span>{/if}
  <div class="icon" bind:this={iconHost}></div>
  {#if level > 0}<span class="level" aria-label="Level {level}">{level}</span>{/if}
  {#if count > 0}<span class="count" class:launched={launched > 0}>{launched > 0 ? `${launched}/${count}` : count}</span>{/if}
  {#if reason && REASON_TEXT[reason]}
    <div class="footer reason">{REASON_TEXT[reason]}</div>
  {:else}
    <div class="footer name">{label}</div>
  {/if}
  <div class="tip" role="tooltip">
    <div class="tip-head">
      <span class="tip-name display">{label}</span>
      <Key k={hotkey} />
    </div>
    <p class="tip-blurb">{info.blurb}</p>
    <div class="tip-stats">
      {#each info.stats as [k, v] (k)}
        <span class="stat"><span class="k">{k}</span>{v}</span>
      {/each}
    </div>
    <!-- What it takes, and what of that is still to come. -->
    <div class="tip-price">
      <span class="k">Cost</span>
      <span class="sum">
        <span class="gold" class:short={shortGold}>{price.gold}</span>
        {#if price.ore}<span class="ore {price.ore}" class:short={shortOre}>{price.amount} {price.ore}</span>{/if}
      </span>
    </div>
    {#if lackGold > 0 || lackOre > 0}
      <div class="tip-price">
        <span class="k">Missing</span>
        <span class="sum">
          {#if lackGold > 0}<span class="gold">{lackGold}</span>{/if}
          {#if price.ore && lackOre > 0}<span class="ore {price.ore}">{lackOre} {price.ore}</span>{/if}
        </span>
      </div>
    {/if}
    {#if family}
      <div class="ups">
        <div class="ups-head">
          <span>{CORE_TYPE_META[family].name} cores</span>
          <span class="k">{level > 0 ? `Level ${level}` : "None aboard"}</span>
        </div>
        {#each upgrades as u (u.name)}
          <div class="up" class:on={u.on}>
            <span class="tier">{u.tier || "·"}</span>
            <span class="up-name">{u.name}</span>
            <span class="k">{u.stat} <span class="now">{u.value}</span>{#if u.then}<span class="then">→ {u.then}</span>{/if}</span>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .card {
    position: relative;
    height: var(--card-h);
    min-width: 0;
    box-sizing: border-box;
    border-right: 1px solid var(--line);
    /* Highlights go inside the cell, over its own rule, so nothing moves. */
    outline: 1px solid transparent;
    outline-offset: -1px;
    transition:
      outline-color 120ms ease,
      background 120ms ease;
    cursor: pointer;
  }
  @media (hover: hover) {
    .card:hover {
      background: var(--control);
    }
    .card:hover .tip {
      opacity: 1;
      transform: translate(-50%, 0);
      transition-delay: 250ms;
    }
  }
  .tip {
    position: absolute;
    left: 50%;
    /* Stands on the bar, over the group's heading. */
    bottom: calc(100% + 20px);
    width: 256px;
    background: var(--bg);
    border: 1px solid var(--line);
    opacity: 0;
    transform: translate(-50%, 4px);
    transition:
      opacity 120ms ease,
      transform 120ms ease;
    pointer-events: none;
    z-index: 20;
    text-align: left;
  }
  .tip-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px 0;
  }
  .tip-name {
    font-size: 21px;
  }
  .tip-blurb {
    text-wrap: pretty;
    margin: 6px 14px 12px;
    font-family: var(--font-ui);
    font-size: 11px;
    line-height: 1.5;
    color: var(--text-dim);
  }
  /* Two to a row, with a rule around each. */
  .tip-stats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1px;
    background: var(--line);
    border-top: 1px solid var(--line);
  }
  .stat {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 14px;
    background: var(--bg);
    font-family: var(--font-num);
    font-size: 10px;
    font-weight: 500;
    color: var(--text-strong);
  }
  .stat:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .stat .k {
    color: var(--text-faint);
  }
  .card:active {
    background: var(--line);
  }
  /* A light runs over a card the moment it can be afforded again. */
  .card::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(105deg, transparent 35%, rgba(232, 181, 137, 0.28) 50%, transparent 65%);
    background-size: 260% 100%;
    background-position: 120% 0;
    pointer-events: none;
  }
  .card.ready::after {
    animation: glint 620ms ease-out;
  }
  @keyframes glint {
    from {
      background-position: 120% 0;
    }
    to {
      background-position: -60% 0;
    }
  }
  /* A tip is about this one. */
  .card.suggested {
    outline-color: var(--mineral);
    animation: suggest 1.4s ease-in-out infinite;
  }
  @keyframes suggest {
    50% {
      outline-color: rgba(232, 181, 137, 0.35);
      background: rgba(232, 181, 137, 0.1);
    }
  }
  .card.placing {
    outline-color: var(--text);
    background: var(--control);
  }
  .key {
    --key: 16px;
    position: absolute;
    top: 6px;
    left: 6px;
    display: flex;
  }
  .count {
    position: absolute;
    right: 6px;
    bottom: 19px;
    min-width: 14px;
    height: 13px;
    padding: 0 3px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--text);
    color: var(--bg);
    font-family: var(--font-num);
    font-size: 9px;
    font-weight: 600;
  }
  /* Some are outside, shown as out/owned. */
  .count.launched {
    background: var(--warn);
  }
  .icon {
    position: absolute;
    left: 50%;
    top: calc(50% - 11px);
    width: 30px;
    height: 30px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity 120ms ease;
  }
  /* Make room for the badge, and more for the longer one. */
  .card.owned .icon {
    left: calc(50% - 5px);
  }
  .card.out .icon {
    left: calc(50% - 9px);
  }
  .card.blocked .icon {
    opacity: 0.35;
  }
  .card.blocked .key {
    opacity: 0.55;
  }
  .footer {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 6px;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    font-family: var(--font-ui);
    font-size: 8px;
    font-weight: 500;
    letter-spacing: -0.03em;
    text-transform: uppercase;
  }
  .name {
    color: var(--text-dim);
  }
  .cost {
    position: absolute;
    top: 6px;
    right: 7px;
    font-family: var(--font-num);
    font-size: 9px;
    font-weight: 500;
    line-height: 15px;
    color: var(--mineral);
  }
  .cost::before,
  .sum > span::before {
    content: "";
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 2px;
    background: var(--mineral);
    clip-path: polygon(20% 0, 96% 18%, 100% 72%, 58% 100%, 0 64%);
  }
  /* The ore something takes, under its gold and in the ore's own color. A
   * price there isn't enough for goes gray and keeps its mark's color, so it
   * still says which. Red would be one more ruby. */
  .cost.ore {
    top: 19px;
  }
  .cost.ore::before,
  .sum > .ore::before {
    clip-path: none;
    background: var(--ore-ink, currentColor);
  }
  .jade {
    --ore-ink: var(--jade);
    color: var(--jade);
  }
  .cobalt {
    --ore-ink: var(--cobalt);
    color: var(--cobalt);
  }
  .ruby {
    --ore-ink: var(--ruby);
    color: var(--ruby);
  }
  .iron {
    --ore-ink: var(--iron);
    color: var(--iron);
  }
  .cost.short,
  .sum > .short {
    color: var(--text-faint);
  }
  /* The same two in the tooltip, spelled out: what it takes, and under that
   * what is still to come. */
  .tip-price {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 14px;
    border-top: 1px solid var(--line);
    font-family: var(--font-num);
    font-size: 10px;
    font-weight: 500;
  }
  .tip-price .k {
    color: var(--text-faint);
  }
  .sum {
    display: flex;
    gap: 12px;
  }
  .sum > .gold {
    color: var(--mineral);
  }
  /* The level its ship's cores give a kind of drone, in their color. */
  .level {
    position: absolute;
    left: 6px;
    bottom: 19px;
    min-width: 13px;
    height: 13px;
    padding: 0 2px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--family);
    color: var(--family);
    font-family: var(--font-num);
    font-size: 9px;
    font-weight: 600;
  }
  /* Its three upgrades, under the figures: the cores that raise them, how far
   * each has come, and which the next level raises. */
  .ups {
    border-top: 1px solid var(--line);
    font-family: var(--font-num);
    font-size: 10px;
    font-weight: 500;
  }
  .ups-head,
  .up {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 5px 14px;
  }
  .ups-head {
    justify-content: space-between;
    padding-top: 7px;
    color: var(--family);
  }
  .up {
    color: var(--text-faint);
  }
  .up.on {
    color: var(--text-strong);
  }
  .up:last-child {
    padding-bottom: 8px;
  }
  .tier {
    width: 2.2ch;
    color: var(--family);
  }
  .up-name {
    flex: 1;
  }
  .up.on .now {
    color: var(--text-strong);
  }
  /* What the next level brings. */
  .then {
    margin-left: 0.6ch;
    color: var(--family);
  }
  .ups .k {
    color: var(--text-faint);
  }
  .reason {
    color: var(--text-faint);
  }
  /* No key to show on a touch screen, so the count takes its corner. */
  @media (--touch) {
    .count.launched {
      padding: 0 1px;
      letter-spacing: -0.06em;
    }
    .count {
      top: 3px;
      left: 3px;
      right: auto;
      bottom: auto;
    }
  }
  /* A portrait phone's cells are too narrow for a count beside the cost, so
   * it sits on the icon's lower corner there, as on a desktop but on the left. */
  @media (--narrow) {
    .count {
      top: auto;
      right: auto;
      bottom: 19px;
      left: 2px;
    }
    .card.owned .icon {
      left: calc(50% + 4px);
    }
    .card.out .icon {
      left: calc(50% + 8px);
    }
    /* Two prices take the corner the icon reaches into. */
    .card.two .icon {
      left: calc(50% - 11px);
      top: calc(50% - 7px);
    }
    /* The count has the lower left there: the level goes under the price. */
    .level {
      left: auto;
      right: 3px;
      bottom: 17px;
    }
  }
  /* No hover, no tooltip: keep it out of layout on touch screens. */
  @media (hover: none) {
    .tip {
      display: none;
    }
  }
  /* Landscape phones: a shorter card, so a smaller icon with the cost and
   * name tucked closer to the edges. */
  @media (--short) {
    .icon {
      top: calc(50% - 15px);
      transform: translateX(-50%) scale(0.72);
    }
    .cost {
      top: 2px;
      right: 4px;
    }
    /* The second price goes under the first, and the icon makes way. */
    .cost.ore {
      top: 14px;
    }
    .card.two .icon {
      left: calc(50% - 9px);
    }
    .key {
      --key: 14px;
      top: 2px;
      left: 3px;
    }
    .count {
      top: 2px;
      left: 3px;
      right: auto;
      bottom: auto;
    }
    .footer {
      bottom: 3px;
    }
  }
</style>
