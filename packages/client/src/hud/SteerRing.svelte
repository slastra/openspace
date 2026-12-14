<script lang="ts">
  import { onMount } from "svelte";

  // Touch only. The first finger on the playfield steers the ship toward
  // itself (see input.ts); this ring marks that finger so it is clear which
  // touch is steering. It moves by writing a transform directly: no
  // reactive state changes while a finger drags.
  let el: HTMLDivElement;

  onMount(() => {
    let id: number | null = null;
    const place = (ev: PointerEvent) => {
      el.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    };
    const down = (ev: PointerEvent) => {
      if (id !== null || ev.pointerType !== "touch") return;
      if (!(ev.target instanceof HTMLCanvasElement)) return;
      id = ev.pointerId;
      place(ev);
      el.classList.add("on");
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === id) place(ev);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      id = null;
      el.classList.remove("on");
    };
    const opts = { passive: true } as const;
    window.addEventListener("pointerdown", down, opts);
    window.addEventListener("pointermove", move, opts);
    window.addEventListener("pointerup", up, opts);
    window.addEventListener("pointercancel", up, opts);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  });
</script>

<div class="steer" bind:this={el} aria-hidden="true"></div>

<style>
  .steer {
    position: fixed;
    left: 0;
    top: 0;
    width: 92px;
    height: 92px;
    margin: -46px 0 0 -46px;
    box-sizing: border-box;
    border: 1px dashed var(--text-dim);
    border-radius: 50%;
    opacity: 0;
    transition: opacity 160ms ease;
    pointer-events: none;
  }
  .steer:global(.on) {
    opacity: 0.7;
  }
</style>
