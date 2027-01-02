/** How many of a ship's miners are out at a rock, over time. */
import { createTestWorld } from "../src/testWorld.js";
import { makeRock } from "../src/rock-field.js";
import type { RockKind } from "../src/rocks.js";
import { ROCK_OPEN } from "@openspace/shared";

let seed = Number(process.env.SEED ?? 7);
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
Math.random = rnd;
for (const [kind, n] of [["patch", 10], ["mid", 10], ["mid", 20], ["giant", 10], ["giant", 20], ["giant", 30]] as const) {
  const rows: string[] = [];
  for (let rep = 0; rep < 3; rep++) {
    const w = await createTestWorld();
    const rock = makeRock("k1", kind as RockKind, 20_000, 20_000, rnd, kind === "patch" ? 0 : 1 + (rep % 4));
    w.ctx.grids.rocks.add(rock);
    const face = rock.faces().find((i) => rock.ore[i]! > 0) ?? rock.faces()[0] ?? 0;
    const fx = rock.grid.cellX(face);
    const fy = rock.grid.cellY(face);
    const a = Math.atan2(fy - rock.y, fx - rock.x);
    // Parked beside its ore, and clear of the rock: a lobe of it may lie that way.
    const solid = (x: number, y: number) => {
      for (let dy = -120; dy <= 120; dy += 30) {
        for (let dx = -120; dx <= 120; dx += 30) {
          const i = rock.grid.cellAt(x + dx, y + dy);
          if (i >= 0 && rock.grid.fill[i]! > ROCK_OPEN) return true;
        }
      }
      return false;
    };
    let d = 200;
    while (solid(fx + Math.cos(a) * d, fy + Math.sin(a) * d)) d += 20;
    const ship = w.addPilot("a", fx + Math.cos(a) * d, fy + Math.sin(a) * d);
    // Bays around the core, joined to it.
    const spots = [[-1, 0], [0, 1], [0, -1], [-1, 1], [-1, -1], [-2, 0], [-2, 1], [-2, -1]] as const;
    for (let i = 0; i < Math.ceil(n / 4); i++) w.addModule("a", "bay", spots[i]![0], spots[i]![1]);
    const miners = Array.from({ length: n }, () => w.addUnit("a", "miner", ship.x, ship.y));
    for (const m of miners) m.docked = true;
    const out: number[] = [];
    let sum = 0;
    for (let s = 1; s <= 240; s++) {
      for (let t = 0; t < 30; t++) {
        w.pushInput("a", ship.x, ship.y);
        w.tick();
      }
      sum += miners.filter((m) => !m.docked).length;
      if (s % 60 === 0) {
        out.push(Math.round(sum / 60));
        sum = 0;
      }
    }
    const lode = w.ctx.lodes.get("a");
    if (process.env.DETAIL === `${kind}${n}${rep}` && lode) {
      const { rock: r } = lode;
      const d = (i: number) => Math.round(Math.hypot(r.grid.cellX(i) - ship.x, r.grid.cellY(i) - ship.y));
      console.log("lode aim", lode.aim, "dist", d(lode.aim), "goals", lode.goals.map((i) => `${i}@${d(i)} ore${r.ore[i]!.toFixed(0)} left${r.left[i]!.toFixed(0)} claim:${r.claims.get(i) ?? "-"}`).join(" "), "closed", lode.closed.map((i) => `${i}@${d(i)}`).join(" "));
      for (const m of miners) {
        if (m.docked) continue;
        const dig = w.ctx.digs.get(m.id);
        console.log(" ", m.id, "ret", m.returning, "hold", m.hold.toFixed(1), "idle", m.idleSeconds.toFixed(1), "target", m.targetId, "dig", dig ? `${dig.cell} ore${dig.rock.ore[dig.cell]!.toFixed(0)} fill${dig.rock.grid.fill[dig.cell]} left${dig.rock.left[dig.cell]!.toFixed(1)} d${Math.round(Math.hypot(dig.rock.grid.cellX(dig.cell) - m.x, dig.rock.grid.cellY(dig.cell) - m.y))}` : "-", "v", Math.round(Math.hypot(m.vx, m.vy)), "from ship", Math.round(Math.hypot(m.x - ship.x, m.y - ship.y)));
      }
    }
    rows.push(`d${d} out ${out.join("/")} room ${lode?.room ?? "-"} (open ${lode?.goals.length ?? 0}, shut ${lode?.closed.length ?? 0}) faces ${rock.faces().length} ore ${(w.ctx.fineAccrual.get("a") ?? []).reduce((x, y) => x + y, 0).toFixed(0)}+${(w.ctx.creditAccrual.get("a") ?? 0).toFixed(0)}`);
  }
  console.log(kind.padEnd(6), String(n).padStart(2), "miners |", rows.join(" | "));
}
