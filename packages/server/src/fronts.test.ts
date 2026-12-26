import { describe, expect, it } from "vitest";
import { UNIT_KIND_META, WORLD_WIDTH, type Unit } from "@openspace/shared";
import { arcPlaces } from "./fronts.js";
import { createTestWorld, type TestWorld } from "./testWorld.js";

/** A ship at 6000,6000 with drones already out, that nothing can hurt. */
async function scene(kinds: Record<string, number>, foeAt?: number) {
  const w = await createTestWorld();
  const ship = w.addPilot("a", 6000, 6000);
  ship.credits = 1e6;
  for (const [kind, gx, gy] of [["hull", 1, 0], ["armor", 2, 0], ["bay", 0, 1], ["hull", 0, -1]] as const) w.addModule("a", kind, gx, gy);
  w.holdEscorts("a");
  const foe = foeAt === undefined ? null : w.addPilot("b", 6000 + foeAt, 6000);
  if (foe) w.addModule("b", "armor", 0, 1);
  const drones: Unit[] = [];
  for (const [kind, n] of Object.entries(kinds)) for (let i = 0; i < n; i++) drones.push(w.addUnit("a", kind, 5960 + i * 15, 6110));
  return { w, ship, foe, drones };
}

/** Run it, keeping everything whole but the module at 1,0 when `hurt`. */
function run(w: TestWorld, ticks: number, opts: { steer?: () => void; hurt?: boolean; each?: () => void } = {}) {
  for (let i = 0; i < ticks; i++) {
    opts.steer?.();
    for (const c of [...w.state.players.values(), ...w.state.modules.values(), ...w.state.units.values()]) c.hp = c.maxHp;
    if (opts.hurt) for (const m of w.state.modules.values()) if (m.gx === 1 && m.gy === 0) m.hp = m.maxHp / 2;
    w.tick();
    opts.each?.();
  }
}

/** How often a drone's push turns around, per second: what looks like shaking. */
function shaking(w: TestWorld, drones: Unit[], ticks: number, opts: Parameters<typeof run>[2]) {
  const paths = drones.map((): { x: number; y: number }[] => []);
  run(w, ticks, { ...opts, each: () => drones.forEach((u, i) => paths[i]!.push({ x: u.x, y: u.y })) });
  let turns = 0;
  for (const p of paths) {
    let last = { x: 0, y: 0 };
    for (let i = 2; i < p.length; i++) {
      const push = { x: p[i]!.x - 2 * p[i - 1]!.x + p[i - 2]!.x, y: p[i]!.y - 2 * p[i - 1]!.y + p[i - 2]!.y };
      if (Math.hypot(push.x, push.y) < 0.3) continue;
      if (push.x * last.x + push.y * last.y < 0) turns++;
      last = push;
    }
  }
  return turns / drones.length / (ticks / 30);
}

const closest = (drones: Unit[]) =>
  Math.min(...drones.flatMap((a, i) => drones.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))));

describe("fronts", () => {
  it.each([60, 120, 400])("repair drones don't shake while the ship moves (cursor %i away)", async (ahead) => {
    const { w, ship, drones } = await scene({ repair: 3 });
    const opts = { hurt: true, steer: () => void w.pushInput("a", ship.x + ahead, ship.y) };
    run(w, 120, opts);
    expect(drones.every((u) => u.targetId !== "")).toBe(true);
    expect(shaking(w, drones, 150, opts)).toBeLessThan(0.5);
    const patient = w.state.modules.get(drones[0]!.targetId)!;
    for (const u of drones) expect(Math.hypot(u.x - patient.x, u.y - patient.y)).toBeLessThan(UNIT_KIND_META.repair!.repairRange!);
  });

  it("gunners keep up a smooth line, in range, while both ships fly", async () => {
    const { w, ship, foe, drones } = await scene({ gunner: 6 }, 560);
    const opts = {
      steer: () => {
        w.pushInput("a", ship.x + 400, ship.y);
        w.pushInput("b", foe!.x + 400, foe!.y);
      },
    };
    run(w, 150, opts);
    const before = drones.map((u) => u.fireCount);
    expect(shaking(w, drones, 150, opts)).toBeLessThan(0.5);
    drones.forEach((u, i) => expect(u.fireCount).toBeGreaterThan(before[i]! + 5));
    expect(closest(drones)).toBeGreaterThan(30);
  });

  it("a line parts around its own ship instead of firing through it", async () => {
    const { w, drones } = await scene({ gunner: 6 }, 300);
    run(w, 150);
    const before = drones.map((u) => u.fireCount);
    run(w, 90);
    drones.forEach((u, i) => expect(u.fireCount).toBeGreaterThan(before[i]!));
  });

  it("lasers stand on the enemy's side, shielders on the other", async () => {
    const { w, drones } = await scene({ laser: 5, shielder: 2 }, 450);
    run(w, 150);
    for (const u of drones) {
      if (u.kind === "laser") expect(u.x).toBeGreaterThan(6000);
      else expect(u.x).toBeLessThan(6000);
    }
    expect(closest(drones)).toBeGreaterThan(30);
  });

  it("miners share out the face of a rock", async () => {
    const { w, drones } = await scene({ miner: 5 });
    const rock = w.addAsteroid(6000, 6350, 50, 1e7);
    run(w, 120, { each: () => drones.forEach((u) => (u.hold = 0)) });
    for (const u of drones) {
      expect(Math.hypot(u.x - rock.x, u.y - rock.y)).toBeLessThan(50 + UNIT_KIND_META.miner!.contactRadius + UNIT_KIND_META.miner!.miningReach!);
    }
    expect(closest(drones)).toBeGreaterThan(20);
  });

  it("rammers hit what they go for, even when it flies off", async () => {
    const { w, ship, foe } = await scene({ rammer: 6 }, 400);
    ship.focusTargetId = "b";
    for (let i = 0; i < 240; i++) {
      w.pushInput("b", foe!.x + 60, foe!.y + 60);
      w.tick();
    }
    const left = [...w.state.modules.values(), foe!].filter((c) => ("ownerId" in c ? c.ownerId === "b" : true));
    expect(left.length < 3 || left.some((c) => c.hp < c.maxHp)).toBe(true);
  });

  it("no drone is led over the edge of the world", async () => {
    const { w, ship, foe, drones } = await scene({ gunner: 4, laser: 4, shielder: 2 }, 400);
    const put = (id: string, x: number) => {
      const p = w.state.players.get(id)!;
      p.x = x;
      w.bodyRefs.get(id)!.body.setTranslation({ x, y: p.y }, true);
    };
    put("a", WORLD_WIDTH - 160);
    put("b", WORLD_WIDTH - 560);
    drones.forEach((u) => w.bodyRefs.get(u.id)!.body.setTranslation({ x: WORLD_WIDTH - 200, y: 6150 }, true));
    run(w, 200);
    expect(ship.hp).toBeGreaterThan(0);
    expect(foe!.hp).toBeGreaterThan(0);
    for (const u of drones) {
      expect(w.state.units.has(u.id)).toBe(true);
      expect(u.x).toBeLessThan(WORLD_WIDTH - 20);
    }
  });

  it("fits any number of drones on an arc without stacking them", () => {
    for (const n of [1, 2, 7, 20, 60, 110]) {
      const at = arcPlaces(n, 300).map((p) => ({ x: Math.cos(p.bearing) * p.radius, y: Math.sin(p.bearing) * p.radius }));
      expect(at).toHaveLength(n);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(at[i]!.x - at[j]!.x, at[i]!.y - at[j]!.y)).toBeGreaterThan(20);
    }
  });
});
