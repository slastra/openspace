/**
 * Headless room scaffolding for simulation tests: a Rapier world, an
 * ArenaState, and a SimContext wired the way ArenaRoom wires them, without
 * Colyseus. Only imported by *.test.ts files.
 */
import {
  ArenaState,
  Asteroid,
  DERELICT_CORE_HP,
  DERELICT_HP_SHARE,
  DERELICT_PARTS,
  PLAYER_CONTACT_RADIUS,
  PLAYER_MAX_HP,
  Player,
  PlayerInput,
  MODULE_KIND_META,
  Module,
  TICK_MS,
  UNIT_KIND_META,
  hullWeight,
  Unit,
  fleetLevel,
} from "@openspace/shared";
import { fitDrone } from "./fleet.js";
import {
  PhysicsWorld,
  addAsteroidBody,
  addCombatantBody,
  BodyRef,
  addModuleCollider,
  addWorldWalls,
  createPhysicsWorld,
  initPhysics,
  makeWreck,
} from "./physics.js";
import { buildRock } from "./rock-field.js";
import type { Rock } from "./rocks.js";
import { positionModule } from "./building.js";
import { type SimContext, createSimContext } from "./context.js";
import { simulateTick } from "./simulation.js";

export interface TestWorld {
  state: ArenaState;
  phys: PhysicsWorld;
  bodyRefs: Map<string, BodyRef>;
  inputQueues: Map<string, PlayerInput[]>;
  ctx: SimContext;
  ownerBits: Map<string, number>;
  /** A ship with no modules: it limps (hullWeight) until it gets an engine. */
  addPlayer(id: string, x: number, y: number): Player;
  /** A ship as pilots start out: a core with one engine behind it. */
  addPilot(id: string, x: number, y: number): Player;
  /** The derelict, with all its parts. */
  addDerelict(id: string, x: number, y: number): Player;
  addUnit(ownerId: string, kind: string, x: number, y: number): Unit;
  /** A finished module on `ownerId`'s ship. */
  addModule(ownerId: string, kind: string, gx: number, gy: number): Module;
  /** Keep this player's escort drones out in formation with no enemy near. */
  holdEscorts(playerId: string): void;
  /** A round rock with `ore` minerals in every block, or none. */
  addRock(x: number, y: number, radius: number, ore?: number): Rock;
  /** A chunk of the derelict. */
  addSalvage(x: number, y: number, radius: number, hp?: number): Asteroid;
  /** Queue an input for `playerId` with the next sequence number. `weight`
   *  defaults to the ship's current hull weight, as an honest client
   *  with a fresh snapshot would send. */
  pushInput(
    playerId: string,
    targetX: number,
    targetY: number,
    opts?: { charge?: boolean; jump?: boolean; weight?: number },
  ): PlayerInput;
  tick(): void;
}

