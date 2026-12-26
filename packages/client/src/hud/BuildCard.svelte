<script lang="ts">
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
  class:blocked={reason !== undefined}
  class:placing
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
  <span class="cost" class:short={reason === "credits"}>{cost}</span>
  <div class="icon" bind:this={iconHost}></div>
  {#if count > 0}<span class="count" class:launched={launched > 0}>{launched > 0 ? `${launched}/${count}` : count}</span>{/if}
  {#if reason && REASON_TEXT[reason]}
    <div class="footer reason">{REASON_TEXT[reason]}</div>
  {:else}
    <div class="footer name">{label}</div>
  {/if}
  <div class="tip" role="tooltip">
    <div class="tip-head">
      <span class="tip-name">{label}</span>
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
    width: var(--card-w);
    height: var(--card-h);
    box-sizing: border-box;
    background: var(--inset-bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    transition:
      border-color 120ms ease,
      background 120ms ease,
      transform 120ms ease;
  }
  .card {
    cursor: pointer;
  }
  @media (hover: hover) {
    .card:hover {
      border-color: var(--text-faint);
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
    bottom: calc(100% + 12px);
    width: 230px;
    padding: 10px 12px;
    background: var(--panel-solid);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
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
  }
  .tip-name {
    font-family: var(--font-ui);
    font-weight: 600;
    font-size: 12px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--text-strong);
  }
  .tip-blurb {
    margin: 6px 0 8px;
    font-family: var(--font-ui);
    font-size: 11px;
    line-height: 1.5;
    color: var(--text-dim);
  }
  .tip-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .stat {
    padding: 2px 6px;
    border-radius: 3px;
    background: var(--inset-bg);
    border: 1px solid var(--line);
    font-family: var(--font-num);
    font-size: 9px;
    font-weight: 500;
    color: var(--text-strong);
  }
  .stat .k {
    margin-right: 4px;
    color: var(--text-faint);
    font-weight: 500;
  }
  .card:active {
    transform: scale(0.95);
    border-color: var(--text);
  }
  /* A light runs over a card the moment it can be afforded again. */
  .card::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 3px;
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
    border-color: var(--mineral);
    animation: suggest 1.4s ease-in-out infinite;
  }
  @keyframes suggest {
    50% {
      border-color: rgba(232, 181, 137, 0.35);
      background: rgba(232, 181, 137, 0.1);
    }
  }
  .card.placing {
    border-color: var(--text);
    background: var(--accent-soft);
    transform: translateY(-2px);
  }
  .key {
    --key: 16px;
    position: absolute;
    top: 4px;
    left: 4px;
    display: flex;
  }
  .count {
    position: absolute;
    right: 3px;
    bottom: 17px;
    min-width: 14px;
    height: 13px;
    padding: 0 3px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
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
    bottom: 5px;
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
    right: 6px;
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
    clip-path: polygon(100% 0, 45% 12%, 4% 52%, 0 100%, 57% 90%, 96% 50%);
  }
  .cost.short {
    color: var(--danger);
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
      bottom: 14px;
      right: 1px;
    }
    .footer {
      bottom: 3px;
    }
  }
</style>
