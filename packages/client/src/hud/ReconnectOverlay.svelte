<script lang="ts">
  import { hud } from "./hudState.svelte.js";
  import { BUILD_INFO } from "@openspace/shared";

  /** Seconds the auto-refresh countdown gives the player to read the
   *  notes. The Stay button cancels the countdown — they can click
   *  Refresh whenever they're ready. */
  const COUNTDOWN_SECONDS = 10;

  let countdown = $state(COUNTDOWN_SECONDS);
  let countdownActive = $state(true);
  let countdownTimer: ReturnType<typeof setInterval> | null = null;

  // Drive the countdown only while the update modal is showing AND the
  // player hasn't tapped Stay. Restarts on every transition into the
  // update-available state.
  $effect(() => {
    if (hud.connectionState !== "update-available" || !countdownActive) return;
    countdown = COUNTDOWN_SECONDS;
    countdownTimer = setInterval(() => {
      countdown -= 1;
      if (countdown <= 0) location.reload();
    }, 1000);
    return () => {
      if (countdownTimer !== null) clearInterval(countdownTimer);
      countdownTimer = null;
    };
  });

  function refresh() {
    location.reload();
  }

  function stay() {
    countdownActive = false;
  }

  // Filter server's recent notes down to the ones this client hasn't
  // already shipped with. Keeps the modal's "what's new" list tight
  // for users who reload often. If the SHA sets don't intersect (e.g.
  // big jump or dev mode), fall back to showing everything the server
  // returned.
  let newNotes = $derived.by(() => {
    if (!hud.serverBuildInfo) return [];
    const seen = new Set(BUILD_INFO.notes.map((n) => n.sha));
    const filtered = hud.serverBuildInfo.notes.filter((n) => !seen.has(n.sha));
    return filtered.length > 0 ? filtered : hud.serverBuildInfo.notes;
  });
</script>

{#if hud.connectionState === "reconnecting"}
  <div class="scrim">
    <div class="modal panel reconnect">
      <div class="spinner"></div>
      <div class="head">
        <div class="display">Reconnecting</div>
        <div class="subtitle">The server may be updating.</div>
      </div>
    </div>
  </div>
{:else if hud.connectionState === "update-available" && hud.serverBuildInfo}
  <div class="scrim">
    <div class="modal panel update">
      <div class="head">
        <div class="hud-label">openspace updated</div>
        <div class="display">A new build is ready</div>
      </div>
      {#if newNotes.length > 0}
        <div class="whats-new">
        <div class="hud-label">What's new</div>
        <ul class="notes">
          {#each newNotes.slice(0, 8) as note (note.sha)}
            <li><span class="note-sha">{note.sha}</span> {note.subject}</li>
          {/each}
        </ul>
        </div>
      {/if}
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={stay} disabled={!countdownActive}>
          {#if countdownActive}Stay{:else}Staying…{/if}
        </button>
        <button type="button" class="btn btn-primary" onclick={refresh}>
          {#if countdownActive}
            Refresh now ({countdown}s)
          {:else}
            Refresh now
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    z-index: 100;
  }
  .panel {
    width: min(480px, calc(100vw - 32px));
    box-sizing: border-box;
    font-family: var(--font-ui);
  }
  .head {
    padding: 22px 28px 20px;
  }
  .display {
    font-size: 28px;
  }
  .subtitle {
    margin-top: 8px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .reconnect {
    display: flex;
    width: max-content;
    max-width: calc(100vw - 32px);
  }
  /* A cell being filled in, over and over. */
  .spinner {
    flex: none;
    width: 5px;
    background: linear-gradient(var(--accent-hi), var(--accent-hi)) no-repeat 0 0 / 100% 34% var(--control);
    animation: run 1.2s ease-in-out infinite alternate;
  }
  @keyframes run {
    to {
      background-position: 0 100%;
    }
  }
  .update > :global(* + *) {
    border-top: 1px solid var(--line);
  }
  .update .display {
    margin-top: 10px;
  }
  .whats-new {
    padding: 16px 28px 18px;
  }
  .notes {
    margin: 10px 0 0;
    padding: 0;
    list-style: none;
    font-size: 12px;
    line-height: 1.5;
    color: var(--text);
  }
  .notes li + li {
    margin-top: 6px;
  }
  .note-sha {
    margin-right: 6px;
    font-family: var(--font-num);
    font-size: 10px;
    color: var(--text-faint);
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1.6fr;
    height: 48px;
  }
  .actions .btn {
    padding: 0 12px;
    border: 0;
  }
</style>