export async function createTestWorld(): Promise<TestWorld> {
  await initPhysics();
  const phys = createPhysicsWorld();
  addWorldWalls(phys);
  const state = new ArenaState();
  const bodyRefs = new Map<string, BodyRef>();
  const inputQueues = new Map<string, PlayerInput[]>();
  const ownerBits = new Map<string, number>();
  const seqs = new Map<string, number>();
  let counter = 0;
  let tickCount = 0;
  const ctx = createSimContext({
    allocProjectileId: () => `p${++counter}`,
    allocWreckageId: () => `w${++counter}`,
    ownerBitOf: (id) => ownerBits.get(id),
  });

  const world: TestWorld = {
    state,
    phys,
    bodyRefs,
    inputQueues,
    ctx,
    ownerBits,
    addPlayer(id, x, y) {
      const p = new Player();
      p.id = id;
      p.name = id;
      p.color = "#ffffff";
      p.x = x;
      p.y = y;
      p.hp = PLAYER_MAX_HP;
      p.maxHp = PLAYER_MAX_HP;
      p.supplyCap = 10_000;
      state.players.set(id, p);
      inputQueues.set(id, []);
      const bit = ownerBits.size;
      ownerBits.set(id, bit);
      bodyRefs.set(
        id,
        addCombatantBody(phys, {
          entityId: id,
          x,
          y,
          radius: PLAYER_CONTACT_RADIUS,
          isShip: true,
          ownerBit: bit,
        }),
      );
      return p;
    },
    addPilot(id, x, y) {
      const p = world.addPlayer(id, x, y);
      world.addModule(id, "engine", -1, 0);
      return p;
    },
    addDerelict(id, x, y) {
      const p = world.addPlayer(id, x, y);
      p.hp = p.maxHp = DERELICT_CORE_HP;
      for (const part of DERELICT_PARTS) {
        const m = world.addModule(id, part.kind, part.gx, part.gy);
        m.hp = m.maxHp = Math.round(m.maxHp * DERELICT_HP_SHARE);
      }
      makeWreck(bodyRefs.get(id)!.body);
      return p;
    },
    addUnit(ownerId, kind, x, y) {
      const meta = UNIT_KIND_META[kind]!;
      const owner = state.players.get(ownerId)!;
      const u = new Unit(); // starts deployed: tests that want it inside dock it
      u.id = `u${++counter}`;
      u.ownerId = ownerId;
      u.kind = kind;
      u.x = x;
      u.y = y;
      u.hp = meta.maxHp;
      u.maxHp = meta.maxHp;
      u.shield = u.maxShield = meta.maxShield;
      if (owner.fleet !== 0) {
        fitDrone(u, fleetLevel(owner.fleet, kind));
        u.hp = u.maxHp;
        u.shield = u.maxShield;
      }
      u.targetId = "";
      u.slotIndex = owner.ownedUnitCount;
      owner.ownedUnitCount++;
      state.units.set(u.id, u);
      bodyRefs.set(
        u.id,
        addCombatantBody(phys, {
          entityId: u.id,
          x,
          y,
          radius: meta.contactRadius,
          ownerBit: ownerBits.get(ownerId),
          passSameOwner: true,
        }),
      );
      return u;
    },
    addModule(ownerId, kind, gx, gy) {
      const meta = MODULE_KIND_META[kind]!;
      const m = new Module();
      m.id = `s${++counter}`;
      m.ownerId = ownerId;
      m.kind = kind;
      m.gx = gx;
      m.gy = gy;
      m.hp = meta.hp;
      m.maxHp = meta.hp;
      const ship = state.players.get(ownerId)!;
      positionModule(m, ship);
      state.modules.set(m.id, m);
      bodyRefs.set(
        m.id,
        addModuleCollider(phys, bodyRefs.get(ownerId)!, { entityId: m.id, gx, gy, ownerBit: ownerBits.get(ownerId) }),
      );
      return m;
    },
    addRock(x, y, radius, ore = 0) {
      const rock = buildRock(`k${++counter}`, "mid", [{ x, y, radius, veins: [] }], Math.random, 0);
      for (let i = 0; i < rock.left.length; i++) rock.ore[i] = rock.left[i]! > 0.4 ? ore : 0;
      rock.finish();
      ctx.grids.rocks.add(rock);
      return rock;
    },
    addSalvage(x, y, radius, hp = 10_000) {
      const a = new Asteroid();
      a.salvage = true;
      a.id = `a${++counter}`;
      a.x = x;
      a.y = y;
      a.radius = radius;
      a.hp = hp;
      a.maxHp = hp;
      state.asteroids.set(a.id, a);
      bodyRefs.set(a.id, addAsteroidBody(phys, { entityId: a.id, x, y, radius }));
      return a;
    },
    holdEscorts(playerId) {
      ctx.carriers.set(playerId, { readyAt: new Map(), escortUntil: Infinity });
    },
    pushInput(playerId, targetX, targetY, opts) {
      const seq = (seqs.get(playerId) ?? 0) + 1;
      seqs.set(playerId, seq);
      const input: PlayerInput = {
        seq,
        targetX,
        targetY,
        charge: opts?.charge ?? false,
        jump: opts?.jump ?? false,
        weight: opts?.weight ?? hullWeight([...state.modules.values()].filter((m) => m.ownerId === playerId)),
      };
      inputQueues.get(playerId)!.push(input);
      return input;
    },
    tick() {
      tickCount++;
      state.serverTime = tickCount * TICK_MS;
      simulateTick(state, inputQueues, bodyRefs, phys, ctx);
    },
  };
  return world;
}
