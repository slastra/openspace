import { describe, expect, it } from "vitest";
import { addAsteroidBody, addCombatantBody, addModuleCollider, createPhysicsWorld, initPhysics, removeBody, stepWorld } from "./physics.js";
import { SpatialGrid } from "./spatial.js";

describe("the spatial grid", () => {
  it("finds exactly what is within the radius", () => {
    const grid = new SpatialGrid<{ x: number; y: number }>();
    const all = Array.from({ length: 2000 }, (_, i) => ({ x: 3000 + ((i * 7919) % 4000), y: 3000 + ((i * 104729) % 4000) }));
    for (const item of all) grid.insert(item, "a");
    for (const radius of [40, 300, 900]) {
      const found = new Set<object>();
      grid.forEachInRadius(5000, 5000, radius, (item, d2) => {
        expect(d2).toBeCloseTo((item.x - 5000) ** 2 + (item.y - 5000) ** 2, 6);
        found.add(item);
      });
      const expected = all.filter((p) => Math.hypot(p.x - 5000, p.y - 5000) <= radius);
      expect(expected.length).toBeGreaterThan(0);
      expect(found).toEqual(new Set(expected));
    }
  });
});

describe("the physics world", () => {
  it("keeps track of what is removed without Rapier's own sweep", async () => {
    await initPhysics();
    const phys = createPhysicsWorld();
    const rock = addAsteroidBody(phys, { entityId: "rock", x: 500, y: 0, radius: 20 });
    const ship = addCombatantBody(phys, { entityId: "ship", x: 0, y: 0, radius: 16, isShip: true, ownerBit: 0 });
    const parts = [1, 2].map((gx) => addModuleCollider(phys, ship, { entityId: `part${gx}`, gx, gy: 0, ownerBit: 0 }));
    stepWorld(phys);
    expect([phys.world.bodies.len(), phys.world.colliders.len()]).toEqual([2, 4]);
    removeBody(phys, parts[0]!);
    expect(phys.world.colliders.len()).toBe(3);
    // The part still on it goes with it, and removing that afterwards does no harm.
    removeBody(phys, ship);
    removeBody(phys, parts[1]!);
    stepWorld(phys);
    expect([phys.world.bodies.len(), phys.world.colliders.len()]).toEqual([1, 1]);
    expect(phys.world.getCollider(rock.colliderHandle)?.radius()).toBe(20);
  });
});
