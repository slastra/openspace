<script lang="ts">
  import { MAX_ALLIANCE } from "@openspace/shared";
  import { hud } from "./hudState.svelte.js";
  import { parseHexColor } from "../render/colors.js";

  function tint(hex: string): string {
    return `#${parseHexColor(hex).toString(16).padStart(6, "0")}`;
  }

  /** Whom you fly with, yourself included; just you without an alliance. */
  const own = $derived(hud.players.find((p) => p.isLocal)?.alliance ?? "");
  const mates = $derived(hud.players.filter((p) => p.isLocal || (own && p.alliance === own)));
  /** Your alliance comes first; everyone keeps their rank. */
  const rows = $derived.by(() => {
    const ranked = hud.players.map((p, i) => ({ ...p, rank: i + 1, mate: own !== "" && p.alliance === own }));
    return [...ranked.filter((p) => p.mate), ...ranked.filter((p) => !p.mate)];
  });
  /** A letter for each of the other alliances, oldest first. */
  const letters = $derived.by(() => {
    const ids = [...new Set(hud.players.map((p) => p.alliance).filter((a) => a && a !== own))];
    ids.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return new Map(ids.map((id, i) => [id, String.fromCharCode(65 + i)]));
  });

  /** Those who have asked to team up and wait for an answer. */
  const asking = $derived(new Set(hud.invites.map((i) => i.id)));

  /** Without closing the list on a phone, or keeping the focus. */
  function act(what: () => void) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      what();
    };
  }
</script>

<!-- Always shown on a wide screen. On a compact one it opens from the rank
     button in the top bar; tapping the list closes it again. -->
<div
  class="player-list"
  class:open={hud.pilotsOpen}
  role="presentation"
  onpointerdown={() => (hud.pilotsOpen = false)}
