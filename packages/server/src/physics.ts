import RAPIER from "@dimforge/rapier2d-compat";
import { MAX_PLAYERS_PER_ROOM, MODULE_CELL, MODULE_RADIUS, TICK_DT, WORLD_HEIGHT, WORLD_WIDTH } from "@openspace/shared";

// Rapier's InteractionGroups packs memberships+filter into a u32 (16 bits
// each). Each player slot has its own bit so a ship and its drones can pass
// through each other, so MAX_PLAYERS_PER_ROOM must stay ≤ 16. Throwing at
// module load makes a future bump fail loudly instead of silently
// corrupting filters (1 << ≥32 wraps to 1 in JS bitwise ops).
if (MAX_PLAYERS_PER_ROOM > 16) {
  throw new Error(
    `MAX_PLAYERS_PER_ROOM=${MAX_PLAYERS_PER_ROOM} exceeds Rapier's 16-bit ` +
      `InteractionGroups membership space — owner-passthrough collision ` +
      `groups would silently overflow.`,
  );
}
/** Mask covering every legal owner-bit (bits 0..MAX_PLAYERS_PER_ROOM-1).
 *  Used everywhere we'd otherwise hardcode 0xFFFF, so the bit math stays
 *  honest if the player cap ever changes. */
const PLAYER_BITS_MASK = (1 << MAX_PLAYERS_PER_ROOM) - 1;

/** World units per Rapier "meter". See `createPhysicsWorld`. */
const PHYSICS_LENGTH_UNIT = 10;

let initPromise: Promise<void> | null = null;

/**
 * Idempotent. Awaits the WASM/JS interop wiring exactly once per process; all
 * subsequent calls share the same promise. Must complete before any World/
 * RigidBody operations.
 */
export function initPhysics(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

/**
 * Maps Rapier collider handles back to schema entity ids. Owned per-world
 * (per-room). Used by collision-event drainage to convert {handle1, handle2}
 * into {entityId1, entityId2} for damage application. Perimeter walls share
 * a single sentinel id (`WALL_ENTITY_ID`) so wall hits are recognizable.
 */
export type EntityHandleMap = Map<number, string>;

/** Sentinel handleMap id for the static perimeter walls. */
export const WALL_ENTITY_ID = "__wall__";

export interface PhysicsWorld {
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  readonly handleMap: EntityHandleMap;
}

/** Build a fresh physics world with zero gravity (top-down) and our tick dt. */
export function createPhysicsWorld(): PhysicsWorld {
  const world = new RAPIER.World({ x: 0, y: 0 });
  world.timestep = TICK_DT;
  // Rapier scales its tolerances, and since 0.20 a hard linear speed cap of
  // 400 × lengthUnit u/s, by this "units per meter" value. Our bodies are
  // ~10u across, so 10 puts the tolerances at our scale and lifts the cap
  // to 4000 u/s (at 1, rammers clamp at 400).
  world.lengthUnit = PHYSICS_LENGTH_UNIT;
  skipSoftBodyUpkeep(world);
  // event queue with auto-update of contact pairs
  const eventQueue = new RAPIER.EventQueue(true);
  return { world, eventQueue, handleMap: new Map() };
}

/**
 * Since 0.21 Rapier's JS side checks every body and collider there is against
 * the WASM side after each step, and every collider again for each body
 * removed, in case a soft body has added or torn some. There are no soft bodies
 * here, but thousands of rocks: that was a quarter of a step, and a whole
 * swarm shot down at once stopped the game. What `createRigidBody`,
 * `removeRigidBody` and their like add and remove is kept track of without it.
 */
function skipSoftBodyUpkeep(world: RAPIER.World) {
  world.mapNewSoftBodies = () => {};
  world.colliders.unmapRemovedColliders = () => {};
}

const WALL_THICKNESS = 40;

/** Fence the world with 4 fixed walls just outside its edges. */
export function addWorldWalls(phys: PhysicsWorld) {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;
  const t = WALL_THICKNESS;
  for (const [x, y, hw, hh] of [
    [w / 2, -t / 2, w / 2 + t, t / 2],
    [w / 2, h + t / 2, w / 2 + t, t / 2],
    [-t / 2, h / 2, t / 2, h / 2 + t],
    [w + t / 2, h / 2, t / 2, h / 2 + t],
  ] as const) {
    const body = phys.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y));
    const collider = phys.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hw, hh).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    );
    phys.handleMap.set(collider.handle, WALL_ENTITY_ID);
  }
}

/** Free the WASM-allocated world. Call from `Room.onDispose`. */
export function disposePhysicsWorld(phys: PhysicsWorld) {
  phys.world.free();
  phys.handleMap.clear();
}

/** Collider density of a ship's parts. Heavy, so contacts with light units
 *  mostly shove the unit aside instead of stalling the ship. */
const SHIP_DENSITY = 12;

