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
const ALL = [["patch", 1], ["patch", 3], ["patch", 6], ["mid", 6], ["mid", 12], ["mid", 12, true], ["giant", 6], ["giant", 12], ["giant", 12, true], ["giant", 30, true]] as [string, number, boolean?][];
const only = process.env.CASE;
for (const [kind, n, order] of only ? [ALL[Number(only)]!] : ALL) {
  const out: number[][] = [];
  let ms = 0;
  for (let rep = 0; rep < 4; rep++) {
    const w = await createTestWorld();
    const rs = [makeRock("k1", kind as RockKind, 20_000, 20_000, Math.random)];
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
