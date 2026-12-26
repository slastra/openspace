<script lang="ts">
  import { hud } from "./hudState.svelte.js";

  const fmt = (v: number, digits = 1) =>
    v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
</script>

{#if hud.debug}
  {@const d = hud.debug}
  <div class="debug hud-panel">
    <div class="title">F1 Debug</div>

    <div class="section">
      <div class="row"><span>FPS</span><span>{fmt(d.fps, 0)}</span></div>
      <div class="row"><span>Frame dt</span><span>{fmt(d.frameDtMeanMs)} / p99 {fmt(d.frameDtP99Ms)} ms</span></div>
    </div>

    <div class="section">
      <div class="row"><span>Snapshots</span><span>{fmt(d.snapshotsPerSec, 1)}/s</span></div>
      <div class="row"><span>Snap interval</span><span>{fmt(d.snapshotIntervalMeanMs)} / p99 {fmt(d.snapshotIntervalP99Ms)} ms</span></div>
      <div class="row"><span>Server offset</span><span>{fmt(d.serverOffsetMs)} ms</span></div>
      <div class="row"><span>RTT spread</span><span>{fmt(d.rttSpreadMs)} ms</span></div>
      <div class="row"><span>Interp delay</span><span>{fmt(d.interpDelayMs)} ms</span></div>
    </div>

    <div class="section">
      <div class="row"><span>Reconcile drift</span><span>{fmt(d.reconcileDriftU, 2)} u</span></div>
      <div class="row"><span>Prediction error</span><span>{fmt(d.predictionErrorU, 2)} u</span></div>
      <div class="row"><span>Pending inputs</span><span>{d.pendingInputs}</span></div>
    </div>

    <div class="section">
      <div class="row"><span>Players</span><span>{d.players}</span></div>
      <div class="row"><span>Units</span><span>{d.units}</span></div>
      <div class="row"><span>Asteroids</span><span>{d.asteroids}</span></div>
      <div class="row"><span>Projectiles</span><span>{d.projectiles}</span></div>
    </div>
  </div>
{/if}

<style>
  .debug {
    position: absolute;
    top: calc(var(--top-bar-h) + 60px);
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 12px;
    font-family: var(--font-num);
    font-size: 11px;
    color: var(--text-dim);
    pointer-events: none;
    user-select: none;
    min-width: 260px;
  }
  .title {
    font-family: var(--font-ui);
    font-weight: 600;
    color: var(--text-dim);
    font-size: 10px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    margin-bottom: 6px;
  }
  .section {
    padding: 4px 0;
    border-top: 1px solid var(--line);
  }
  .section:first-of-type {
    border-top: none;
    padding-top: 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    line-height: 1.5;
  }
  .row span:last-child {
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
</style>
