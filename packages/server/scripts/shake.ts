/** Hulls of several shapes flown into rocks and held there, on the real simulation: how much they shake
 *  (going back on the last tick's way, per tick), and how long they take to leave.
 *  KIND=patch|mid|giant N=30 bun --conditions=source scripts/shake.ts */
import { createTestWorld } from "../src/testWorld.js";
import { makeRock } from "../src/rock-field.js";
import type { RockKind } from "../src/rocks.js";
const SHAPES: Record<string, [number, number][]> = {
  core: [],
  line: [[-2, 0], [1, 0]],
  block: [[-1, -1], [0, -1], [1, -1], [1, 0], [-1, 1], [0, 1], [1, 1]],
  wings: [[0, -1], [0, -2], [0, -3], [0, 1], [0, 2], [0, 3]],
  ell: [[-2, 0], [-2, 1], [-2, 2], [1, 0]],
  big: Array.from({ length: 49 }, (_, i) => [(i % 7) - 3, Math.floor(i / 7) - 3] as [number, number]).filter(([x, y]) => (x || y) && !(x === -1 && y === 0)),
};
let seed = Number(process.env.SEED ?? 7); const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const N = Number(process.env.N ?? 12);
const kinds = (process.env.KIND ? [process.env.KIND] : ["patch", "mid", "giant"]) as RockKind[];
for (const kind of kinds) for (const [name, cells] of Object.entries(SHAPES)) {
  let took = 0, slowest = 0, shake = 0, worst = 0, stuck = 0, spin = 0, trials = 0, dead = 0; const bad: string[] = [];
  for (let n = 0; n < N; n++) {
    const w = await createTestWorld();
    const rock = makeRock("k1", kind, 20000, 20000, rnd);
    w.ctx.grids.rocks.add(rock);
    const a = rnd() * 6.283, far = rock.radius + 300;
    const p = w.addPilot("a", 20000 + Math.cos(a) * far, 20000 + Math.sin(a) * far);
    for (const [gx, gy] of cells) w.addModule("a", "hull", gx, gy);
    const off = (rnd() - 0.5) * rock.radius * 1.6;
    const tx = 20000 - Math.sin(a) * off, ty = 20000 + Math.cos(a) * off;
    let px = 0, py = 0, pr = 0, s = 0, wst = 0, sp = 0, lx = p.x, ly = p.y, lr = p.rotation;
    for (let t = 0; t < 420; t++) {
      w.pushInput("a", tx, ty); w.tick();
      const dx = p.x - lx, dy = p.y - ly, dr = p.rotation - lr;
      if (t > 200) {
        const back = -(dx * px + dy * py) / Math.max(1e-6, Math.hypot(px, py));
        if (back > 0.05) { s += back; wst = Math.max(wst, back); }
        if (dr * pr < 0) sp += Math.min(Math.abs(dr), Math.abs(pr));
      }
      px = dx; py = dy; pr = dr; lx = p.x; ly = p.y; lr = p.rotation;
    }
    trials++; shake += s / 220; worst = Math.max(worst, wst); spin += sp / 220;
    if (s / 220 > 0.3) bad.push(`n${n} ${(s / 220).toFixed(2)}`);
    if (p.hp <= 0) { dead++; continue; }
    // Away from the rock's middle, as a pilot would: how long until it is clear of it?
    const out = Math.atan2(p.y - 20000, p.x - 20000);
    const d0 = Math.hypot(p.x - 20000, p.y - 20000);
    let t = 0;
    for (; t < 300 && Math.hypot(p.x - 20000, p.y - 20000) < d0 + 200; t++) { w.pushInput("a", 20000 + Math.cos(out) * 9000, 20000 + Math.sin(out) * 9000); w.tick(); }
    took += t; if (t >= 300) stuck++; else slowest = Math.max(slowest, t);
  }
  console.log(`${kind.padEnd(6)} ${name.padEnd(6)} shake/tick ${(shake / trials).toFixed(3)} worst ${worst.toFixed(2)} spin/tick ${(spin / trials).toFixed(4)} stuck ${stuck}/${trials} ticks to leave ${(took / trials).toFixed(0)} slowest ${slowest} dead ${dead} ${bad.join(" ")}`);
}