export interface BodyOptions {
  entityId: string;
  x: number;
  y: number;
  radius: number;
  /** Restitution (bounciness). Default 0 — no bounce. */
  restitution?: number;
  /** A ship's core rather than a drone: SHIP_DENSITY and SHIP_SOLVER_GROUPS. */
  isShip?: boolean;
  /** Owner slot bit (0..14) for Rapier's collision groups; lets drones pass
   *  through their own ship and each other. Omit for owner-less bodies,
   *  which collide with everything. */
  ownerBit?: number;
  /** When set with `ownerBit`, also exclude same-owner pairs from
   *  collision. Used for AI units so a dense swarm doesn't thrash the
   *  solver. The body still collides with other teams and asteroids. */
  passSameOwner?: boolean;
}

/**
 * Build a Rapier `InteractionGroups` u32 (`(memberships << 16) | filter`).
 * Two colliders A and B collide iff
 *   `(A.memberships & B.filter) != 0 && (B.memberships & A.filter) != 0`.
 *
 * Every player gets one of bits 0..14 as their "owner bit". A ship (core and
 * modules) is a member of its owner's bit; that owner's units filter the bit
 * out, so they fly through their own ship while enemies are blocked by it.
 */
function makeGroups(memberships: number, filter: number): number {
  return ((memberships & 0xffff) << 16) | (filter & 0xffff);
}

/** Default — collide with everything (and be collided by everything). */
const GROUPS_DEFAULT = makeGroups(PLAYER_BITS_MASK, PLAYER_BITS_MASK);

/** Solver-only bit for asteroids (free: player bits stop at 14). */
const ASTEROID_BIT = 1 << 15;
/** Asteroids push on everything except ships (see SHIP_SOLVER_GROUPS). */
const ASTEROID_SOLVER_GROUPS = makeGroups(ASTEROID_BIT, 0xffff);
/** Solver-only bit for ships, so they can leave each other out. */
const SHIP_BIT = 1 << 14;
/** Ships still report contacts with asteroids, for impact damage, but aren't
 *  pushed by them or by other ships: the simulation moves a hull out of both
 *  (`moveShips`), out of rocks with the same
 *  `resolveHull` the client predicts with. Rapier's solver eases overlaps out
 *  over several ticks, which put a turning hull up to 20u per tick away from
 *  its prediction. */
const SHIP_SOLVER_GROUPS = makeGroups(SHIP_BIT, 0xffff & ~ASTEROID_BIT & ~SHIP_BIT);

/** Memberships = single owner bit, filter = all player bits. */
function ownerMemberGroups(ownerBit: number): number {
  return makeGroups(1 << ownerBit, PLAYER_BITS_MASK);
}

/** Same as `ownerMemberGroups` but the filter ALSO excludes the body's
 *  own owner bit, so two bodies built with this share-no-collision when
 *  they belong to the same player. Used for AI units so dense same-team
 *  swarms don't fight the solver — boid `applySeparation` handles
 *  visible spacing instead. Cross-team unit pairs (different owner bits)
 *  still collide. */
function unitOwnerGroups(ownerBit: number): number {
  return makeGroups(1 << ownerBit, PLAYER_BITS_MASK & ~(1 << ownerBit));
}

/**
 * Physics side of an entity. Schema entities can't hold the live RigidBody
 * (not serializable), so the room keeps a map of these by entity id.
 */
/** Whether anything can stop this body. One that isn't solid still has contacts. */
export function setSolid(body: BodyRef["body"], solid: boolean) {
  for (let i = 0; i < body.numColliders(); i++) body.collider(i).setSolverGroups(solid ? 0xffffffff : 0);
}

export interface BodyRef {
  body: RAPIER.RigidBody;
  colliderHandle: number;
  /** Set for a ship's module: `body` is the whole ship's, shared with its
   *  core and other modules. `removeBody` then takes only the collider. */
  attached?: boolean;
}

/**
 * Create a dynamic body + ball collider for a combatant. Returns the body
 * and the collider's handle (for the handleMap). The collider has
 * COLLISION_EVENTS active so it shows up in the room's drain pass.
 */
export function addCombatantBody(phys: PhysicsWorld, opts: BodyOptions): BodyRef {
  // No linear damping: every combatant's velocity is commanded each tick
  // (setLinvel), so damping only made bodies travel slower than commanded
  // and the server ship slower than the client's stepPlayer prediction.
  const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(opts.x, opts.y)
    .lockRotations(); // Contacts never spin a body; ships are turned by setBodyRotation.
  const body = phys.world.createRigidBody(bodyDesc);

  const groups =
    opts.ownerBit !== undefined
      ? opts.passSameOwner
        ? unitOwnerGroups(opts.ownerBit)
        : ownerMemberGroups(opts.ownerBit)
      : GROUPS_DEFAULT;
  const colliderDesc = RAPIER.ColliderDesc.ball(opts.radius)
    .setRestitution(opts.restitution ?? 0)
    .setFriction(0.0)
    .setDensity(opts.isShip ? SHIP_DENSITY : 1)
    .setCollisionGroups(groups)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  if (opts.isShip) colliderDesc.setSolverGroups(SHIP_SOLVER_GROUPS);
  const collider = phys.world.createCollider(colliderDesc, body);

  const handle = collider.handle;
  phys.handleMap.set(handle, opts.entityId);
  return { body, colliderHandle: handle };
}

