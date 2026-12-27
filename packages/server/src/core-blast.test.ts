import { CORE_BLAST_FUSE_MS, CORE_BLAST_MOST, TICK_RATE_HZ, UNIT_KIND_META } from "@openspace/shared";
import { describe, expect, it } from "vitest";
import { type TestWorld, createTestWorld } from "./testWorld.js";

const FUSE_TICKS = Math.ceil((CORE_BLAST_FUSE_MS / 1000) * TICK_RATE_HZ) + 2;
const run = (w: TestWorld, ticks: number) => {
  for (let i = 0; i < ticks; i++) w.tick();
};
/** Armor around the core: 6 minerals a piece. */
function armored(w: TestWorld, id: string, x: number, pieces: number) {
  const p = w.addPilot(id, x, 5000);
  const cells = [[1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [0, 2], [0, -2], [2, 1], [2, -1], [-2, 0], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]] as const;
  return { p, parts: cells.slice(0, pieces).map(([gx, gy]) => w.addModule(id, "armor", gx, gy)) };
}
const lost = (parts: { hp: number; maxHp: number }[]) => parts.reduce((sum, m) => sum + (m.maxHp - m.hp), 0) / parts.reduce((sum, m) => sum + m.maxHp, 0);

/** What a ship of `near` pieces loses to one of `dead`: of its armor, and of its core. */
async function toll(dead: number, near: number, away = 180) {
  const w = await createTestWorld();
  const a = armored(w, "a", 5000, dead);
  const b = armored(w, "b", 5000 + away, near);
  w.tick();
  a.p.hp = 0;
  run(w, FUSE_TICKS);
  return { armor: lost(b.parts), core: lost([b.p]) };
}

describe("a dead ship's core", () => {
  it("goes up after its fuse, not before", async () => {
    const w = await createTestWorld();
    const a = armored(w, "a", 5000, 12);
    const b = armored(w, "b", 5180, 12);
    w.tick();
    a.p.hp = 0;
    w.tick();
    const warning = w.ctx.pendingEvents.find((e) => e.event.kind === "core-blast");
    expect(warning?.event).toMatchObject({ x: 5000, y: 5000, ownerId: "a", fuseMs: CORE_BLAST_FUSE_MS });
    expect(warning?.targetSessionId).toBeUndefined();
    run(w, FUSE_TICKS - 6);
    expect(lost(b.parts)).toBe(0);
    run(w, 6);
    expect(lost(b.parts)).toBeGreaterThan(0.05);
    // Once.
    const after = lost(b.parts);
    run(w, FUSE_TICKS);
    expect(lost(b.parts)).toBeCloseTo(after);
  });

  it("hurts a bigger ship more and a smaller one less", async () => {
    const [even, giant, small] = [(await toll(8, 8)).core, (await toll(8, 19)).core, (await toll(8, 3)).core];
    expect(giant).toBeGreaterThan(even);
    expect(small).toBeLessThan(even);
  });

  it("never takes more than its most from anything healthy", async () => {
    const { armor } = await toll(10, 19, 160);
    expect(armor).toBeGreaterThan(0.4);
    expect(armor).toBeLessThan(CORE_BLAST_MOST);
  });

  it("hardly pops when there was no ship around it", async () => {
    expect((await toll(0, 19, 120)).armor).toBeLessThan(0.12);
  });

  it("spares those who got away", async () => {
    expect(await toll(12, 12, 700)).toEqual({ armor: 0, core: 0 });
  });

  it("hurts drones and throws them out, but spares allies, its own and the derelict", async () => {
    const w = await createTestWorld();
    const a = armored(w, "a", 5000, 12);
    w.addPilot("b", 5900, 5000);
    const friend = armored(w, "c", 4820, 4);
    a.p.alliance = friend.p.alliance = "t1";
    const enemy = w.addUnit("b", "miner", 5080, 5000);
    const own = w.addUnit("a", "miner", 5000, 5090);
    const hulk = w.addDerelict("derelict:1", 5000, 5600);
    w.tick();
    a.p.hp = 0;
    run(w, 3);
    enemy.hp = enemy.maxHp = 10_000;
    const hulkHp = hulk.hp;
    const ref = w.bodyRefs.get(enemy.id)!;
    for (let i = 0; i < FUSE_TICKS && enemy.knockedUntil === 0; i++) {
      ref.body.setTranslation({ x: 5080, y: 5000 }, true);
      w.tick();
    }
    expect(enemy.hp).toBeLessThan(10_000);
    expect(enemy.knockedUntil).toBeGreaterThan(w.state.serverTime);
    expect(own.hp).toBe(UNIT_KIND_META.miner!.maxHp);
    expect(lost(friend.parts)).toBe(0);
    expect(friend.p.hp).toBe(friend.p.maxHp);
    expect(hulk.hp).toBe(hulkHp);
  });

  it("can take its killer along, who then goes up too", async () => {
    const w = await createTestWorld();
    const a = armored(w, "a", 5000, 10);
    const b = armored(w, "b", 5170, 10);
    w.tick();
    a.p.hp = 0;
    w.tick();
    b.p.hp = 3;
    const blasts: string[] = [];
    const kills: string[] = [];
    for (let i = 0; i < FUSE_TICKS * 2; i++) {
      w.tick();
      for (const { event } of w.ctx.pendingEvents) {
        if (event.kind === "core-blast") blasts.push(event.ownerId);
        if (event.kind === "kill") kills.push(`${event.killerId}>${event.victimId}`);
      }
    }
    expect(kills).toEqual(["a>b"]);
    expect(blasts).toEqual(["b"]);
  });

  it("starts no grudge", async () => {
    const w = await createTestWorld();
    const a = armored(w, "a", 5000, 10);
    const foe = armored(w, "pirate:1", 5180, 10);
    w.tick();
    a.p.hp = 0;
    run(w, FUSE_TICKS);
    expect(lost(foe.parts)).toBeGreaterThan(0);
    expect(foe.p.foes).toBe("");
  });
});

it("a placed core bursts at once, on enemies as well", async () => {
  const w = await createTestWorld();
  const a = armored(w, "a", 5000, 3);
  const core = w.addModule("a", "subcore", 2, 0);
  const b = armored(w, "b", 5190, 4);
  w.tick();
  core.hp = 0;
  run(w, 2);
  expect(a.p.hp).toBeGreaterThan(0);
  expect(lost(b.parts)).toBeGreaterThan(0.02);
});
