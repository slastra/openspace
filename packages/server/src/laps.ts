/** Splits a tick into its parts, so a slow one can say where the time went. */
export class Laps {
  private parts = new Map<string, number>();
  private began = 0;
  private last = 0;

  constructor(private readonly clock: () => number = () => performance.now()) {}

  start() {
    this.parts.clear();
    this.began = this.last = this.clock();
  }

  /** What ran since the last lap was `name`. */
  lap(name: string) {
    const now = this.clock();
    this.parts.set(name, (this.parts.get(name) ?? 0) + now - this.last);
    this.last = now;
  }

  get total(): number {
    return this.last - this.began;
  }

  /** The parts that took `least` ms or more, longest first. */
  slowest(least: number): Record<string, number> {
    return Object.fromEntries(
      [...this.parts]
        .filter(([, ms]) => ms >= least)
        .sort((a, b) => b[1] - a[1])
        .map(([name, ms]) => [name, Math.round(ms * 10) / 10]),
    );
  }
}
