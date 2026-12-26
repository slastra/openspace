<script lang="ts">
  import { MODULE_KIND_META, UNIT_KIND_META } from "@openspace/shared";
  import BuildCard from "./BuildCard.svelte";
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

<div class="build-hud hud-panel" data-tab={tab}>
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
  <div class="divider"></div>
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
</div>

<style>
  .build-hud {
    /* Card size scales down on short or narrow windows so the bar never
     * crowds the ship's formation or the minimap. */
    --card-w: clamp(50px, 4vw, 68px);
    --card-h: clamp(66px, 8.4vh, 76px);
    position: absolute;
    left: 50%;
    bottom: var(--gutter-bottom);
    transform: translateX(-50%);
    display: flex;
    align-items: stretch;
    gap: 10px;
    padding: 6px 10px 8px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .group-label {
    font-size: 9px;
    padding-left: 2px;
  }
  .cards {
    display: flex;
    gap: 4px;
  }
  .divider {
    width: 1px;
    margin: 18px 0 4px;
    background: var(--line);
  }
  .tabs {
    display: none;
  }
  @media (--narrow) {
    /* One row of cards under a Build / Units switch, across the width. */
    .build-hud {
      --card-w: min(58px, calc((100vw - 2 * var(--gutter-x) - 12px - 5 * 4px) / 6));
      --card-h: 64px;
      left: var(--gutter-x);
      right: var(--gutter-x);
      transform: none;
      flex-direction: column;
      gap: 5px;
      padding: 5px;
    }
    .tabs {
      display: flex;
      gap: 4px;
      padding: 2px;
      background: var(--bg);
      border-radius: 5px;
    }
    .tabs button {
      flex: 1;
      height: 44px;
      margin: 0;
      padding: 0;
      background: none;
      border: 0;
      border-radius: 4px;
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
    .tabs button[aria-selected="true"] {
      background: var(--text);
      color: var(--bg);
    }
    .tabs .n {
      font-family: var(--font-num);
      letter-spacing: 0;
      margin-left: 4px;
    }
    .build-hud[data-tab="build"] .g-units,
    .build-hud[data-tab="units"] .g-build,
    .divider,
    .group-label {
      display: none;
    }
    .g-build {
      --card-w: calc((100vw - 2 * var(--gutter-x) - 12px - 7 * 4px) / 8);
    }
    .cards {
      justify-content: center;
    }
  }
  @media (--short) {
    /* Both groups in one unlabeled row, between the thumbs. */
    .build-hud {
      /* Leave the Jump button's width free on both sides of the centered row. */
      --card-w: clamp(38px, calc((100vw - 2 * var(--gutter-x) - 2 * var(--thumb-lane) - 56px) / 14), 52px);
      --card-h: 56px;
      gap: 10px;
      padding: 5px;
    }
    .group-label {
      display: none;
    }
    .divider {
      margin: 2px 0;
    }
  }
  /* A tip is about a card in the other group. */
  .tabs .suggested {
    color: var(--mineral);
  }
</style>
