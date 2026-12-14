<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import { parseHexColor } from "../render/colors.js";

  function tint(hex: string): string {
    return `#${parseHexColor(hex).toString(16).padStart(6, "0")}`;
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
    <span class="cols"><span title="Ship kills">K</span><span title="Fleet size">Fleet</span></span>
  </div>
  {#each hud.players as p, i (p.id)}
    <div
      class="row"
      class:self={p.isLocal}
      class:dead={p.isDead}
      style:color={tint(p.color)}
    >
      <span class="pos">{i + 1}</span>
      <span class="swatch" style:background={tint(p.color)}></span>
      <span class="name">{p.name}</span>
      <span class="kills">{p.kills}</span>
      <span class="rank">{p.fleet}</span>
      {#if p.isDead}
        <span class="dead-mark">✕</span>
      {/if}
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
    width: 210px;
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
    gap: 6px;
  }
  .cols span:first-child {
    min-width: 2.4ch;
    text-align: right;
  }
  .kills {
    min-width: 2.4ch;
    text-align: right;
    font-family: var(--font-num);
    font-size: 11px;
    color: var(--danger);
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
    min-width: 4.2ch;
    text-align: right;
  }
  .dead-mark {
    font-size: 10px;
    color: var(--danger);
  }
  @media (max-width: 719px), (max-height: 500px) {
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
  }
</style>
