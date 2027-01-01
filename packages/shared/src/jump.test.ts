import { LIMP_WEIGHT } from "./constants.js";
import { describe, expect, it } from "vitest";
import {
  JUMP_COOLDOWN_BASE_S,
  JUMP_COOLDOWN_MAX_S,
  JUMP_EDGE_MARGIN,
  JUMP_FULL_CHARGE_TICKS,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MAX,
  JUMP_RANGE_MIN,
  TICK_RATE_HZ,
  WORLD_WIDTH,
} from "./constants.js";
import { ROCK_CELL, RockGrid, rockFitter } from "./rock.js";
import { hullRadius } from "./hull.js";
import { jumpCooldownTicks, jumpLanding, jumpRange, stepJump } from "./jump.js";
import type { PlayerInput } from "./types.js";

const HULL = [{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }, { gx: 2, gy: 1 }, { gx: 0, gy: -1 }];
const POSE = { x: 5000, y: 5000, rotation: 0.4 };

/** A round rock. */
function rocks({ x, y, radius }: { x: number; y: number; radius: number }) {
  const r = Math.ceil(radius / ROCK_CELL) + 3;
  const rock = new RockGrid("r", Math.round(x / ROCK_CELL) - r, Math.round(y / ROCK_CELL) - r, 2 * r + 1, 2 * r + 1);
  for (let i = 0; i < rock.fill.length; i++) rock.fill[i] = Math.hypot(rock.cellX(i) - x, rock.cellY(i) - y) < radius ? 15 : 0;
  return { rocks: [rock] };
}

describe("jump", () => {
  it("goes farther the longer the charge, up to full", () => {
    expect(jumpRange(JUMP_MIN_CHARGE_TICKS)).toBe(JUMP_RANGE_MIN);
    expect(jumpRange(15)).toBeGreaterThan(JUMP_RANGE_MIN);
    expect(jumpRange(JUMP_FULL_CHARGE_TICKS)).toBe(JUMP_RANGE_MAX);
    expect(jumpRange(500)).toBe(JUMP_RANGE_MAX);
  });

  it("cools down slower on a heavier ship, within limits", () => {
    expect(jumpCooldownTicks(0)).toBe(JUMP_COOLDOWN_BASE_S * TICK_RATE_HZ);
    expect(jumpCooldownTicks(30)).toBeGreaterThan(jumpCooldownTicks(10));
    expect(jumpCooldownTicks(500)).toBe(JUMP_COOLDOWN_MAX_S * TICK_RATE_HZ);
  });

  it("lands at full range in the open, and passes over what lies between", () => {
    const at = jumpLanding(POSE, 9000, 5000, 800, HULL, rocks({ x: 5350, y: 5000, radius: 120 }))!;
    expect(at.x).toBeCloseTo(5800);
    expect(at.y).toBeCloseTo(5000);
  });

  it.each([32, 252])("stops short of a rock of radius %i at the landing spot", (radius) => {
    const rock = { x: 5800, y: 5020, radius };
    const at = jumpLanding(POSE, 9000, 5000, 800, HULL, rocks(rock))!;
    const pose = { ...at, rotation: POSE.rotation };
    expect(rockFitter(HULL, pose.rotation, rocks(rock).rocks)(at.x, at.y)).toBe(true);
    expect(at.x).toBeLessThan(5800);
    // As near as it fits: no more than a couple of steps to spare.
    expect(5800 - at.x).toBeLessThan(radius + hullRadius(HULL) + 40);
  });

  it("stays off the edge of the world", () => {
    const pose = { ...POSE, x: WORLD_WIDTH - 500 };
    const at = jumpLanding(pose, WORLD_WIDTH + 5000, 5000, 800, HULL, { rocks: [] })!;
    expect(at.x).toBeCloseTo(WORLD_WIDTH - JUMP_EDGE_MARGIN - hullRadius(HULL));
  });

  it("goes nowhere with no room, or with the cursor on the ship", () => {
    expect(jumpLanding(POSE, 9000, 5000, 200, HULL, rocks({ x: 5360, y: 5000, radius: 252 }))).toBeNull();
    expect(jumpLanding(POSE, 5010, 5000, 800, HULL, { rocks: [] })).toBeNull();
  });

  it("charges, jumps, cools down, and can be canceled for free", () => {
    const state = { chargeSeq: 0, jumpReadySeq: 0 };
    const step = (seq: number, flags: Partial<PlayerInput>, targetX = 9000) =>
      stepJump(state, POSE, { seq, targetX, targetY: 5000, charge: false, jump: false, weight: 0, ...flags }, 0, [], () => ({ rocks: [] }));
    for (let seq = 1; seq <= 10; seq++) expect(step(seq, { charge: true })).toBeNull();
    expect(step(11, {})).toBeNull(); // let go without jumping
    expect(state).toEqual({ chargeSeq: 0, jumpReadySeq: 0 });
    expect(step(12, { jump: true })).toBeNull(); // nothing charged
    for (let seq = 20; seq < 50; seq++) step(seq, { charge: true });
    expect(step(50, { jump: true }, 5000)).toBeNull(); // cursor on the ship
    expect(state.jumpReadySeq).toBe(0);
    for (let seq = 60; seq < 90; seq++) step(seq, { charge: true });
    expect(step(90, { jump: true })!.x).toBeCloseTo(5000 + jumpRange(30));
    const ready = 90 + jumpCooldownTicks(0);
    expect(state).toEqual({ chargeSeq: 0, jumpReadySeq: ready });
    // Holding on through the cooldown starts the charge when it ends.
    for (let seq = 91; seq < ready; seq++) step(seq, { charge: true });
    expect(state.chargeSeq).toBe(0);
    step(ready, { charge: true });
    expect(state.chargeSeq).toBe(ready);
  });
});

it("a ship with no engine can't charge, and loses the charge it had", () => {
  const state = { chargeSeq: 0, jumpReadySeq: 0 };
  const input = (seq: number, flags: { charge: boolean; jump: boolean }) => ({ seq, targetX: 9000, targetY: 5000, weight: 0, ...flags });
  stepJump(state, POSE, input(1, { charge: true, jump: false }), LIMP_WEIGHT, [], () => ({ rocks: [] }));
  expect(state.chargeSeq).toBe(0);
  stepJump(state, POSE, input(2, { charge: true, jump: false }), 0, [], () => ({ rocks: [] }));
  expect(stepJump(state, POSE, input(60, { charge: false, jump: true }), LIMP_WEIGHT, [], () => ({ rocks: [] }))).toBeNull();
  expect(state).toEqual({ chargeSeq: 0, jumpReadySeq: 0 });
});
