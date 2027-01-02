<script lang="ts">
  import { noteParts } from "../price-marks.js";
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
      class:threat={entry.kind === "threat" && entry.up}
      class:good={entry.kind === "notice" && entry.good}
      class:mate={entry.kind === "emote" && entry.mate}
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
          {#if entry.byEdge}<span class="how">flew into the edge</span>{:else if entry.byRock}<span class="how">crashed into a rock</span>{/if}
        {/if}
      {:else if entry.kind === "emote"}
        {#if entry.mate}<span class="team">Team</span>{/if}
        <span class="name" style="color: {entry.senderColor}"
          >{entry.senderName}</span
        >
        <span class="emote">{EMOTE_GLYPHS[entry.emote] ?? "•"}</span>
      {:else if entry.kind === "bounty"}
        <span>Destroyed</span>
        {#if (entry.count ?? 1) > 1}<span>{entry.count}{entry.victimName ? " of" : ""}</span>{/if}
        {#if entry.victimName}
          <span class="name" style="color: {entry.victimColor}">{entry.victimName}'s</span>
        {/if}
        <span>{(entry.count ?? 1) > 1 ? "parts" : entry.moduleLabel}</span>
        <span class="reward">+{entry.reward}</span>
      {:else if entry.kind === "hunted"}
        {#if entry.ramming}
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>has no weapons left and is going to ram you</span>
        {:else if entry.called}
          <span>The</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>called {entry.pack === 1 ? "another pirate" : `${entry.pack} other pirates`} to attack you</span>
        {:else if entry.pack > 0}
          <span>A pack of {entry.pack}{entry.scouted ? " built to beat your ship" : ""} is hunting you, led by a</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
        {:else if entry.bounty}
          <span>A</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>is after your bounty</span>
        {:else}
          <span>You provoked a</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
        {/if}
      {:else if entry.kind === "boss"}
        {#if !entry.named}<span>A</span>{/if}
        <span class="name" style="color: {entry.color}">{entry.name}</span>
        <span>has arrived with {entry.cores === 1 ? "a core" : `${entry.cores} cores`} aboard. It's marked on your map</span>
      {:else if entry.kind === "wanted"}
        {#if entry.phase === "claimed" && entry.by}
          <span class="name" style="color: {entry.by.color}">{entry.by.name}</span>
          <span>collected the bounty on</span>
          {#if entry.own}<span>you</span>{:else}<span class="name" style="color: {entry.color}">{entry.name}</span>{/if}
          <span class="reward">+{entry.reward}</span>
        {:else if entry.own}
          <span>
            {entry.phase === "on"
              ? `Your ship is by far the biggest. There's a bounty of ${entry.reward} on you, and everyone can see you on the map`
              : "The bounty on you is off"}
          </span>
        {:else if entry.phase === "on"}
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>has by far the biggest ship. Destroy it for {entry.reward} minerals. It's marked on your map</span>
        {:else}
          <span>The bounty on</span>
          <span class="name" style="color: {entry.color}">{entry.name}</span>
          <span>is off</span>
        {/if}
      {:else if entry.kind === "threat"}
        <span class="name">Threat {entry.level}.</span>
        <span>{entry.up ? `${entry.name} is sunk.` : `${entry.name} lost their ship.`} {entry.note}</span>
      {:else if entry.kind === "notice"}
        <span
          >{#each noteParts(entry.text) as part, i (i)}{#if "text" in part}{part.text}{:else}<span class="price {part.ore}">{part.amount}</span>{/if}{/each}</span
        >
      {/if}
    </div>
  {/each}
</div>

<style>
  .feed {
    display: flex;
    flex-direction: column;
  }
  .toast {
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
  /* An amount of an ore, inside a line: its swatch as the build cards have
     it (a nugget for gold, a square for the rest), and the number in its
     color. */
  .price {
    white-space: nowrap;
    font-weight: 600;
    color: var(--ore-ink);
  }
  .price::before {
    content: "";
    display: inline-block;
    width: 0.62em;
    height: 0.62em;
    margin-right: 0.28em;
    background: var(--ore-ink);
  }
  .price.gold {
    --ore-ink: var(--mineral);
  }
  .price.gold::before {
    clip-path: polygon(20% 0, 96% 18%, 100% 72%, 58% 100%, 0 64%);
  }
  .price.jade {
    --ore-ink: var(--jade);
  }
  .price.cobalt {
    --ore-ink: var(--cobalt);
  }
  .price.ruby {
    --ore-ink: var(--ruby);
  }
  .price.iron {
    --ore-ink: var(--iron);
  }
  .toast.threat {
    color: var(--danger);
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
  .how {
    margin-left: 8px;
    color: var(--text-faint);
  }
  .emote {
    margin-left: 8px;
    font-size: 15px;
  }
  /* From an ally: it is meant for this pilot, so it is lit and says so. */
  .toast.mate {
    background: color-mix(in srgb, var(--ok) 16%, #000);
    border-color: var(--ok);
    position: relative;
    z-index: 1;
  }
  .team {
    margin-right: 9px;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--ok-hi);
  }
  @media (--compact) {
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
