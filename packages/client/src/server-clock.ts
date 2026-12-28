import { pushBounded } from "./debug-metrics.js";
import { InterpolationDelay } from "./interpolation.js";

/** Snapshots kept for the F1 panel: about 2 s of them. */
const KEPT = 60;

/**
 * What time it is on the server, judged by when its snapshots arrive, so
 * samples are stamped and rendered in the same clock.
 *
 * Both directions are smoothed so a single jittery sample doesn't snap the
 * world relative to the camera-followed local ship: attack at ~10%/sample
 * (catches up to a sustained change in ~5 samples / 250ms), decay at
 * ~1%/sample. Late samples that briefly fall behind the buffer are absorbed by
 * capped extrapolation in RemoteInterpolator. The older "forever min" approach
 * pinned to the lowest-RTT sample seen and froze entities whenever transit
 * exceeded it.
 */
export class ServerClock {
  /** How far behind the server's time things are drawn. */
  readonly delay = new InterpolationDelay();
  /** This browser's clock minus the server's; null before the first snapshot. */
  offset: number | null = null;
  /** Server time of the newest snapshot. */
  latest = 0;
  readonly offsets: number[] = [];
  readonly intervals: number[] = [];
  readonly arrivals: number[] = [];

  /** `arrived` hears the time between each snapshot and the one before. */
  constructor(private arrived: (gapMs: number) => void) {}

  /** Colyseus delivers each changed entity in a snapshot through its own
   *  callback, so this is called once per entity with the same `serverTime`.
   *  Only the first counts: running the EMA per entity compounds the gain
   *  (1 - 0.9^K for K changed entities), so with a big swarm the offset tracked
   *  raw packet jitter and every interpolated entity wobbled against the
   *  predicted ship. */
  observe(serverTime: number, now = performance.now()): void {
    if (serverTime === this.latest) return;
    const last = this.arrivals.at(-1);
    if (last !== undefined) this.arrived(now - last);
    const offset = now - serverTime;
    if (this.offset === null) {
      this.offset = offset;
    } else {
      this.delay.observe(offset - this.offset);
      const gain = offset > this.offset ? 0.1 : 0.01;
      this.offset = this.offset * (1 - gain) + offset * gain;
    }
    if (this.latest !== 0) pushBounded(this.intervals, serverTime - this.latest, KEPT);
    this.latest = serverTime;
    pushBounded(this.arrivals, now, KEPT);
    pushBounded(this.offsets, offset, KEPT);
  }

  /** The server's time at `now`. */
  at(now: number): number {
    return this.offset === null ? now : now - this.offset;
  }
}
