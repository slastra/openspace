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
  import SoundToggle from "./SoundToggle.svelte";
  import ActionRail from "./ActionRail.svelte";
  import AllyInvite from "./AllyInvite.svelte";
  import AllyPointers from "./AllyPointers.svelte";
  import DerelictPointer from "./DerelictPointer.svelte";
  import RockPointer from "./RockPointer.svelte";
  import WreckPointer from "./WreckPointer.svelte";
  import SteerRing from "./SteerRing.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onRespawn, onEmote, onPress, onRelease }: {
    onRespawn: () => void;
    onEmote: (kind: EmoteKind) => void;
    /** Press / release a game key from on-screen UI (KeyboardEvent.code). */
    onPress: (code: string) => void;
    onRelease: (code: string) => void;
  } = $props();
</script>

<!-- Layout anchor for the Pixi minimap: CSS decides where it goes and how
     big it is per breakpoint; render/minimap.ts follows this box. -->
<div class="minimap-slot" aria-hidden="true"></div>
<PlayerList />
<StatsPanel />
<SoundToggle />
<ActionRail {onPress} {onRelease} />
{#if isTouch}
  <SteerRing />
{/if}
<BuildHud {onPress} {onRelease} />
<AllyPointers />
<DerelictPointer />
<WreckPointer />
<RockPointer />
<Status />
{#if hud.core}
  <CorePrompt {onPress} {onRelease} />
{:else}
  <OnboardingHint />
{/if}
<EventFeed />
<DebugPanel />
<RespawnOverlay {onRespawn} />
<AllyInvite {onPress} {onRelease} />
<RadialEmoteMenu {onEmote} />
<ReconnectOverlay />
