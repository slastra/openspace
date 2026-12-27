<script lang="ts">
  import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";
  import BuildCard from "./BuildCard.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  /**
   * Hardcoded display order + hotkey labels — driven by what the game.ts
   * key bindings actually do, so renaming a kind here doesn't drift from
   * the input wiring.
   */
  const MODULE_CARDS = [
    { kind: "hull", label: "Hull", hotkey: "Q" },
    { kind: "armor", label: "Armor", hotkey: "W" },
    { kind: "turret", label: "Turret", hotkey: "E" },
    { kind: "bay", label: "Bay", hotkey: "R" },
    { kind: "medbay", label: "Medbay", hotkey: "T" },
    { kind: "engine", label: "Engine", hotkey: "Y" },
    { kind: "cannon", label: "Cannon", hotkey: "U" },
    { kind: "shield", label: "Shield", hotkey: "O" },
    { kind: "saw", label: "Saw", hotkey: "P" },
  ];
  const UNIT_CARDS = [
    { kind: "rammer", label: "Rammer", hotkey: "A" },
    { kind: "miner", label: "Miner", hotkey: "S" },
    { kind: "gunner", label: "Gunner", hotkey: "D" },
    { kind: "laser", label: "Laser", hotkey: "F" },
    { kind: "repair", label: "Repair", hotkey: "G" },
    { kind: "shielder", label: "Shielder", hotkey: "H" },
  ];

  const tipTab = $derived(hud.tip?.kind ? (MODULE_CARDS.some((c) => c.kind === hud.tip?.kind) ? "build" : "units") : null);

  // Portrait phones show one group at a time.
  let tab = $state<"build" | "units">("units");
  function pick(next: "build" | "units") {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      tab = next;
    };
  }
</script>

<!-- The bar along the bottom. With a keyboard the action buttons sit at its left
     end (ActionRail), and the map at its right one. -->
<div class="build-hud" class:keyed={!isTouch} data-tab={tab}>
  <div class="tabs" role="tablist" aria-label="Build or drones">
    <button type="button" role="tab" aria-selected={tab === "build"} class:suggested={tipTab === "build" && tab !== "build"} onpointerdown={pick("build")}>
      Build
    </button>
    <button type="button" role="tab" aria-selected={tab === "units"} class:suggested={tipTab === "units" && tab !== "units"} onpointerdown={pick("units")}>
      Drones <span class="n">{hud.fleetSize}</span>
    </button>
  </div>
  <div class="group g-build">
    <span class="hud-label group-label build">Build</span>
    <div class="cards">
      {#each MODULE_CARDS as c (c.kind)}
        <BuildCard
          kind={c.kind}
          label={c.label}
          hotkey={c.hotkey}
          cost={MODULE_KIND_META[c.kind]?.cost ?? 0}
          {onPress}
          {onRelease}
        />
      {/each}
    </div>
  </div>
  <div class="group g-units">
    <span class="hud-label group-label units">Drones</span>
    <div class="cards">
      {#each UNIT_CARDS as c (c.kind)}
        <BuildCard
          kind={c.kind}
          label={c.label}
          hotkey={c.hotkey}
          cost={UNIT_KIND_META[c.kind]?.cost ?? 0}
          {onPress}
          {onRelease}
        />
      {/each}
    </div>
  </div>
  <div class="rest hatch" aria-hidden="true"></div>
</div>

<style>
  .build-hud {
    --card-h: 76px;
    position: absolute;
    /* Stops at the map, which shows through from the canvas. */
    inset: auto var(--minimap-size) 0 0;
    height: var(--bottom-bar-h);
    padding: 0 0 var(--safe-b);
    box-sizing: border-box;
    display: flex;
    align-items: stretch;
    background: var(--panel-bg);
    border-top: 1px solid var(--line);
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .keyed {
    padding-left: var(--rail-w);
  }
  .group {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  /* Every card is as wide as the next, in either group. */
  .g-build {
    flex: 8 1 0;
    max-width: calc(8 * 92px);
  }
  .g-units {
    flex: 6 1 0;
    max-width: calc(6 * 92px);
  }
  .group-label {
    height: 20px;
    box-sizing: border-box;
    padding: 0 10px;
    line-height: 19px;
    border: solid var(--line);
    border-width: 0 1px 1px 0;
  }
  .cards {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    height: var(--card-h);
  }
  /* What the cards leave over beside the map. */
  .rest {
    flex: 1 1 0;
  }
  .tabs {
    display: none;
  }
  /* The map and the buttons have moved up: the cards get the whole width. */
  @media (--crowded) {
    .build-hud {
      right: 0;
      padding-left: var(--safe-l);
      padding-right: var(--safe-r);
    }
    .rest {
      display: none;
    }
    .g-build,
    .g-units {
      max-width: none;
    }
    .g-units .group-label,
    .g-units .cards > :global(:last-child) {
      border-right: 0;
    }
  }
  @media (--narrow) {
    /* One row of cards under a Build / Units switch, across the width. */
    .build-hud {
      --card-h: 66px;
      flex-direction: column;
    }
    .tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      height: 41px;
      box-sizing: border-box;
      border-bottom: 1px solid var(--line);
    }
    .tabs button {
      margin: 0;
      padding: 0;
      background: none;
      border: 0;
      color: var(--text-dim);
      font-family: var(--font-ui);
      font-stretch: inherit;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: var(--label-spacing);
      text-transform: uppercase;
      touch-action: none;
      cursor: pointer;
    }
    .tabs button + button {
      border-left: 1px solid var(--line);
    }
    .tabs button[aria-selected="true"] {
      background: var(--text);
      color: var(--bg);
    }
    .tabs .n {
      font-family: var(--font-num);
      letter-spacing: 0;
      margin-left: 4px;
    }
    .group {
      flex: none;
    }
    .build-hud[data-tab="build"] .g-units,
    .build-hud[data-tab="units"] .g-build,
    .group-label {
      display: none;
    }
    .g-build .cards > :global(:last-child) {
      border-right: 0;
    }
  }
  @media (--short) {
    /* Both groups in one unlabeled row, up to the thumb buttons. */
    .build-hud {
      --card-h: 58px;
      right: 0;
      padding-right: calc(var(--thumb-w) + var(--safe-r));
    }
    .keyed {
      padding-right: var(--safe-r);
    }
    .group-label {
      display: none;
    }
  }
  /* A tip is about a card in the other group. */
  .tabs .suggested {
    color: var(--mineral);
  }
</style>
