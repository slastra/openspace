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
     button in the status strip; tapping the list closes it again. -->
<div
  class="player-list hud-panel"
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
      {#if p.isDead}
        <span class="dead-mark">✕</span>
      {/if}
      {#if p.isLocal && own}
        <button type="button" title="Leave the alliance" aria-label="Leave the alliance" onpointerdown={act(() => hud.ally.leave())}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
        </button>
      {:else if letters.has(p.alliance)}
        <span class="team" title="Alliance {letters.get(p.alliance)}">{letters.get(p.alliance)}</span>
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
    top: var(--gutter-top);
    left: var(--gutter-x);
    padding: 10px 10px 8px;
    pointer-events: none;
    user-select: none;
    width: 232px;
    box-sizing: border-box;
  }
  .heading {
    display: flex;
    justify-content: space-between;
    padding: 0 4px 6px;
  }
  .n {
    font-family: var(--font-num);
    letter-spacing: 0;
  }
  .cols {
    display: flex;
    letter-spacing: 0.02em;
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
    height: 22px;
    padding: 0 6px 0 4px;
    border-radius: 3px;
    border-left: 2px solid transparent;
  }
  .row.self {
    background: var(--accent-soft);
    border-left-color: currentColor;
  }
  /* Your alliance, as one block. */
  .row.mate {
    border-left-color: var(--ok);
    background: rgba(127, 165, 99, 0.09);
    border-radius: 0;
  }
  .row.mate.self {
    background: rgba(127, 165, 99, 0.17);
  }
  .row.last-mate {
    margin-bottom: 6px;
  }
  .health {
    display: block;
    width: 100%;
    max-width: 78px;
    height: 2px;
    margin-top: 1px;
    background: linear-gradient(90deg, var(--ok) var(--at), var(--line-strong) var(--at));
  }
  .health.low {
    background: linear-gradient(90deg, var(--danger) var(--at), var(--line-strong) var(--at));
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
    border-radius: 3px;
    color: var(--text-dim);
    cursor: pointer;
    pointer-events: auto;
    touch-action: none;
  }
  button:hover {
    border-color: var(--line-strong);
    color: var(--text-strong);
  }
  .ask:hover {
    border-color: var(--ok);
    color: #a5c88c;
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
    border-radius: 3px;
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
    border-radius: 1px;
    transform: rotate(45deg);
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
  .dead-mark {
    font-size: 10px;
    color: var(--danger);
  }
  @media (--compact) {
    .player-list {
      display: none;
      top: calc(var(--gutter-top) + var(--strip-h) + 8px);
      background: var(--panel-solid);
      pointer-events: auto;
      touch-action: none;
      z-index: 8;
    }
    .player-list.open {
      display: block;
    }
    .row {
      height: 26px;
    }
    .row:has(button) {
      height: 38px;
    }
    button {
      width: 40px;
      height: 36px;
      margin: 0 -4px;
    }
    svg {
      width: 17px;
      height: 17px;
    }
  }
</style>
