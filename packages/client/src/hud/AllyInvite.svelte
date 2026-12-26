<script lang="ts">
  import { INVITE_MS } from "@openspace/shared";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  const invite = $derived(hud.invites[0]);

  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
</script>

{#if invite}
  {#key invite.id}
    <div class="invite" role="status">
      <span class="ask"><span class="name" style:color={invite.color}>{invite.name}</span> wants to team up</span>
      <span class="answers">
        <button type="button" class="yes" onpointerdown={tap("KeyJ")}>{#if !isTouch}<Key k="J" />{/if}Join</button>
        <button type="button" onpointerdown={tap("KeyK")}>{#if !isTouch}<Key k="K" />{/if}Decline</button>
      </span>
      <!-- Runs down with the time left to answer. -->
      <i class="left" style:animation-duration="{INVITE_MS}ms" style:animation-delay="{invite.until - INVITE_MS - performance.now()}ms"></i>
    </div>
  {/key}
{/if}

<style>
  .invite {
    --key: 16px;
    position: relative;
    display: flex;
    align-items: stretch;
    max-width: 100%;
    box-sizing: border-box;
    padding-bottom: 2px;
    background: var(--bg);
    border: 1px solid var(--line);
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text);
    pointer-events: auto;
    animation: drop 220ms ease-out;
  }
  .ask {
    flex: 1;
    align-self: center;
    min-width: 0;
    padding: 11px 18px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    font-weight: 600;
  }
  .answers {
    display: flex;
    flex: none;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin: 0;
    padding: 0 16px;
    background: none;
    border: solid var(--line);
    border-width: 0 0 0 1px;
    color: var(--text);
    font: inherit;
    cursor: pointer;
    touch-action: none;
  }
  button:hover {
    background: var(--control);
  }
  .yes {
    color: var(--ok-hi);
  }
  .left {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 100%;
    height: 2px;
    background: var(--ok);
    transform-origin: left;
    animation: run-down linear forwards;
  }
  @keyframes run-down {
    to {
      transform: scaleX(0);
    }
  }
  @keyframes drop {
    from {
      opacity: 0;
    }
  }
  @media (--compact) {
    .invite {
      flex-direction: column;
    }
    .ask {
      flex: none;
      align-self: flex-start;
      max-width: 100%;
      box-sizing: border-box;
      padding: 10px 14px;
    }
    .answers {
      border-top: 1px solid var(--line);
    }
    button {
      flex: 1;
      min-height: 44px;
    }
    button:first-child {
      border-left: 0;
    }
  }
</style>
