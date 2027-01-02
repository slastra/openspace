<script lang="ts">
  import { CORE_ORE_AMOUNT, CORE_TYPES, CORE_TYPE_META, type CoreType, FINE_ORES, type FineOre, MAX_FLEET_LEVEL, MAX_SUB_CORES, MODULE_KIND_META, coreFleetLevel, coreOre } from "@openspace/shared";
  import { coreEffect } from "../core-notes.js";
  import { familyBrief } from "../fleet-notes.js";
  import { CORE_CSS } from "./core-colors.js";
  import CoreSign from "./CoreSign.svelte";
  import { isTouch } from "./device.js";
  import Key from "./Key.svelte";
  import { type CoreUses, hud } from "./hudState.svelte.js";

  let {
    core,
    onPress,
    onRelease,
  }: { core: CoreUses; onPress: (code: string) => void; onRelease: (code: string) => void } = $props();

  const cost = MODULE_KIND_META.subcore?.cost ?? 0;

  /** What the type does, and where. One already aboard for the whole ship
   *  makes a second pointless. */
  function perk(type: CoreType): string {
    if (core.spare.includes(type)) return "Bonus already aboard";
    return coreEffect(type, 1);
  }
  const scope = (type: CoreType) => (CORE_TYPE_META[type].scope === "ship" ? "Whole ship" : "In its circle");
  // Each type takes its own ore, to repair and again for each level.
  const lacks = (ore: FineOre | null) => ore !== null && (hud.ores[FINE_ORES.indexOf(ore)] ?? 0) < CORE_ORE_AMOUNT;
  const raiseOre = $derived(coreOre(core.raises));
  /** What a core of this type would do for its family of drones: a level, and
   *  cores of a type add up. */
  const gain = (type: CoreType) => {
    const now = coreFleetLevel(hud.fleet, type);
    return now >= MAX_FLEET_LEVEL ? "at the top" : `${now} → ${now + 1}`;
  };

  const upgrade = $derived(
    core.upgradable > 1
      ? ["Raise one a level", `${CORE_ORE_AMOUNT} of its ore`]
      : core.upgradable === 1
        ? [core.upgrade, ""]
        : core.placed > 0
          ? ["None can go higher", "Right now"]
          : ["Place a core first", "Then stack onto it"],
  );

  // The same key path as the keyboard, so a refusal explains itself too.
  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
</script>

<!-- A broken core is aboard: repair it into one of four types, drop it onto a
     core that is already there, or use it up to heal. -->
