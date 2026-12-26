import { describe, expect, it } from "vitest";
import { LODE_POOL, LODE_RADIUS, LODE_RATE, LODE_RING, type LodeEvent, PIRATE_ID_PREFIX } from "@openspace/shared";
import { Lode } from "./lode.js";
import { createTestWorld } from "./testWorld.js";

async function setUp() {
  const w = await createTestWorld();
  const heard: LodeEvent[] = [];
  const paid = new Map<string, number>();
  const lode = new Lode({
    state: w.state,
    isClear: () => true,
    addRock: (x, y) => Object.assign(w.addAsteroid(x, y, LODE_RADIUS, 1000), { rich: true }),
    removeRock: (id) => void w.state.asteroids.delete(id),
    pay: (id, n) => {
      paid.set(id, (paid.get(id) ?? 0) + n);
      return n;
    },
    announce: (e) => void heard.push(e),
  });
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 30; i++) {
      lode.update();
      w.tick();
    }
  };
  const put = (id: string, x: number, y: number) => {
    const p = w.state.players.get(id) ?? w.addPlayer(id, x, y);
    p.x = x;
    p.y = y;
    w.bodyRefs.get(id)?.body.setTranslation({ x, y }, true);
    return p;
  };
  return { w, lode, heard, paid, run, put };
}

describe("the mother lode", () => {
  it("turns up away from everyone, once there are pilots", async () => {
    const { w, lode, heard, run, put } = await setUp();
    run(80);
    expect(lode.place).toBeNull();
    const a = put("a", 6000, 6000);
    const b = put("b", 9000, 6000);
    run(77);
    const at = lode.place!;
    for (const p of [a, b]) expect(Math.hypot(p.x - at.x, p.y - at.y)).toBeGreaterThan(1400);
    expect(heard[0]).toMatchObject({ phase: "coming", fresh: true });
    expect(w.state.asteroids.size).toBe(1);
  });

  it("pays whoever is alone in the ring, and nobody while it is contested", async () => {
    const { w, lode, heard, paid, run, put } = await setUp();
    put("a", 6000 + LODE_RING - 60, 6000);
    lode.appear({ x: 6000, y: 6000 });
    run(24);
    expect(paid.size).toBe(0); // not open yet
    run(6);
    const early = paid.get("a")!;
    expect(early).toBeGreaterThan(LODE_RATE * 4);
    expect(heard.at(-1)).toMatchObject({ phase: "open", holderId: "a", contested: false });

    put("b", 6000, 6000 + LODE_RING - 60);
    run(5);
    expect(paid.get("a")! - early).toBeLessThan(1);
    expect(paid.has("b")).toBe(false);
    expect(heard.at(-1)).toMatchObject({ contested: true, holderId: "" });

    w.state.players.get("a")!.hp = 0;
    run(2);
    expect(paid.get("b")!).toBeGreaterThan(LODE_RATE);
  });

  it("gives no seat to a ship under spawn protection", async () => {
    const { lode, paid, run, put } = await setUp();
    put("a", 6300, 6000).invulnerableUntil = Infinity;
    lode.appear({ x: 6000, y: 6000 });
    run(30);
    expect(paid.size).toBe(0);
  });

  it("counts pirates as one side, who have to be driven off", async () => {
    const { lode, paid, run, put } = await setUp();
    const [p1, p2] = [`${PIRATE_ID_PREFIX}1`, `${PIRATE_ID_PREFIX}2`];
    put(p1, 6300, 6000);
    put(p2, 5700, 6000);
    lode.appear({ x: 6000, y: 6000 });
    run(27);
    expect([...paid.keys()]).toHaveLength(1);
    put("a", 6000, 6300);
    const before = [...paid.values()][0]!;
    run(3);
    expect(paid.has("a")).toBe(false);
    expect([...paid.values()][0]! - before).toBeLessThan(1);
  });

  it("pays out exactly what it holds, then goes, and comes again", async () => {
    const { w, lode, heard, paid, run, put } = await setUp();
    put("a", 6300, 6000);
    lode.appear({ x: 6000, y: 6000 });
    run(25 + LODE_POOL / LODE_RATE + 1);
    expect(paid.get("a")).toBeCloseTo(LODE_POOL, 3);
    expect(lode.place).toBeNull();
    expect(w.state.asteroids.size).toBe(0);
    expect(heard.at(-1)).toMatchObject({ phase: "over", topName: "a", topAmount: LODE_POOL });
    run(102);
    expect(lode.place).not.toBeNull();
  });
});
