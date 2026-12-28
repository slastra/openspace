<script lang="ts">
  import { SUGGESTION_MAX } from "@openspace/shared";
  import { isTouch } from "./device.js";

  let { onSuggest }: { onSuggest: (text: string) => Promise<boolean> } = $props();

  let open = $state(false);
  let text = $state("");
  let stage = $state<"writing" | "sending" | "sent" | "failed">("writing");
  let root: HTMLDivElement;
  let field = $state<HTMLTextAreaElement>();

  function toggle(ev: PointerEvent) {
    ev.preventDefault();
    open = !open;
    if (stage !== "sending") stage = "writing";
  }

  async function send() {
    const said = text.trim();
    if (!said || stage === "sending") return;
    stage = "sending";
    const ok = await onSuggest(said);
    stage = ok ? "sent" : "failed";
    // What didn't arrive stays, to be sent again.
    if (ok) text = "";
  }

  function onKey(ev: KeyboardEvent) {
    // None of these are for the ship.
    ev.stopPropagation();
    if (ev.key === "Escape") open = false;
    else if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      void send();
    }
  }

  $effect(() => {
    if (open) field?.focus();
  });
  $effect(() => {
    if (!open) return;
    const close = (ev: PointerEvent) => {
      if (!(ev.target instanceof Node && root.contains(ev.target))) open = false;
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  });
</script>

<div class="suggest" bind:this={root}>
  <button type="button" class="opener" aria-label="Leave a suggestion" title="Leave a suggestion" aria-expanded={open} onpointerdown={toggle}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 17v-1.6A6.5 6.5 0 1 1 15 15.4V17z" />
      <path d="M9.5 21h5" />
    </svg>
  </button>
  {#if open}
    <div class="sheet" role="group" aria-label="Leave a suggestion">
      {#if stage === "sent"}
        <div class="row sent">
          <span role="status">Thanks, it was sent.</span>
          <button type="button" onclick={() => (stage = "writing")}>Write another</button>
        </div>
      {:else}
        <label for="suggestion">What should we add or change?</label>
        <textarea
          id="suggestion"
          bind:this={field}
          bind:value={text}
          maxlength={SUGGESTION_MAX}
          rows="4"
          placeholder="An idea, a bug, something that's no fun"
          onkeydown={onKey}
        ></textarea>
        <div class="row">
          <span role="status">
            {#if stage === "failed"}It didn't go through. Try again in a while.{:else if !isTouch}Enter sends it{/if}
          </span>
          <button type="button" disabled={!text.trim() || stage === "sending"} onclick={send}>
            {stage === "sending" ? "Sending" : "Send"}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .suggest {
    position: relative;
    height: 100%;
  }
  button {
    margin: 0;
    background: none;
    border: 0;
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  button:disabled {
    color: var(--text-faint);
    cursor: default;
  }
  .opener {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 0;
    touch-action: none;
  }
  .opener:hover,
  .opener[aria-expanded="true"],
  .row button:not(:disabled):hover {
    background: var(--control);
    color: var(--accent-hi);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
  }
  /* Hangs from the bar; the strip is between them. */
  .sheet {
    position: absolute;
    top: calc(100% + 3px);
    right: 0;
    width: min(320px, calc(100vw - 64px));
    box-sizing: border-box;
    background: var(--bg);
    border: 1px solid var(--line);
    border-top: 0;
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--text);
  }
  label {
    display: block;
    margin: 0;
    padding: 11px 14px;
  }
  textarea {
    display: block;
    width: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: 10px 14px;
    background: none;
    border: solid var(--line);
    border-width: 1px 0;
    border-radius: 0;
    color: var(--text);
    font: inherit;
    /* Smaller, and a phone zooms in on it. */
    font-size: 16px;
    line-height: 1.4;
    resize: none;
    outline: 0;
  }
  textarea:focus-visible {
    border-color: var(--text-dim);
  }
  .row {
    display: flex;
    align-items: stretch;
    justify-content: flex-end;
    min-height: 40px;
  }
  .row span {
    flex: 1;
    align-self: center;
    padding: 6px 14px;
    color: var(--text-dim);
    font-size: 11px;
  }
  .row.sent {
    white-space: nowrap;
  }
  .row.sent span {
    color: var(--text);
    font-size: 12px;
  }
  .row button {
    padding: 0 18px;
    border-left: 1px solid var(--line);
  }
</style>
