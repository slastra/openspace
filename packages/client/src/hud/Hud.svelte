<script lang="ts">
  import type { EmoteKind } from "@openspace/shared";
  import StatsPanel from "./StatsPanel.svelte";
  import PlayerList from "./PlayerList.svelte";
  import BuildHud from "./BuildHud.svelte";
  import RespawnOverlay from "./RespawnOverlay.svelte";
  import Status from "./Status.svelte";
  import DebugPanel from "./DebugPanel.svelte";
  import EventFeed from "./EventFeed.svelte";
  import RadialEmoteMenu from "./RadialEmoteMenu.svelte";
  import ReconnectOverlay from "./ReconnectOverlay.svelte";
  import CorePrompt from "./CorePrompt.svelte";
  import OnboardingHint from "./OnboardingHint.svelte";
  import ActionRail from "./ActionRail.svelte";
  import TeamBanner from "./TeamBanner.svelte";
  import AllyPointers from "./AllyPointers.svelte";
  import DerelictPointer from "./DerelictPointer.svelte";
  import RockPointer from "./RockPointer.svelte";
  import WreckPointer from "./WreckPointer.svelte";
  import SteerRing from "./SteerRing.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onRespawn, onEmote, onSuggest, onOreFirst, onPress, onRelease }: {
    onRespawn: () => void;
    onEmote: (kind: EmoteKind) => void;
    /** Whether it arrived. */
    onSuggest: (text: string) => Promise<boolean>;
    /** Have the miners take this ore first (an index into ORES, 0 for none). */
    onOreFirst: (ore: number) => void;
    /** Press / release a game key from on-screen UI (KeyboardEvent.code). */
    onPress: (code: string) => void;
    onRelease: (code: string) => void;
  } = $props();
</script>

<!-- Layout anchor for the Pixi minimap: CSS decides where it goes and how
     big it is per breakpoint; render/minimap.ts follows this box. -->
<div class="minimap-slot">
  <div class="map-zoom">
    {#each [["Equal", "in", "+", "Show less of the arena"], ["Minus", "out", "−", "Show more of the arena"]] as const as [code, way, sign, label] (code)}
      <button
        type="button"
        tabindex="-1"
        aria-label={label}
        disabled={!hud.mapZoom[way]}
        onpointerdown={(e) => {
          e.preventDefault();
          onPress(code);
          onRelease(code);
        }}>{sign}</button
      >
    {/each}
  </div>
</div>
<PlayerList />
<StatsPanel {onSuggest} {onOreFirst} />
<ActionRail {onPress} {onRelease} />
{#if isTouch}
  <SteerRing />
{/if}
<BuildHud {onPress} {onRelease} />
<AllyPointers />
<DerelictPointer />
<WreckPointer />
<RockPointer />
{#if hud.core}
  <CorePrompt core={hud.core} {onPress} {onRelease} />
{:else}
  <OnboardingHint />
{/if}
<!-- What hangs from the middle of the top bar, each under the one before. -->
<div class="drop">
  <Status />
  <TeamBanner {onPress} {onRelease} />
  <EventFeed />
</div>
<DebugPanel />
<RespawnOverlay {onRespawn} />
<RadialEmoteMenu {onEmote} />
<ReconnectOverlay />

<style>
  .drop {
    position: absolute;
    top: calc(var(--top-bar-h) - 1px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    /* One block, as wide as the longest line in it. */
    align-items: stretch;
    /* Between the pilot list and as much on the other side. */
    width: max-content;
    max-width: calc(100vw - 2 * var(--side-w) - 32px);
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    z-index: 12; /* over the respawn screen: the dead can answer too */
  }
  /* Neighbors share their line. */
  .drop > :global(* + *) {
    margin-top: -1px;
  }
  @media (--compact) {
    /* From the left edge, clear of the map. */
    .drop {
      left: var(--safe-l);
      transform: none;
      max-width: calc(100vw - var(--safe-l) - var(--safe-r) - var(--minimap-size) + 1px);
    }
  }
</style>
