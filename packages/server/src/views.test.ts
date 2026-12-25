import { describe, expect, it } from "vitest";
import { StateView } from "@colyseus/schema";
import { AOI_RADIUS_U, JUMP_RANGE_MAX } from "@openspace/shared";
import { createTestWorld } from "./testWorld.js";
import { recomputeViews } from "./views.js";

/** Ann watching Bob's ship, 300u away and carrying one module. */
async function watching() {
  const w = await createTestWorld();
  w.addPlayer("ann", 12000, 12000);
  const bob = w.addPlayer("bob", 12300, 12000);
  const module = w.addModule("bob", "armor", 1, 0);
  const seen = new Map([["ann", new Set<string>()]]);
  const clients = [{ sessionId: "ann", view: new StateView() }];
  const tick = () => {
    w.tick();
    recomputeViews(w.state, w.ctx.grids, clients, seen);
    return seen.get("ann")!;
  };
  return { w, bob, module, tick };
}

describe("recomputeViews", () => {
  it("shows a module exactly when its ship is in view", async () => {
    const { w, bob, module, tick } = await watching();
    expect(tick().has(module.id)).toBe(true);
    w.bodyRefs.get("bob")!.body.setTranslation({ x: 12000 + AOI_RADIUS_U * 2, y: 12000 }, true);
    bob.x = 12000 + AOI_RADIUS_U * 2;
    const now = tick();
    expect(now.has("bob")).toBe(false);
    expect(now.has(module.id)).toBe(false);
  });

  it("sends the rocks where a charging jump would land, and only then", async () => {
    const { w } = await watching();
    const ann = w.state.players.get("ann")!;
    const rock = w.addAsteroid(12_000, 12_000 + JUMP_RANGE_MAX, 50);
    const elsewhere = w.addAsteroid(12_000, 12_000 - JUMP_RANGE_MAX, 50);
    const seen = new Map([["ann", new Set<string>()]]);
    const clients = [{ sessionId: "ann", view: new StateView() }];
    const see = () => {
      w.tick();
      recomputeViews(w.state, w.ctx.grids, clients, seen, () => ({ x: ann.x, y: ann.y + 500 }));
      return seen.get("ann")!;
    };
    expect(see().has(rock.id)).toBe(false);
    for (let i = 0; i < 70; i++) {
      w.pushInput("ann", ann.x, ann.y + 500, { charge: true });
      see();
    }
    expect(see().has(rock.id)).toBe(true);
    expect(see().has(elsewhere.id)).toBe(false);
    w.pushInput("ann", ann.x, ann.y + 500);
    expect(see().has(rock.id)).toBe(false); // canceled
  });

  it("keeps a ship that dies in view, so clients can show it come apart", async () => {
    const { bob, module, tick } = await watching();
    tick();
    bob.hp = 0;
    for (let i = 0; i < 5; i++) expect(tick().has("bob")).toBe(true);
    expect(tick().has(module.id)).toBe(false);
  });

  it("never drops a ship that respawns in view", async () => {
    const { w, bob, tick } = await watching();
    // Bob comes back near the center of the arena; watch from there.
    const ann = w.state.players.get("ann")!;
    tick();
    bob.hp = 0;
    tick();
    w.ctx.pendingRespawnSet.add("bob");
    w.tick();
    expect(bob.hp).toBeGreaterThan(0);
    ann.x = bob.x + 300;
    ann.y = bob.y;
    const seen = new Map([["ann", new Set(["ann", "bob"])]]);
    recomputeViews(w.state, w.ctx.grids, [{ sessionId: "ann", view: new StateView() }], seen);
    expect(seen.get("ann")!.has("bob")).toBe(true);
  });
});
