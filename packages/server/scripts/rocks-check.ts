import { Rocks } from "../src/rocks.js";
import { RockField } from "../src/rock-field.js";
import { RockPaths } from "../src/rock-paths.js";
const rocks = new Rocks();
let t = performance.now();
const field = new RockField(rocks);
field.fill();
console.log("fill ms", (performance.now() - t).toFixed(0), "rocks", rocks.byId.size, "sites", field.sites.length, "rss", (process.memoryUsage.rss() / 1e6) | 0);
for (const kind of ["patch", "mid", "giant"] as const) {
  const s = field.sites.filter((x) => x.kind === kind);
  const avg = (f: (x: (typeof s)[0]) => number) => (s.reduce((a, b) => a + f(b), 0) / s.length).toFixed(0);
  console.log(kind, s.length, "minerals", avg((x) => x.rock.minerals), "open faces", avg((x) => x.rock.faces().length), "reach", avg((x) => x.rock.radius), "blocks", avg((x) => x.rock.grid.fill.length));
}
const giant = field.sites[0]!.rock;
for (let i = 0; i < 20; i++) new RockPaths().outToward(giant, 0, 0);
t = performance.now();
for (let i = 0; i < 50; i++) new RockPaths().outToward(giant, 0, 0);
console.log("way out of a giant ms", ((performance.now() - t) / 50).toFixed(2));

/** What a pilot's first miners bring in, at each kind of rock. */
import { createTestWorld } from "../src/testWorld.js";
import { makeRock } from "../src/rock-field.js";
import type { RockKind } from "../src/rocks.js";
import { rockSpotId } from "@openspace/shared";
const ALL = (process.env.ORES ? [] : [["patch", 1], ["patch", 3], ["patch", 6], ["mid", 6], ["mid", 12], ["mid", 12, true], ["giant", 6], ["giant", 12], ["giant", 12, true], ["giant", 30, true]]) as [string, number, boolean?][];
const only = process.env.CASE;
for (const [kind, n, order] of only ? [ALL[Number(only)]!] : ALL) {
  const out: number[][] = [];
  let ms = 0;
  for (let rep = 0; rep < 4; rep++) {
    const w = await createTestWorld();
    // The bigger rocks as the field deals them, with an ore of their own (FINE=0: without).
    const rs = [makeRock("k1", kind as RockKind, 20_000, 20_000, Math.random, kind === "patch" ? 0 : Number(process.env.FINE ?? 1 + (rep % 4)))];
    for (const r of rs) w.ctx.grids.rocks.add(r);
    const r0 = rs[0]!;
    const face = r0.faces()[0] ?? 0;
    const fx = r0.grid.cellX(face), fy = r0.grid.cellY(face);
    const a = Math.atan2(fy - r0.y, fx - r0.x);
    const far = (kind === "patch" ? 230 : 330);
    const ship = w.addPilot("a", fx + Math.cos(a) * far, fy + Math.sin(a) * far);
    for (let i = 0; i < Math.ceil(n / 4); i++) w.addModule("a", "bay", -2 - i, 0);
    for (let i = 0; i < n; i++) w.addUnit("a", "miner", ship.x, ship.y).docked = true;
    if (order) { // at the richest spot, shown or not
      const near = [...r0.ore.keys()].filter((i) => r0.ore[i]! > 0 && !r0.shown[i] && Math.hypot(r0.grid.cellX(i) - ship.x, r0.grid.cellY(i) - ship.y) < 800);
      if (near.length) ship.focusTargetId = rockSpotId(r0.id, near[Math.floor(near.length / 2)]!);
    }
    const marks: number[] = [];
    const t0 = performance.now();
    for (let s = 1; s <= 120; s++) { for (let t = 0; t < 30; t++) { w.pushInput("a", ship.x, ship.y); w.tick(); } if (s % 30 === 0) marks.push(w.ctx.creditAccrual.get("a") ?? 0); }
    out.push(marks);
    ms += (performance.now() - t0) / 3600;
  }
  const mean = [0, 1, 2, 3].map((i) => (out.reduce((s, m) => s + m[i]!, 0) / out.length).toFixed(0));
  console.log(kind.padEnd(6), String(n).padStart(2), "miners", order ? "ordered at buried ore" : "on their own", "| minerals by 30/60/90/120 s:", mean.join(" "), "| worst", Math.min(...out.map((m) => m[3]!)).toFixed(0), "| ms a tick", (ms / out.length).toFixed(2));
}

