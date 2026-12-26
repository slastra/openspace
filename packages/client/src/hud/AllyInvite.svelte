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
    position: absolute;
    top: calc(var(--gutter-top) + 38px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 10; /* over the respawn screen: the dead can answer too */
    display: flex;
    align-items: center;
    gap: 16px;
    width: max-content;
    max-width: calc(100vw - 2 * (var(--gutter-x) + 248px));
    box-sizing: border-box;
    padding: 7px 7px 9px 16px;
    overflow: hidden;
    background: var(--panel-solid);
    border: 1px solid var(--line-strong);
    border-radius: var(--panel-radius);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text);
    user-select: none;
    -webkit-user-select: none;
    animation: drop 220ms ease-out;
  }
  .ask {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    font-weight: 600;
  }
  .answers {
    display: flex;
    flex: none;
    gap: 6px;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    margin: 0;
    padding: 6px 12px 6px 8px;
    background: var(--inset-bg);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    color: var(--text);
    font: inherit;
    cursor: pointer;
    touch-action: none;
  }
  button:hover {
    border-color: var(--text-faint);
  }
  .yes {
    border-color: var(--ok);
    color: #a5c88c;
  }
  .yes:hover {
    border-color: #a5c88c;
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
      transform: translate(-50%, -8px);
    }
  }
  @media (--touch) {
    button {
      min-height: 40px;
      padding: 6px 14px;
    }
  }
  /* Under the status strip, clear of the minimap. */
  @media (--compact) {
    .invite {
      top: calc(var(--gutter-top) + var(--strip-h) + 8px);
      left: var(--gutter-x);
      transform: none;
      max-width: calc(100vw - 2 * var(--gutter-x) - 120px);
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
      padding: 10px 10px 12px;
      animation: none;
    }
    button {
      flex: 1;
    }
  }
</style>
