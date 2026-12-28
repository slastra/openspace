/**
 * Colyseus loads `@pm2/io` for two gauges only a PM2 dashboard would show, and
 * loading it starts all its other metrics too. One of them asks for heap
 * statistics every second, which in Bun stops the game for about a tick.
 *
 * `@pm2/io` uses the instance registered under this symbol when there is one,
 * so register one that does nothing. Import this before anything of Colyseus.
 */
interface Pm2Stub {
  metric(options: { id: string; name: string; value: () => number }): void;
}

const registry = globalThis as typeof globalThis & { [key: symbol]: Pm2Stub | undefined };
registry[Symbol.for("@pm2/io")] ??= { metric() {} };
