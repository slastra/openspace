import { appendFile, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/**
 * A record of play for looking at afterwards: one JSON object per line, in a
 * file per day under `TELEMETRY_DIR`. Nothing is written when that isn't set,
 * so tests and a plain dev server stay quiet. `scripts/telemetry.mjs` fetches
 * and reads it.
 */
export interface Telemetry {
  readonly on: boolean;
  log(kind: string, data: object): void;
}

/** Where lines go. */
export interface Sink {
  write(line: string): void;
}

export const NO_TELEMETRY: Telemetry = { on: false, log: () => {} };

/** Days a file is kept. */
const KEEP_DAYS = 21;
/** A day's file stops growing here, so a bug that logs every tick can't fill the disk. */
const MAX_DAY_BYTES = 64 * 1024 * 1024;

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Append to `<dir>/<day>.jsonl`, dropping files older than `KEEP_DAYS`. */
export function fileSink(dir: string, clock: () => number = Date.now): Sink {
  mkdirSync(dir, { recursive: true });
  let day = "";
  let bytes = 0;
  let full = false;
  const open = (now: number) => {
    day = dayOf(now);
    const path = join(dir, `${day}.jsonl`);
    try {
      bytes = statSync(path).size;
    } catch {
      bytes = 0;
    }
    full = false;
    const oldest = dayOf(now - KEEP_DAYS * 86_400_000);
    for (const name of readdirSync(dir)) {
      if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(name) && name.slice(0, 10) < oldest) unlinkSync(join(dir, name));
    }
  };
  return {
    write(line) {
      const now = clock();
      if (dayOf(now) !== day) open(now);
      if (full) return;
      bytes += line.length + 1;
      if (bytes > MAX_DAY_BYTES) {
        full = true;
        line = JSON.stringify({ t: new Date(now).toISOString(), kind: "full" });
      }
      // In order, and without holding up the tick.
      appendFile(join(dir, `${day}.jsonl`), line + "\n", (err) => {
        if (err) console.error("[telemetry] write failed", err.message);
      });
    },
  };
}

/** Stamp each record with the time and whatever is the same for all of them. */
export function createTelemetry(sink: Sink, common: object = {}, clock: () => number = Date.now): Telemetry {
  return {
    on: true,
    log(kind, data) {
      sink.write(JSON.stringify({ t: new Date(clock()).toISOString(), kind, ...common, ...data }));
    },
  };
}

/** From the environment: on when `TELEMETRY_DIR` names a folder. */
export function telemetryFromEnv(common: object = {}): Telemetry {
  const dir = process.env.TELEMETRY_DIR;
  if (!dir) return NO_TELEMETRY;
  try {
    return createTelemetry(fileSink(dir), common);
  } catch (err) {
    console.error("[telemetry] off:", err instanceof Error ? err.message : err);
    return NO_TELEMETRY;
  }
}

/** Middle, 99th percentile and largest of some samples, to two decimals. */
export function spread(samples: number[]): { p50: number; p99: number; max: number } {
  if (samples.length === 0) return { p50: 0, p99: 0, max: 0 };
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = (f: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]!, 2);
  return { p50: at(0.5), p99: at(0.99), max: round(sorted.at(-1)!, 2) };
}

export function round(v: number, places = 1): number {
  const k = 10 ** places;
  return Math.round(v * k) / k;
}

/** What a client may send about itself: small, flat, numbers and short strings. */
export function cleanReport(raw: unknown, maxKeys = 40): Record<string, number | string | boolean> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, number | string | boolean> = {};
  let n = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (++n > maxKeys) break;
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(key) || key === "t" || key === "kind") continue;
    if (typeof value === "number" && Number.isFinite(value)) out[key] = round(value, 2);
    else if (typeof value === "boolean") out[key] = value;
    else if (typeof value === "string") out[key] = value.slice(0, 400);
  }
  return out;
}

/** At most `count` in any `perMs`, per key. */
export class RateLimit {
  private readonly seen = new Map<string, number[]>();
  constructor(
    private readonly count: number,
    private readonly perMs: number,
  ) {}
  allow(key: string, now: number): boolean {
    const times = (this.seen.get(key) ?? []).filter((t) => now - t < this.perMs);
    if (times.length >= this.count) {
      this.seen.set(key, times);
      return false;
    }
    times.push(now);
    this.seen.set(key, times);
    return true;
  }
  forget(key: string) {
    this.seen.delete(key);
  }
}