/**
 * The ores. Where each is from a start, how much there is, and how fast ten
 * miners bring one home: the numbers the prices are set against. Run with
 * ORES=1 to see only this part.
 */
import { CORE_TYPES, FINE_ORES, FLEET_KINDS, MAX_CORE_LEVEL, coreLevelPrice, coreOre, WORLD_HEIGHT, WORLD_WIDTH, dronePrice, fleetPrice, oreAt, oreFor, partPrice, upgradePrice, withFleetLevel } from "@openspace/shared";
{
  const withOre = field.sites.filter((s) => s.rock.fine > 0);
  console.log("\nore rocks", withOre.length, "of", field.sites.length);
  for (const ore of FINE_ORES) {
    const mine = withOre.filter((s) => oreAt(s.rock.fine) === ore);
    const sum = (kind: string) => mine.filter((s) => s.kind === kind).reduce((a, s) => a + s.rock.fineLeft, 0);
    console.log(ore.padEnd(7), "mid", mine.filter((s) => s.kind === "mid").length, "holding", sum("mid"), "| giants", mine.filter((s) => s.kind === "giant").length, "holding", sum("giant"));
  }
  // From 400 spots a pilot might start at: the way to the nearest rock of each ore.
  const ways: Record<string, number[]> = Object.fromEntries(FINE_ORES.map((o) => [o, []]));
  const all: number[] = [];
  for (let n = 0; n < 400; n++) {
    const x = 4000 + Math.random() * (WORLD_WIDTH - 8000);
    const y = 4000 + Math.random() * (WORLD_HEIGHT - 8000);
    let worst = 0;
    for (const ore of FINE_ORES) {
      const near = Math.min(...withOre.filter((s) => oreAt(s.rock.fine) === ore).map((s) => Math.hypot(s.rock.x - x, s.rock.y - y)));
      ways[ore]!.push(near);
      worst = Math.max(worst, near);
    }
    all.push(worst);
  }
  const at = (list: number[], share: number) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * share)]!.toFixed(0);
  for (const ore of FINE_ORES) console.log(ore.padEnd(7), "nearest: median", at(ways[ore]!, 0.5), "9 in 10 within", at(ways[ore]!, 0.9), "worst", at(ways[ore]!, 1));
  console.log("all four: median", at(all, 0.5), "9 in 10 within", at(all, 0.9), "worst", at(all, 1));

  // What a ship with everything at the top takes.
  const BUILD: Record<string, number> = { turret: 8, cannon: 4, shield: 4, medbay: 2, armor: 12, engine: 6, bay: 4, saw: 2, hull: 40 };
  // Its drones, which are bought again as they are lost: these are one set.
  const DRONES: Record<string, number> = { miner: 10, rammer: 6, gunner: 8, laser: 8, repair: 4, shielder: 4 };
  const need: Record<string, number> = { gold: 0, jade: 0, cobalt: 0, ruby: 0, iron: 0 };
  const first: Record<string, number> = { jade: 0, cobalt: 0, ruby: 0, iron: 0 };
  const pay = (price: { gold: number; ore: string | null; amount: number }, n: number) => {
    need.gold! += price.gold * n;
    if (price.ore) need[price.ore]! += price.amount * n;
    if (price.ore) first[price.ore]! += price.amount * n;
  };
  for (const [kind, n] of Object.entries(DRONES)) pay(dronePrice(kind), n);
  for (const [kind, n] of Object.entries(BUILD)) {
    pay(partPrice(kind), n);
    for (const level of [1, 2]) {
      const price = upgradePrice({ kind, level });
      if (!price) continue;
      need.gold! += price.gold * n;
      if (price.ore) need[price.ore]! += price.amount * n;
    }
  }
  for (const kind of FLEET_KINDS) {
    for (const level of [1, 2]) {
      const price = fleetPrice(withFleetLevel(0, kind, level), kind)!;
      need.gold! += price.gold;
      need[oreFor(kind)!]! += price.amount;
    }
  }
  // One sub core of each type, raised to the top.
  for (const type of CORE_TYPES) {
    pay(partPrice("subcore", type), 1);
    need[coreOre(type)!]! += coreLevelPrice(type).amount * (MAX_CORE_LEVEL - 1);
  }
  console.log("a full build takes", JSON.stringify(need), "ore in all", FINE_ORES.reduce((a, o) => a + need[o]!, 0));
  console.log("of that, to build it all at level 1 and fly one set of drones:", JSON.stringify(first));
  for (const kind of ["turret", "cannon", "medbay", "shield"]) console.log("a first", kind, JSON.stringify(partPrice(kind)));
  for (const kind of ["gunner", "laser", "repair", "shielder"]) console.log("a", kind, JSON.stringify(dronePrice(kind)));

  // What ten miners bring home from a rock of an ore, a minute at a time.
  const rates: Record<string, number> = {};
  for (const [kind, n] of [["mid", 10], ["giant", 10], ["giant", 20]] as const) {
    const fine: number[][] = [];
    const gold: number[][] = [];
    for (let rep = 0; rep < 3; rep++) {
      const w = await createTestWorld();
      const rock = makeRock("k1", kind, 20_000, 20_000, Math.random, 1 + (rep % 4));
      w.ctx.grids.rocks.add(rock);
      // Beside its own ore, as a pilot who came for it would park.
      const face = rock.faces().find((i) => rock.kinds[i]! > 0 && rock.ore[i]! > 0) ?? rock.faces()[0] ?? 0;
      const fx = rock.grid.cellX(face);
      const fy = rock.grid.cellY(face);
      const a = Math.atan2(fy - rock.y, fx - rock.x);
      const ship = w.addPilot("a", fx + Math.cos(a) * 330, fy + Math.sin(a) * 330);
      for (let i = 0; i < Math.ceil(n / 4); i++) w.addModule("a", "bay", -2 - i, 0);
      for (let i = 0; i < n; i++) w.addUnit("a", "miner", ship.x, ship.y).docked = true;
      const f: number[] = [];
      const g: number[] = [];
      for (let s = 1; s <= 480; s++) {
        for (let t = 0; t < 30; t++) {
          w.pushInput("a", ship.x, ship.y);
          w.tick();
        }
        if (s % 120 === 0) {
          f.push((w.ctx.fineAccrual.get("a") ?? []).reduce((x, y) => x + y, 0));
          g.push(w.ctx.creditAccrual.get("a") ?? 0);
        }
      }
      fine.push(f);
      gold.push(g);
    }
    const mean = (rows: number[][]) => [0, 1, 2, 3].map((i) => (rows.reduce((s, m) => s + m[i]!, 0) / rows.length).toFixed(0));
    console.log(kind.padEnd(6), n, "miners beside the ore | ore by 2/4/6/8 min:", mean(fine).join(" "), "| gold:", mean(gold).join(" "));
    rates[`${kind}${n}`] = fine.reduce((s, m) => s + m[3]!, 0) / fine.length / 8;
  }
  const ore = FINE_ORES.reduce((a, o) => a + need[o]!, 0);
  console.log("ten miners at a giant: ore a minute", rates.giant10!.toFixed(1), "| a full build's ore in", (ore / rates.giant10!).toFixed(0), "min of digging, with twenty", (ore / rates.giant20!).toFixed(0));
}