/** Make a ship with all its modules a wreck: nothing moves it, and drones fly
 *  over it. Contacts are still reported, so rammers go off against it. */
export function makeWreck(body: BodyRef["body"]) {
  body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
  setSolid(body, false);
}

/**
 * Attach a module's collider to its ship's body, at its cell. A ball, like
 * everything else here: ball contacts have no corner normals to flip, and
 * the client's `resolveHull` works on the same circles. Neighboring balls
 * leave gaps smaller than any unit.
 */
export function addModuleCollider(
  phys: PhysicsWorld,
  ship: BodyRef,
  opts: { entityId: string; gx: number; gy: number; ownerBit?: number },
): BodyRef {
  const collider = phys.world.createCollider(
    RAPIER.ColliderDesc.ball(MODULE_RADIUS)
      .setTranslation(opts.gx * MODULE_CELL, opts.gy * MODULE_CELL)
      .setRestitution(0)
      .setFriction(0.0)
      .setDensity(SHIP_DENSITY)
      .setSolverGroups(SHIP_SOLVER_GROUPS)
      .setCollisionGroups(opts.ownerBit !== undefined ? ownerMemberGroups(opts.ownerBit) : GROUPS_DEFAULT)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    ship.body,
  );
  phys.handleMap.set(collider.handle, opts.entityId);
  return { body: ship.body, colliderHandle: collider.handle, attached: true };
}

/**
 * Live-update a unit collider's owner bit. Called from `claimWreckages`
 * when a transferred unit needs to start passing through its new
 * owner's ship and other units. Always applies the unit-variant groups (filter excludes
 * own owner bit) — only units use this entry point; ship colliders
 * are created once at join and never re-bound. No-op if the collider
 * was destroyed between the lookup and the update.
 */
export function setColliderOwnerBit(
  phys: PhysicsWorld,
  colliderHandle: number,
  ownerBit: number,
) {
  const collider = phys.world.getCollider(colliderHandle);
  if (!collider) return;
  collider.setCollisionGroups(unitOwnerGroups(ownerBit));
}

/**
 * Create a static (fixed) ball collider for an asteroid. Solid — bodies
 * collide with it but it never moves. Registered in handleMap so contact
 * events resolve back to the asteroid id.
 */
export function addAsteroidBody(
  phys: PhysicsWorld,
  opts: { entityId: string; x: number; y: number; radius: number },
): BodyRef {
  const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(opts.x, opts.y);
  const body = phys.world.createRigidBody(bodyDesc);
  const colliderDesc = RAPIER.ColliderDesc.ball(opts.radius)
    .setRestitution(0)
    .setFriction(0.0)
    .setSolverGroups(ASTEROID_SOLVER_GROUPS)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  const collider = phys.world.createCollider(colliderDesc, body);
  phys.handleMap.set(collider.handle, opts.entityId);
  return { body, colliderHandle: collider.handle };
}

/** Remove an entity from the physics world: its body and collider, or only
 *  its collider when it is a module on a ship that lives on. */
export function removeBody(phys: PhysicsWorld, ref: BodyRef) {
  phys.handleMap.delete(ref.colliderHandle);
  if (!ref.attached) {
    phys.world.removeRigidBody(ref.body);
    return;
  }
  // Already gone if the ship's body was removed first.
  const collider = phys.world.getCollider(ref.colliderHandle);
  if (collider) phys.world.removeCollider(collider, true);
}

/** Point a ship's hull. Its colliders turn with it about the core. */
export function setBodyRotation(body: RAPIER.RigidBody, rotation: number) {
  body.setRotation(rotation, true);
}

export function setBodyPosition(body: RAPIER.RigidBody, x: number, y: number) {
  body.setTranslation({ x, y }, true);
}

/** A disabled body is out of the simulation: no movement, no contacts. */
export function setBodyEnabled(body: RAPIER.RigidBody, enabled: boolean) {
  body.setEnabled(enabled);
}

export function setBodyVelocity(body: RAPIER.RigidBody, vx: number, vy: number) {
  body.setLinvel({ x: vx, y: vy }, true);
}

export function bodyPosition(body: RAPIER.RigidBody): { x: number; y: number } {
  const t = body.translation();
  return { x: t.x, y: t.y };
}

export function bodyVelocity(body: RAPIER.RigidBody): { x: number; y: number } {
  const v = body.linvel();
  return { x: v.x, y: v.y };
}

/** Step the world by one tick and drain collision events. */
export function stepWorld(phys: PhysicsWorld) {
  phys.world.step(phys.eventQueue);
}

/**
 * Drain collision events from this tick. Resolves both collider handles to
 * their entity ids via the handleMap. `started` is true on contact begin,
 * false on contact end; we usually only care about the begin event for
 * damage application.
 */
export function drainContacts(
  phys: PhysicsWorld,
  cb: (idA: string, idB: string, started: boolean) => void,
) {
  phys.eventQueue.drainCollisionEvents((h1, h2, started) => {
    const a = phys.handleMap.get(h1);
    const b = phys.handleMap.get(h2);
    if (!a || !b) return;
    cb(a, b, started);
  });
}

export type { RigidBody } from "@dimforge/rapier2d-compat";
