<script lang="ts">
  import { INVITE_MS } from "@openspace/shared";
  import Key from "./Key.svelte";
  import { isTouch } from "./device.js";
  import { hud } from "./hudState.svelte.js";

  let { onPress, onRelease }: { onPress: (code: string) => void; onRelease: (code: string) => void } =
    $props();

  const invite = $derived(hud.invites[0]);
  const note = $derived(hud.teamNote);

  function tap(code: string) {
    return (ev: PointerEvent) => {
      ev.preventDefault();
      onPress(code);
      onRelease(code);
    };
  }
</script>

<!-- Two people joining up or parting is rare and matters, and a line among the
     kills was easy to miss: team news gets a block of its own, with a mark, a
     heading and a flash as it comes in. -->
{#snippet mark()}
  <span class="mark" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
  </span>
{/snippet}

{#if invite}
  {#key invite.id}
    <div class="team invite" role="alert">
      {@render mark()}
      <span class="say">
        <span class="hud-label">Team invite{#if hud.invites.length > 1}<span class="more"> · {hud.invites.length - 1} more</span>{/if}</span>
        <span class="line"><span class="who display" style:color={invite.color}>{invite.name}</span> wants to team up</span>
      </span>
      <span class="answers">
        <button type="button" class="yes" onpointerdown={tap("KeyJ")}>{#if !isTouch}<Key k="J" />{/if}Join</button>
        <button type="button" onpointerdown={tap("KeyK")}>{#if !isTouch}<Key k="K" />{/if}Decline</button>
      </span>
      <!-- Runs down with the time left to answer. -->
      <i class="left" style:animation-duration="{INVITE_MS}ms" style:animation-delay="{invite.until - INVITE_MS - performance.now()}ms"></i>
    </div>
  {/key}
{/if}
{#if note}
  {#key note.from}
    <div class="team note {note.tone}" role="status">
      {@render mark()}
      <span class="say">
        <span class="hud-label">{note.label}</span>
        <span class="line">{note.before}{#if note.name}<span class="who" style:color={note.color}>{note.name}</span>{/if}{note.after}</span>
      </span>
      <!-- A truce, or an answer awaited: the time left of it. -->
      {#if note.timed}<i class="left" style:animation-duration="{note.ms}ms" style:animation-delay="{note.from - performance.now()}ms"></i>{/if}
    </div>
  {/key}
{/if}

<style>
  .team {
    /* Green for the team, as in the pilot list. */
    --tone: var(--ok-hi);
    --key: 18px;
    position: relative;
    display: flex;
    align-items: stretch;
    max-width: 100%;
    box-sizing: border-box;
    background: var(--bg);
    border: 1px solid var(--tone);
    font-family: var(--font-ui);
    color: var(--text);
    pointer-events: auto;
    /* Over the lines of whatever hangs beside it. */
    z-index: 1;
    animation: arrive 900ms ease-out;
  }
  .note.over {
    --tone: var(--warn);
  }
  .note.wait {
    --tone: var(--text-dim);
  }
  /* Drops in lit up in its color, and settles to black. */
  @keyframes arrive {
    0% {
      opacity: 0;
      transform: translateY(-8px);
      background: var(--tone);
    }
    18% {
      opacity: 1;
      transform: none;
      background: color-mix(in srgb, var(--tone) 55%, var(--bg));
    }
    100% {
      background: var(--bg);
    }
  }
  .mark {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 52px;
    background: color-mix(in srgb, var(--tone) 16%, var(--bg));
    border-right: 1px solid var(--tone);
    color: var(--tone);
  }
  /* An invitation waits for an answer, and keeps asking. */
  .invite .mark {
    animation: ask 1.3s ease-in-out infinite;
  }
  @keyframes ask {
    50% {
      background: color-mix(in srgb, var(--tone) 42%, var(--bg));
    }
  }
  .mark svg {
    width: 22px;
    height: 22px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .say {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    min-width: 0;
    padding: 11px 22px 12px 16px;
  }
  .say .hud-label {
    color: var(--tone);
  }
  .more {
    color: var(--text-faint);
  }
  .line {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-strong);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .who {
    font-weight: 700;
  }
  .invite .who {
    margin-right: 2px;
    font-size: 20px;
    color: inherit;
  }
  .answers {
    display: flex;
    flex: none;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    margin: 0;
    padding: 0 20px;
    background: none;
    border: solid var(--line);
    border-width: 0 0 0 1px;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: pointer;
    touch-action: none;
  }
  button:hover {
    background: var(--control);
  }
  /* The answer that is hoped for is the one that stands out. */
  .yes {
    background: var(--tone);
    border-color: var(--tone);
    color: var(--bg);
  }
  .yes :global(.keycap) {
    color: inherit;
  }
  .yes:hover {
    background: color-mix(in srgb, var(--tone) 85%, white);
  }
  .left {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 100%;
    height: 3px;
    background: var(--tone);
    transform-origin: left;
    animation: run-down linear forwards;
  }
  @keyframes run-down {
    to {
      transform: scaleX(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .team,
    .invite .mark {
      animation: none;
    }
  }
  @media (--compact) {
    .team {
      flex-wrap: wrap;
    }
    .mark {
      width: 40px;
    }
    .say {
      padding: 9px 14px 10px 12px;
    }
    .line {
      font-size: 12px;
    }
    .invite .who {
      font-size: 17px;
    }
    .answers {
      flex: 1 0 100%;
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