>
  <div class="hud-label heading">
    <span>Pilots <span class="n">{hud.players.length}</span></span>
    <span class="cols"><span>Kills</span><span>Drones</span></span>
  </div>
  {#each rows as p, i (p.id)}
    {@const health = hud.allyHealth[p.id]}
    <div
      class="row"
      class:self={p.isLocal}
      class:mate={p.mate}
      class:last-mate={p.mate && !rows[i + 1]?.mate}
      class:dead={p.isDead}
      class:asking={asking.has(p.id)}
      style:color={tint(p.color)}
    >
      <span class="pos">{p.rank}</span>
      <span class="swatch" style:background={tint(p.color)}></span>
      <span class="name">
        {p.name}
        {#if p.mate && !p.isLocal && health !== undefined && !p.isDead}
          <span class="health" class:low={health < 0.35} style:--at="{Math.round(health * 100)}%"></span>
        {/if}
      </span>
      {#if hud.wanted?.id === p.id}
        <span class="bounty" title="Bounty: destroy {p.isLocal ? 'you' : 'them'} for {hud.wanted.reward} minerals">{hud.wanted.reward}</span>
      {/if}
      {#if p.isDead}
        <span class="dead-mark">✕</span>
      {/if}
      {#if p.isLocal && own}
        <button type="button" title="Leave the alliance" aria-label="Leave the alliance" onpointerdown={act(() => hud.ally.leave())}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
        </button>
      {:else if letters.has(p.alliance)}
        <span class="team" title="Alliance {letters.get(p.alliance)}">{letters.get(p.alliance)}</span>
      {:else if asking.has(p.id)}
        <span class="asked asks">Asks you</span>
      {:else if hud.asked[p.id]}
        <span class="asked">Asked</span>
      {:else if !p.isLocal && !p.mate && mates.length < MAX_ALLIANCE}
        <button type="button" class="ask" title="Ask {p.name} to team up" aria-label="Ask {p.name} to team up" onpointerdown={act(() => hud.ally.invite(p.id))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M19 8v6M22 11h-6" /></svg>
        </button>
      {/if}
      <span class="kills">{p.kills}</span>
      <span class="rank">{p.fleet}</span>
    </div>
  {/each}
</div>

<style>
  .player-list {
    position: absolute;
    top: var(--top-bar-h);
    left: var(--safe-l);
    width: var(--side-w);
    box-sizing: border-box;
    background: var(--panel-bg);
    border: solid var(--line);
    border-width: 0 1px 1px 0;
    pointer-events: none;
    user-select: none;
  }
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: 26px;
    padding: 0 12px 0 16px;
  }
  .n {
    font-family: var(--font-num);
    letter-spacing: 0;
  }
  .cols {
    display: flex;
    letter-spacing: 0.06em;
  }
  .cols span {
    width: 46px;
    text-align: right;
  }
  .kills {
    width: 26px;
    text-align: right;
    font-family: var(--font-num);
    font-size: 11px;
    color: var(--text-dim);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 25px;
    box-sizing: border-box;
    padding: 0 12px 0 10px;
    border-top: 1px solid var(--line-soft);
    /* The bar of color at its left edge, without taking room. */
    background: linear-gradient(90deg, var(--edge, transparent) 2px, var(--fill, transparent) 2px);
  }
  .row.self {
    --edge: currentColor;
    --fill: var(--control);
  }
  /* Your alliance, as one block. */
  .row.mate {
    --edge: var(--ok);
    --fill: rgba(127, 165, 99, 0.1);
  }
  .row.mate.self {
    --fill: rgba(127, 165, 99, 0.2);
  }
  /* Waiting for an answer from you: the row keeps asking, like the banner. */
  .row.asking {
    --edge: var(--ok-hi);
    animation: asking 1.3s ease-in-out infinite;
  }
  @keyframes asking {
    50% {
      background-color: rgba(165, 200, 140, 0.26);
    }
  }
  .asks {
    color: var(--ok-hi);
    font-weight: 600;
  }
  .row.last-mate:not(:last-child) {
    border-bottom: 1px solid var(--line);
    height: 26px;
  }
  .health {
    display: block;
    width: 100%;
    max-width: 78px;
    height: 2px;
    margin-top: 1px;
    background: linear-gradient(90deg, var(--ok) var(--at), var(--line) var(--at));
  }
  .health.low {
    background: linear-gradient(90deg, var(--danger) var(--at), var(--line) var(--at));
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 22px;
    height: 20px;
    margin: 0;
    padding: 0;
    background: none;
    border: 1px solid transparent;
    color: var(--text-dim);
    cursor: pointer;
    pointer-events: auto;
    touch-action: none;
  }
  button:hover {
    border-color: var(--line);
    color: var(--text-strong);
  }
  .ask:hover {
    border-color: var(--ok);
    color: var(--ok-hi);
  }
  svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .team {
    flex: none;
    width: 14px;
    margin: 0 4px;
    border: 1px solid var(--text-faint);
    font-family: var(--font-num);
    font-size: 9px;
    line-height: 12px;
    text-align: center;
    color: var(--text-dim);
  }
  .asked {
    flex: none;
    font-family: var(--font-ui);
    font-size: 9px;
    color: var(--ok);
  }
  .row.dead .name,
  .row.dead .kills,
  .row.dead .rank,
  .row.dead .swatch {
    opacity: 0.4;
  }
  .pos {
    width: 1.6ch;
    font-family: var(--font-num);
    font-size: 10px;
    color: var(--text-faint);
    text-align: right;
  }
  .swatch {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
  }
  .name {
    flex: 1;
    font-family: var(--font-ui);
    font-weight: 400;
    font-size: 12px;
    color: var(--text-strong);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rank {
    font-family: var(--font-num);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-strong);
    width: 39px;
    text-align: right;
  }
  /* What they are worth, in the color of the mark on the map. */
  .bounty {
    flex: none;
    padding: 0 4px;
    background: var(--mineral);
    color: var(--bg);
    font-family: var(--font-num);
    font-size: 9px;
    font-weight: 600;
    line-height: 13px;
  }
  .dead-mark {
    font-size: 10px;
    color: var(--danger);
  }
  @media (--compact) {
    .player-list {
      display: none;
      top: calc(var(--top-bar-h) - 1px);
      width: min(272px, 100vw);
      background: var(--bg);
      border-width: 1px 1px 1px 0;
      pointer-events: auto;
      touch-action: none;
      z-index: 13;
    }
    .player-list.open {
      display: block;
    }
    .row {
      height: 28px;
    }
    .row:has(button) {
      height: 40px;
    }
    button {
      width: 40px;
      height: 38px;
      margin: 0 -4px;
    }
    svg {
      width: 17px;
      height: 17px;
    }
  }
  /* Landscape: a long list scrolls instead of running off the screen. */
  @media (--short) {
    .player-list {
      max-height: calc(100vh - var(--top-bar-h));
      overflow-y: auto;
      touch-action: pan-y;
    }
  }
</style>
