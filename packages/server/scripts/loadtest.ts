/**
 * Headless multi-client load harness. Spins up N Colyseus clients, has each
 * build a full hull, circle the world center and keep buying drones, and prints
 * a periodic summary of connection state, snapshot frequency, and entity
 * counts. Pair with a real browser client as the (N+1)th seat to feel the
 * room under load.
 *
 * Usage:
 *   pnpm --filter @openspace/server loadtest         # 14 bots, default endpoint
 *   CLIENTS=8 ENDPOINT=ws://localhost:2567 pnpm ... loadtest
 *
 * The bot loop is intentionally simple: every BOT_TICK_MS the bot picks a
 * cursor target near the center, sends an input message, and (every
 * SPAWN_INTERVAL_MS) a spawn-unit message. Every BUILD_INTERVAL_MS it asks for
 * its whole hull again, which rebuilds whatever is missing. Run the server with
 * DEV_SANDBOX=1 so the bots can afford it. No prediction, no rendering —
 * just enough traffic to mimic a busy player.
 */
import { Client } from "@colyseus/sdk";
import {
  ROOM_NAME,
  SERVER_PORT,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  TICK_RATE_HZ,
  UNIT_SPAWN_COOLDOWN_MS,
} from "@openspace/shared";

const N_CLIENTS = parseInt(process.env.CLIENTS ?? "14", 10);
const ENDPOINT = process.env.ENDPOINT ?? `ws://localhost:${SERVER_PORT}`;
const REPORT_INTERVAL_MS = 2000;
const BOT_TICK_MS = 1000 / TICK_RATE_HZ;
const SPAWN_INTERVAL_MS = UNIT_SPAWN_COOLDOWN_MS;
// All but rammers and miners take ore: run the server with DEV_SANDBOX=1, which
// hands it out, or the bots fly those two alone and build no turrets.
const KINDS = ["rammer", "miner", "gunner", "laser", "repair", "shielder"] as const;

const BUILD_INTERVAL_MS = 2000;
/** A diamond of modules around the core, inside out so each one connects. */
const HULL_PLAN: { kind: string; gx: number; gy: number }[] = [];
const PLAN_KINDS = ["hull", "hull", "bay", "hull", "turret"] as const;
for (let ring = 1; ring <= 3; ring++) {
  for (let gx = -ring; gx <= ring; gx++) {
    for (let gy = -ring; gy <= ring; gy++) {
      if (Math.abs(gx) + Math.abs(gy) !== ring) continue;
      HULL_PLAN.push({ kind: PLAN_KINDS[HULL_PLAN.length % PLAN_KINDS.length]!, gx, gy });
    }
  }
}

interface BotStats {
  id: number;
  name: string;
  connected: boolean;
  snapshots: number;
  lastSnapshotAt: number;
  inputsSent: number;
  spawnsSent: number;
  err?: string;
}

async function spawnBot(id: number): Promise<BotStats> {
  const stats: BotStats = {
    id,
    name: `Bot${id}`,
    connected: false,
    snapshots: 0,
    lastSnapshotAt: 0,
    inputsSent: 0,
    spawnsSent: 0,
  };
  const client = new Client(ENDPOINT);
  try {
    const room = await client.joinOrCreate(ROOM_NAME, { name: stats.name });
    room.reconnection.enabled = false;
    stats.connected = true;

    room.onStateChange(() => {
      stats.snapshots++;
      stats.lastSnapshotAt = Date.now();
    });
    room.onLeave(() => {
      stats.connected = false;
    });
    room.onError((code, msg) => {
      stats.err = `${code}: ${msg}`;
    });

    // Pick a wandering target — circle the center at a slow rate so the bots
    // distribute around the arena instead of stacking at one point.
    const orbitRadius = 600 + id * 20;
    const orbitSpeed = 0.4 + (id % 3) * 0.1; // rad/s
    const phaseOffset = (id / N_CLIENTS) * Math.PI * 2;
    let seq = 0;
    let lastSpawn = 0;
    let lastBuild = 0;
    const inputTimer = setInterval(() => {
      const t = Date.now() / 1000;
      const angle = phaseOffset + t * orbitSpeed;
      const targetX = WORLD_WIDTH / 2 + Math.cos(angle) * orbitRadius;
      const targetY = WORLD_HEIGHT / 2 + Math.sin(angle) * orbitRadius;
      seq++;
      // weight 0: the server floors it at the ship's real recent hull weight.
      room.send("input", { seq, targetX, targetY, charge: false, jump: false, weight: 0 });
      stats.inputsSent++;

      const now = Date.now();
      if (now - lastSpawn >= SPAWN_INTERVAL_MS) {
        const kind = KINDS[Math.floor(Math.random() * KINDS.length)]!;
        room.send("spawn-unit", { kind });
        stats.spawnsSent++;
        lastSpawn = now;
      }
      if (now - lastBuild >= BUILD_INTERVAL_MS) {
        for (const cell of HULL_PLAN) room.send("build-module", cell);
        lastBuild = now;
      }
    }, BOT_TICK_MS);

    shutdownHooks.push(async () => {
      clearInterval(inputTimer);
      await room.leave().catch(() => {});
    });
  } catch (e) {
    stats.err = e instanceof Error ? e.message : String(e);
  }
  return stats;
}

/** Per-bot teardown, run once on SIGINT/SIGTERM. Registering a signal
 *  listener disables Node's default exit, so the handler must exit itself. */
const shutdownHooks: (() => Promise<void>)[] = [];
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await Promise.allSettled(shutdownHooks.map((hook) => hook()));
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

async function main() {
  console.log(
    `[loadtest] connecting ${N_CLIENTS} bots → ${ENDPOINT}/${ROOM_NAME}`,
  );
  const bots: BotStats[] = [];
  // Stagger joins to avoid hammering the matchmaker simultaneously.
  for (let i = 0; i < N_CLIENTS; i++) {
    bots.push(await spawnBot(i));
    await new Promise((r) => setTimeout(r, 60));
  }
  const failed = bots.filter((b) => !b.connected);
  console.log(
    `[loadtest] connected=${bots.length - failed.length}/${bots.length} failed=${failed.length}`,
  );
  for (const f of failed) {
    console.warn(`  bot ${f.id}: ${f.err ?? "unknown error"}`);
  }

  // Periodic report.
  let lastTotalSnapshots = 0;
  setInterval(() => {
    const live = bots.filter((b) => b.connected);
    const totalSnapshots = bots.reduce((s, b) => s + b.snapshots, 0);
    const snapsPerSec =
      ((totalSnapshots - lastTotalSnapshots) / live.length) *
      (1000 / REPORT_INTERVAL_MS);
    lastTotalSnapshots = totalSnapshots;
    const totalInputs = bots.reduce((s, b) => s + b.inputsSent, 0);
    const totalSpawns = bots.reduce((s, b) => s + b.spawnsSent, 0);
    console.log(
      `[loadtest] live=${live.length} snaps/sec/bot=${snapsPerSec.toFixed(1)} ` +
        `total inputs=${totalInputs} spawns=${totalSpawns}`,
    );
  }, REPORT_INTERVAL_MS);
}

main().catch((e) => {
  console.error("[loadtest] fatal", e);
  process.exit(1);
});
