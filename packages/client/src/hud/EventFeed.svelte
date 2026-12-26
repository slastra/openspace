<script lang="ts">
  import { hud, FEED_TTL_MS } from "./hudState.svelte.js";

  // Map emote ids to display glyphs. Kept here (not in shared) so the
  // visual choice is a client concern; server only ships the enum kind.
  const EMOTE_GLYPHS: Record<string, string> = {
    greet: "👋",
    help: "⚠️",
    attack: "⚔️",
    truce: "🤝",
    thanks: "👍",
    love: "❤️",
    laugh: "😂",
    cry: "😢",
    rip: "💀",
  };

  // Re-derive each frame so the fade-out keys off elapsed time. The
  // ticker also calls hud.pruneFeed which removes expired entries; this
  // just animates the alpha during their final ~500ms.
  let now = $state(performance.now());
  $effect(() => {
    let raf = 0;
    const tick = () => {
      now = performance.now();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  function ageFraction(pushedAt: number): number {
    const age = now - pushedAt;
    return Math.max(0, Math.min(1, age / FEED_TTL_MS));
  }

  function alphaFor(pushedAt: number): number {
    const f = ageFraction(pushedAt);
    // Fade in over the first 80ms, hold opaque, fade out the last 500ms.
    const age = now - pushedAt;
    if (age < 80) return age / 80;
    if (f > 0.9) return Math.max(0, (1 - f) / 0.1);
    return 1;
  }
</script>

<div class="feed">
  {#each hud.events as entry (entry.pushedAt)}
    <div
      class="toast"
      class:involves-local={entry.kind === "kill" && entry.involvesLocal}
      class:bounty={entry.kind === "bounty"}
      class:notice={entry.kind === "notice"}
      class:good={entry.kind === "notice" && entry.good}
      style="opacity: {alphaFor(entry.pushedAt)}"
    >
      {#if entry.kind === "kill"}
        {#if entry.killerName}
          <span class="name" style="color: {entry.killerColor}"
            >{entry.killerName}</span
          >
          <span class="sep">☠</span>
          <span class="name" style="color: {entry.victimColor}"
            >{entry.victimName}</span
          >
        {:else}
          <span class="sep dim">☠</span>
          <span class="name" style="color: {entry.victimColor}"
            >{entry.victimName}</span
          >
        {/if}
      {:else if entry.kind === "emote"}
        <span class="name" style="color: {entry.senderColor}"
          >{entry.senderName}</span
        >
        <span class="emote">{EMOTE_GLYPHS[entry.emote] ?? "•"}</span>
      {:else if entry.kind === "bounty"}
        <span>Destroyed</span>
        {#if entry.victimName}
          <span class="name" style="color: {entry.victimColor}">{entry.victimName}'s</span>
        {/if}
        <span>{entry.moduleLabel}</span>
        <span class="reward">+{entry.reward}</span>
      {:else if entry.kind === "hunted"}
        {#if entry.ramming}
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>has no weapons left and is going to ram you</span>
        {:else}
          <span>You provoked a</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
        {/if}
      {:else if entry.kind === "boss"}
        <span>A</span>
        <span class="name" style="color: {entry.color}">{entry.name}</span>
        <span>has arrived with a core aboard. It's marked on your map</span>
      {:else if entry.kind === "notice"}
        <span>{entry.text}</span>
      {/if}
    </div>
  {/each}
</div>

<style>
  .feed {
    display: flex;
    flex-direction: column;
    align-items: center;
    max-width: 100%;
  }
  .toast {
    max-width: 100%;
    box-sizing: border-box;
    padding: 6px 16px;
    background: var(--panel-bg);
    border: 1px solid var(--line);
    font-family: var(--font-ui);
    font-size: 11px;
    letter-spacing: 0.02em;
    color: var(--text);
    transition: opacity 120ms ease;
    text-align: center;
    text-wrap: balance;
  }
  .toast + .toast {
    margin-top: -1px;
  }
  .toast.involves-local {
    background: var(--control);
  }
  .name {
    font-weight: 600;
  }
  .reward {
    margin-left: 8px;
    font-weight: 600;
    color: var(--mineral);
  }
  .toast.notice {
    color: var(--warn);
  }
  .toast.good {
    color: var(--ok-hi);
  }
  .sep {
    margin: 0 7px;
    color: var(--text-dim);
  }
  .sep.dim {
    color: var(--text-faint);
  }
  .emote {
    margin-left: 8px;
    font-size: 15px;
  }
  @media (--compact) {
    .feed {
      align-items: flex-start;
    }
    .toast {
      font-size: 10px;
      padding: 5px 12px;
      text-align: left;
    }
    .toast:nth-child(n + 4) {
      display: none;
    }
  }
</style>
