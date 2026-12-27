import type { TelemetryMessage } from "@openspace/shared";

type Data = NonNullable<TelemetryMessage["data"]>;

/** A frame longer than this was a visible hitch. */
const SLOW_FRAME_MS = 50;
/** A snapshot this long after the one before came late (they are due every 33 ms). */
const LATE_SNAPSHOT_MS = 60;
/** Errors reported in one visit, so a loop that throws every frame says so only a few times. */
const MAX_ERRORS = 5;

/**
 * Tells the server how the game is running here, for the record of play it
 * keeps (server `telemetry.ts`): a line every `everyMs` with the worst of
 * what happened since the last, errors as they happen, and the pilot's
 * "that looked wrong" (`mark`). All of it is numbers about the game; nothing
 * about the pilot beyond the browser and screen size sent once on joining.
 */
export class Reporter {
  private frames = 0;
  private frameMs = 0;
  private frameMax = 0;
  private slow = 0;
  private drift = 0;
  private driftSum = 0;
  private error = 0;
  private snapshotMax = 0;
  private late = 0;
  private since: number | null = null;
  private errors = 0;

  constructor(
    private readonly send: (msg: TelemetryMessage) => void,
    private readonly everyMs = 15_000,
  ) {}

  hello(data: Data) {
    this.send({ what: "hello", data });
  }

  /** A snapshot arrived, `gapMs` after the last. */
  snapshot(gapMs: number) {
    this.snapshotMax = Math.max(this.snapshotMax, gapMs);
    if (gapMs > LATE_SNAPSHOT_MS) this.late++;
  }

  /**
   * A frame was drawn. `drift` is how far the server's word last moved the
   * predicted ship and `error` how much of that is still being smoothed
   * away. Sends a report when one is due, with `more` added to it.
   */
  frame(now: number, dtMs: number, drift: number, error: number, more: () => Data) {
    this.since ??= now;
    this.frames++;
    this.frameMs += dtMs;
    this.frameMax = Math.max(this.frameMax, dtMs);
    if (dtMs > SLOW_FRAME_MS) this.slow++;
    this.drift = Math.max(this.drift, drift);
    this.driftSum += drift;
    this.error = Math.max(this.error, error);
    if (now - this.since < this.everyMs) return;
    this.send({ what: "perf", data: { ...this.window(), ...more() } });
    this.reset(now);
  }

  /** The tab was hidden: what was gathered says nothing about play. */
  pause() {
    this.reset(null);
  }

  /** The pilot says something looked wrong just now. */
  mark(more: Data) {
    this.send({ what: "mark", data: { ...this.window(), ...more } });
  }

  /** Something threw. */
  failed(message: string, where = "") {
    if (this.errors++ >= MAX_ERRORS) return;
    this.send({ what: "error", data: { message, where } });
  }

  private window(): Data {
    const n = Math.max(1, this.frames);
    return {
      fps: this.frameMs > 0 ? (this.frames * 1000) / this.frameMs : 0,
      frameMaxMs: this.frameMax,
      slowFrames: this.slow,
      driftMax: this.drift,
      driftMean: this.driftSum / n,
      errorMax: this.error,
      snapshotMaxMs: this.snapshotMax,
      lateSnapshots: this.late,
    };
  }

  private reset(now: number | null) {
    this.frames = this.frameMs = this.frameMax = this.slow = 0;
    this.drift = this.driftSum = this.error = this.snapshotMax = this.late = 0;
    this.since = now;
  }
}
