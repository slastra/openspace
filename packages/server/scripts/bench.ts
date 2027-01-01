/**
 * The same battle every time: big ships with full swarms circling each other
 * among rocks, stepped as fast as it will go. Prints what each part of a tick
 * costs, and a fingerprint of everything that happened. A change that is only
 * meant to be faster or tidier must leave the fingerprint as it was.
 *
 * Usage (from packages/server, on what production runs):
 *   bun --conditions=source scripts/bench.ts
 *   SHIPS=6 DRONES=40 SECONDS=60 bun --conditions=source scripts/bench.ts
 */
import { Encoder, StateView } from "@colyseus/schema";
import { MODULE_KIND_META, TICK_RATE_HZ } from "@openspace/shared";
import { Laps } from "../src/laps.js";
import { BOSS_TIERS, drawnDesign } from "../src/pirate-designs.js";
import { setModuleLevel } from "../src/building.js";
import { makeRock, RockField } from "../src/rock-field.js";
import { createTestWorld } from "../src/testWorld.js";
import { recomputeViews } from "../src/views.js";

const SHIPS = Number(process.env.SHIPS ?? 8);
const DRONES = Number(process.env.DRONES ?? 40);
const SECONDS = Number(process.env.SECONDS ?? 40);
/** Ticks not counted, while the engine is still compiling. */
const WARM_UP = 5 * TICK_RATE_HZ;
const CENTER = 20_000;
const DRONE_MIX = ["gunner", "laser", "miner", "repair", "rammer", "shielder", "gunner", "laser"];

let seed = 12345;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const w = await createTestWorld();
const laps = new Laps();
w.ctx.laps = laps;

// A whole arena of rocks, and a few more right where the battle is.
const field = new RockField(w.ctx.grids.rocks);
field.fill();
for (let i = 0; i < 12; i++) {
  const angle = (i / 12) * Math.PI * 2;
  const far = 900 + Math.random() * 1400;
  const x = CENTER + Math.cos(angle) * far;
  const y = CENTER + Math.sin(angle) * far;
  w.ctx.grids.rocks.add(makeRock(`b${i}`, i % 4 === 0 ? "mid" : "patch", x, y, Math.random));
}

const ids = Array.from({ length: SHIPS }, (_, i) => `ship${i}`);
function outfit(id: string) {
  const design = drawnDesign(BOSS_TIERS[1]!, 1);
  const ship = w.state.players.get(id)!;
  for (const m of design.modules) {
    const module = w.addModule(id, m.kind, m.gx, m.gy);
    if (MODULE_KIND_META[m.kind]!.upgradable) setModuleLevel(module, m.level ?? 1);
    // Tough enough that the battle is as big at the end as at the start.
    module.hp = module.maxHp = 30_000;
  }
  ship.hp = ship.maxHp = 30_000;
}
ids.forEach((id, i) => {
  const angle = (i / SHIPS) * Math.PI * 2;
  w.addPlayer(id, CENTER + Math.cos(angle) * 700, CENTER + Math.sin(angle) * 700);
  outfit(id);
});
const clients = ids.map((sessionId) => ({ sessionId, view: new StateView() }));
const visible = new Map<string, Set<string>>();
const encoder = new Encoder(w.state);
Encoder.BUFFER_SIZE = 4 * 1024 * 1024;
encoder.sharedBuffer = new Uint8Array(Encoder.BUFFER_SIZE);

let print = 2166136261;
const word = new Float64Array(1);
const halves = new Uint32Array(word.buffer);
function mark(n: number) {
  word[0] = n;
  print = Math.imul(print ^ halves[0]!, 16777619);
  print = Math.imul(print ^ halves[1]!, 16777619);
}

const parts = new Map<string, number>();
const times: number[] = [];
let bytes = 0;
let most = 0;
for (let tick = 0; tick < SECONDS * TICK_RATE_HZ; tick++) {
  // What is shot down is bought again, so there is always a full swarm.
  if (tick % 10 === 0) {
    const owned = new Map<string, number>();
    for (const u of w.state.units.values()) owned.set(u.ownerId, (owned.get(u.ownerId) ?? 0) + 1);
    for (const id of ids) {
      const ship = w.state.players.get(id)!;
      for (let n = owned.get(id) ?? 0; n < DRONES; n++) w.addUnit(id, DRONE_MIX[(n + tick / 10) % DRONE_MIX.length]!, ship.x, ship.y);
    }
  }
  ids.forEach((id, i) => {
    const ship = w.state.players.get(id)!;
    const angle = Math.atan2(ship.y - CENTER, ship.x - CENTER) + (i % 2 ? 0.7 : -0.7);
    const far = 500 + 300 * Math.sin(tick / 90 + i);
    w.pushInput(id, CENTER + Math.cos(angle) * far, CENTER + Math.sin(angle) * far);
  });
  laps.start();
  w.tick();
  laps.lap("deaths");
  recomputeViews(w.state, w.ctx.grids, clients, visible);
  laps.lap("views");
  const it = { offset: 1 };
  encoder.encode(it);
  const shared = it.offset;
  for (const c of clients) bytes += encoder.encodeView(c.view, shared, it).byteLength;
  encoder.discardChanges();
  laps.lap("sending");

  for (const map of [w.state.players, w.state.units, w.state.projectiles] as const) {
    for (const e of map.values()) {
      mark(e.x);
      mark(e.y);
      if ("hp" in e) mark(e.hp);
    }
  }
  for (const m of w.state.modules.values()) mark(m.hp + m.shield + m.rotation + m.fireCount);
  for (const set of visible.values()) mark(set.size);
  if (tick < WARM_UP) continue;
  times.push(laps.total);
  most = Math.max(most, w.state.units.size);
  for (const [name, ms] of Object.entries(laps.slowest(0))) parts.set(name, (parts.get(name) ?? 0) + ms);
}

times.sort((a, b) => a - b);
const at = (share: number) => times[Math.floor((times.length - 1) * share)]!.toFixed(2);
const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(`${SHIPS} ships, ${most} drones, ${w.state.modules.size} parts, ${times.length} ticks`);
console.log(`ms a tick: mean ${mean.toFixed(2)}  p50 ${at(0.5)}  p99 ${at(0.99)}  max ${at(1)}`);
for (const [name, ms] of [...parts].sort((a, b) => b[1] - a[1])) console.log(`  ${name.padEnd(11)} ${(ms / times.length).toFixed(3)}`);
console.log(`sent ${(bytes / SECONDS / TICK_RATE_HZ / SHIPS).toFixed(0)} bytes a tick to each`);
console.log(`fingerprint ${(print >>> 0).toString(16)}`);