<div class="core hud-panel" class:busy={hud.coreMode !== null}>
  <div class="title">
    <span class="display">Broken core</span>
    <span class="sub">
      {#if core.place === "limit"}
        <span class="short">All {MAX_SUB_CORES} places taken</span>
      {:else if core.place === "credits"}
        Repair for {cost}, <span class="short">{core.short} short</span>
      {:else}
        Repair for <span class="cost">{cost}</span> as
      {/if}
    </span>
  </div>
  <div class="row types">
    {#each CORE_TYPES as type, i (type)}
      <button
        type="button"
        class:off={core.place !== "ok" || lacks(coreOre(type))}
        class:spare={core.spare.includes(type)}
        class:on={hud.coreMode === type}
        style:--type={CORE_CSS[type]}
        onpointerdown={tap(`Digit${i + 1}`)}
      >
        <span class="name">{#if !isTouch}<Key k={`${i + 1}`} />{/if}<CoreSign {type} />{CORE_TYPE_META[type].name}</span>
        <span class="perk">{perk(type)}</span>
        <span class="scope">{scope(type)}</span>
        <span class="drones">{familyBrief(type)} {gain(type)}</span>
        <span class="price {coreOre(type)}" class:short={lacks(coreOre(type))}>{CORE_ORE_AMOUNT} {coreOre(type)}</span>
      </button>
    {/each}
  </div>
  <div class="row uses">
    <button type="button" class:off={core.upgradable === 0} class:on={hud.coreMode === "upgrade"} onpointerdown={tap("KeyI")}>
      <span class="name">{#if !isTouch}<Key k="I" />{/if}Upgrade</span>
      <span class="perk">{upgrade[0]}</span>
      {#if core.upgradable === 1 && raiseOre}
        <span class="price {raiseOre}" class:short={lacks(raiseOre)}>{CORE_ORE_AMOUNT} {raiseOre}</span>
      {:else}
        <span class="scope">{upgrade[1]}</span>
      {/if}
    </button>
    <button type="button" class:off={core.mends === 0} onpointerdown={tap("KeyC")}>
      <span class="name">{#if !isTouch}<Key k="C" />{/if}Heal</span>
      <span class="perk mends">{core.mends > 0 ? `+${core.mends} HP` : "Nothing to mend"}</span>
      <span class="scope">Uses it up</span>
    </button>
  </div>
</div>

<style>
  /* Stands on the bottom bar, a row of cells. */
  .core {
    --key: 16px;
    position: absolute;
    left: 50%;
    bottom: calc(var(--bottom-bar-h) - 1px);
    transform: translateX(-50%);
    display: flex;
    align-items: stretch;
    width: max-content;
    max-width: 100vw;
    box-sizing: border-box;
    font-family: var(--font-ui);
    font-size: 11px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .title {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    /* Room for "Repair for 40, 40 short", so nothing moves when it says so. */
    min-width: 128px;
    padding: 0 16px;
    white-space: nowrap;
  }
  .title .display {
    font-size: 17px;
  }
  .sub,
  .perk,
  .scope {
    font-size: 9px;
    color: var(--text-dim);
  }
  .perk {
    color: var(--text);
  }
  .scope {
    color: var(--text-faint);
  }
  .spare .perk {
    color: var(--text-dim);
  }
  /* The drones it makes better, in its own color. */
  .drones {
    font-size: 9px;
    color: var(--type);
    font-variant-numeric: tabular-nums;
  }
  .cost {
    color: var(--mineral);
  }
  /* The ore a type takes, in that ore's color. Its mark keeps the color when
   * there isn't enough, so it still says which. */
  .price {
    display: flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-num);
    font-size: 9px;
    font-variant-numeric: tabular-nums;
  }
  .price::before {
    content: "";
    width: 6px;
    height: 6px;
    background: var(--ore-ink);
  }
  .price.jade {
    --ore-ink: var(--jade);
    color: var(--jade);
  }
  .price.cobalt {
    --ore-ink: var(--cobalt);
    color: var(--cobalt);
  }
  .price.ruby {
    --ore-ink: var(--ruby);
    color: var(--ruby);
  }
  .price.iron {
    --ore-ink: var(--iron);
    color: var(--iron);
  }
  /* Gray, with its mark still in the ore's color: red would be one more ruby. */
  .price.short {
    color: var(--text-dim);
  }
  .short {
    color: var(--danger);
  }
  /* What it is worth shifts as repairs go on: no jumping about. */
  .mends {
    min-width: 9ch;
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: flex;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 5px;
    margin: 0;
    padding: 10px 13px;
    background: none;
    border: solid var(--line);
    border-width: 0 0 0 1px;
    outline: 1px solid transparent;
    outline-offset: -1px;
    color: var(--text);
    font: inherit;
    white-space: nowrap;
    touch-action: none;
    cursor: pointer;
  }
  button:hover {
    background: var(--control);
  }
  button.on {
    outline-color: var(--type, var(--text));
    background: var(--control);
  }
  button.off > * {
    opacity: 0.45;
  }
  /* What it is short of stays plain to read. */
  button.off > .price.short {
    opacity: 1;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  /* Portrait: rows across the screen, on top of the action buttons. */
  @media (--narrow) {
    .core {
      left: 0;
      right: 0;
      width: auto;
      transform: none;
      bottom: calc(var(--bottom-bar-h) + var(--action-rail-h) - 2px);
      flex-direction: column;
      border-width: 1px 0;
    }
    .title {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
    }
    .row {
      border-top: 1px solid var(--line);
    }
    .types {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
    }
    button {
      flex: 1;
      min-width: 0;
      min-height: 44px;
      padding: 7px 8px;
      white-space: normal;
      text-align: left;
    }
    .types button {
      justify-content: flex-start;
    }
    button:first-child {
      border-left: 0;
    }
    .name {
      gap: 4px;
    }
    .types .scope {
      display: none;
    }
    /* The ship is behind it, and the ship is what gets tapped next. */
    .busy {
      display: none;
    }
  }
  /* Landscape phones: names only, clear of the thumb buttons. */
  @media (--short) {
    .core {
      max-width: calc(100vw - 2 * var(--thumb-w) - 2 * var(--safe-r));
    }
    .title,
    .perk,
    .scope,
    .drones,
    .price {
      display: none;
    }
    .busy {
      display: none;
    }
    button {
      min-height: 40px;
      padding: 4px 9px;
    }
    .types button:first-child {
      border-left: 0;
    }
  }
</style>
