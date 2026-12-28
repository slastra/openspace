import { describe, expect, it } from "vitest";
import { type GameEvent, STARTING_CREDITS, type WantedEvent } from "@openspace/shared";
import { BOUNTY_MAX, BOUNTY_PER_MINUTE, BOUNTY_REPORT_TICKS, BOUNTY_START, Bounty } from "./bounty.js";
import { setModuleLevel } from "./building.js";
import { pay } from "./deaths.js";
import { createTestWorld } from "./testWorld.js";

/** Pilots with ships of about these sizes, in level 3 cannons (worth over 100 each). */
async function arena(ships: Record<string, number>) {
  const w = await createTestWorld();
  const said: WantedEvent[] = [];
  const bounty = new Bounty({
    state: w.state,
    announce: (e) => void (e.kind === "wanted" && said.push(e)),
    pay: (pilot, minerals) => pay(w.ctx, pilot, minerals),
  });
  Object.entries(ships).forEach(([id, guns], n) => {
    w.addPlayer(id, 2000 + n * 3000, 3000);
    for (let i = 0; i < guns; i++) setModuleLevel(w.addModule(id, "cannon", 1 + (i % 4), Math.floor(i / 4)), 3);
  });
  /** Look once, `minutes` later. */
  const look = (minutes = 0) => {
    w.state.serverTime += minutes * 60_000;
    for (let i = 0; i < BOUNTY_REPORT_TICKS; i++) bounty.update([]);
  };
  const kill = (victimId: string, killerId: string) => {
    w.state.players.get(victimId)!.hp = 0;
    const event: GameEvent = { kind: "kill", killerId, killerName: "", killerColor: "", victimId, victimName: "", victimColor: "" };
    bounty.update([event]);
  };
  const phases = () => said.map((e) => e.phase);
  return { w, bounty, said, look, kill, phases };
}

describe("the bounty", () => {
  it("goes on a pilot far ahead of the rest, and says where they are", async () => {
    const { w, bounty, said, look, phases } = await arena({ a: 8, b: 2 });
    look();
    expect(bounty.wanted?.id).toBe("a");
    w.state.players.get("a")!.x = 2500;
    look();
    expect(phases()).toEqual(["on", "here"]);
    expect(said[1]).toMatchObject({ id: "a", x: 2500 });
  });

  it("needs a big ship, a clear lead, and somebody to lead", async () => {
    for (const ships of [{ a: 2, b: 0 }, { a: 8, b: 7 }, { a: 8 }, { a: 8, "pirate:1": 0 }] as Record<string, number>[]) {
      const { bounty, look } = await arena(ships);
      look();
      expect(bounty.wanted).toBeNull();
    }
  });

  it("leaves an alliance alone while there is nobody else", async () => {
    const { w, bounty, look } = await arena({ a: 8, b: 1 });
    for (const id of ["a", "b"]) w.state.players.get(id)!.alliance = "t1";
    look();
    expect(bounty.wanted).toBeNull();
    w.addPlayer("c", 9000, 3000);
    look();
    expect(bounty.wanted?.id).toBe("a");
  });

  it("grows, up to a point, and pays whoever destroys them", async () => {
    const { w, said, look, kill, phases } = await arena({ a: 8, b: 2 });
    look();
    expect(said.at(-1)!.reward).toBe(BOUNTY_START);
    look(2);
    expect(said.at(-1)!.reward).toBe(BOUNTY_START + 2 * BOUNTY_PER_MINUTE);
    look(60);
    const before = w.state.players.get("b")!.credits;
    kill("a", "b");
    expect(w.state.players.get("b")!.credits).toBe(before + BOUNTY_MAX);
    expect(phases().at(-1)).toBe("claimed");
    expect(said.at(-1)!.by?.id).toBe("b");
  });

  it("keeps the reward for a pilot who collects it dead, until their next ship", async () => {
    const { w, look, kill, phases } = await arena({ a: 8, b: 2 });
    look();
    const b = w.state.players.get("b")!;
    // b is destroyed first, and its core's blast then takes a with it.
    b.hp = 0;
    w.tick();
    expect(w.ctx.deathsHandled.has("b")).toBe(true);
    kill("a", "b");
    expect(phases().at(-1)).toBe("claimed");
    expect(w.ctx.owed.get("b")).toBe(BOUNTY_START);
    w.ctx.pendingRespawnSet.add("b");
    w.tick();
    expect(b.hp).toBeGreaterThan(0);
    expect(b.credits).toBe(STARTING_CREDITS + BOUNTY_START);
    expect(w.ctx.owed.has("b")).toBe(false);
  });

  it("pays nothing to an ally who turns on them, to a rock or to a pirate", async () => {
    for (const killer of ["b", "", "pirate:1"]) {
      const { w, look, kill, phases } = await arena({ a: 8, b: 1, c: 1, "pirate:1": 0 });
      for (const id of ["a", "b"]) w.state.players.get(id)!.alliance = "t1";
      look();
      for (const id of ["a", "b"]) w.state.players.get(id)!.alliance = "";
      const before = w.state.players.get("b")!.credits;
      kill("a", killer);
      expect(phases()).toEqual(["on", "over"]);
      expect(w.state.players.get("b")!.credits).toBe(before);
    }
  });

  it("ends when they leave, or somebody catches up", async () => {
    const gone = await arena({ a: 8, b: 2 });
    gone.look();
    gone.w.state.players.delete("a");
    gone.bounty.update([]);
    expect(gone.phases()).toEqual(["on", "over"]);
    const caught = await arena({ a: 8, b: 2 });
    caught.look();
    for (let i = 0; i < 6; i++) setModuleLevel(caught.w.addModule("b", "cannon", -1 - (i % 3), Math.floor(i / 3)), 3);
    caught.look();
    expect(caught.phases()).toEqual(["on", "over"]);
  });
});
