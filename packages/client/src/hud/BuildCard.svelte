<script lang="ts">
  import { UNIT_KIND_META, fleetLevel, fleetPrice, isFleetKind, oreFor, shortOf } from "@openspace/shared";
  import { hud, type BlockReason } from "./hudState.svelte.js";
  import { kindInfo } from "./kindInfo.js";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";

  let {
    kind,
    label,
    hotkey,
    cost,
    onPress,
    onRelease,
  }: {
    kind: string;
    label: string;
    hotkey: string;
    cost: number;
    onPress: (code: string) => void;
    onRelease: (code: string) => void;
  } = $props();

  const code = $derived(`Key${hotkey}`);
  const info = $derived(kindInfo(kind));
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

  // Out-of-credits and out-of-supply cards just dim: the cost turns red for
  // credits, and pressing a card with no supply left explains in the feed.
  const REASON_TEXT: Partial<Record<BlockReason, string>> = {
    limit: "Max",
  };

  // Drones have levels by the kind. In the levels mode (Z) their cards sell
  // the next one, for gold and the kind's ore.
  const isDrone = $derived(UNIT_KIND_META[kind] !== undefined);
  const ore = $derived(oreFor(kind));
  let level = $derived(isDrone ? fleetLevel(hud.fleet, kind) : 1);
  let leveling = $derived(isDrone && hud.fleetMode);
  let next = $derived(leveling ? fleetPrice(hud.fleet, kind) : null);
  let short = $derived.by(() => {
    if (!next) return null;
    const [jade = 0, cobalt = 0, ruby = 0, iron = 0] = hud.ores;
    return shortOf({ credits: hud.minerals, jade, cobalt, ruby, iron }, next);
  });
  let levelNote = $derived(!leveling ? "" : next ? `Level ${level + 1}` : isFleetKind(kind) ? "Highest" : "No levels");

  let count = $derived(hud.unitCounts[kind] ?? 0);
  let launched = $derived(hud.launchedCounts[kind] ?? 0);
  let reason = $derived<BlockReason | undefined>(hud.blocked[kind]);
  let placing = $derived(hud.placing === kind);

  let ready = $state(false);
  let wasShort = false;
  $effect(() => {
    const short = reason === "credits";
    const nowReady = wasShort && !short;
    wasShort = short;
    if (short) ready = false;
    if (nowReady) ready = true;
  });
</script>

<div
  class="card"
  class:blocked={leveling ? next === null || short !== null : reason !== undefined}
  class:placing
  class:leveling={leveling && next !== null}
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
  {#if !leveling}
    <span class="cost" class:short={reason === "credits"}>{cost}</span>
  {:else if next}
    <span class="cost" class:short={short === "gold"}>{next.gold}</span>
    <span class="cost ore {next.ore}" class:short={short !== null && short !== "gold"}>{next.amount}</span>
  {/if}
  <div class="icon" bind:this={iconHost}></div>
  {#if level > 1}
    <span class="pips {ore}" aria-label="Level {level}">
      {#each { length: level } as _, i (i)}<i></i>{/each}
    </span>
  {/if}
  {#if count > 0}<span class="count" class:launched={launched > 0}>{launched > 0 ? `${launched}/${count}` : count}</span>{/if}
  {#if leveling}
    <div class="footer" class:name={next !== null} class:reason={next === null}>{levelNote}</div>
  {:else if reason && REASON_TEXT[reason]}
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
  .cost::before {
    content: "";
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 2px;
    background: currentColor;
    clip-path: polygon(20% 0, 96% 18%, 100% 72%, 58% 100%, 0 64%);
  }
  /* The ore a level takes, under its gold and in the ore's own color. */
  .cost.ore {
    top: 19px;
  }
  .cost.ore::before {
    clip-path: none;
  }
  .jade {
    color: var(--jade);
  }
  .cobalt {
    color: var(--cobalt);
  }
  .ruby {
    color: var(--ruby);
  }
  .iron {
    color: var(--iron);
  }
  .cost.short {
    color: var(--danger);
  }
  /* A square for each level a kind of drone has, in its ore's color. */
  .pips {
    position: absolute;
    left: 6px;
    bottom: 20px;
    display: flex;
    gap: 2px;
  }
  .pips i {
    width: 4px;
    height: 4px;
    background: currentColor;
  }
  /* Its next level is for sale. */
  .card.leveling {
    outline-color: var(--text-faint);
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
    .card.leveling .icon {
      left: calc(50% - 11px);
      top: calc(50% - 7px);
    }
    .pips {
      left: 3px;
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
