# Architecture

How the packages split the work, and how authority, physics, combat and events fit together. The [README](../README.md#how-it-works) has the short version.

## Layout

```
packages/shared/      cross-process source of truth
  schema.ts           Colyseus Schema (ArenaState, Player, Unit, Structure, Wreckage, Projectile, Asteroid)
  constants.ts        world dims, tick rate, gameplay tunables
  kinds.ts            UNIT_KIND_META — rammer / miner / gunner / laser / repair / shielder
  structures.ts       STRUCTURE_KIND_META — base / supply / turret / wall / medbay + recycle math
  combat.ts           Combatant union; type guards; targeting helpers
  formation.ts        sunflower-disc formation slot layout
  movement.ts         stepPlayer (used by client prediction; server uses Rapier)
  types.ts            wire message types (inputs, build/recycle, GameEvent, EmoteMessage)

packages/server/
  rooms/ArenaRoom.ts  Colyseus room; message handlers; SimContext; per-player owner-bit allocator
  physics.ts          Rapier wrapper (bodies, colliders, contact draining, owner-bit collision groups)
  simulation.ts       per-tick orchestrator: input → AI → step → collisions →
                      mining → abilities → repairs → shields → projectiles →
                      dash burn → explosions → wreckage claim → cull/respawn,
                      with a transient event channel (kills, base-attack alerts)
  behaviors.ts        per-kind targeting + engage-velocity registry
  formation.ts        per-anchor formation frame, slot assignment, steering
  spatial.ts          uniform-grid neighbor index for O(1) acquire / aura queries

packages/client/
  main.ts             bootstrap: renderer, net, HUD, join overlay
  game.ts             frame loop, input, placement, FX wiring, event handler
  net/client.ts       Colyseus wrapper exposing typed snapshots + emote send + onEvent
  prediction.ts       client-side prediction for the local ship
  interpolation.ts    snapshot interpolation for remote entities
  entities/           LocalPlayer, RemotePlayer, Unit, Structure, Asteroid, Projectile, Wreckage
  render/             Pixi views (ships, units, structures, minimap, background,
                      wreckages, mining particles, heal tethers, build icons)
  effects/            death burst, respawn pulse, explosions, beams, bullet pops, emote bubbles
  hud/                Svelte 5 components — Hud (root), StatsPanel, PlayerList, BuildHud,
                      JoinOverlay, RespawnOverlay, EventFeed (top-center toasts),
                      RadialEmoteMenu (right-drag wheel), DebugPanel, Status
  debug/overlay.ts    F1 toggleable
```

## Authority + physics

- **Server runs Rapier.** Players, units, structures, asteroids are all
  rigid bodies. Most use ball colliders; walls use cuboid colliders so
  adjacent placements form a continuous barrier with no diagonal gaps.
  Each tick: write desired velocities, step, drain contact events for
  damage, read positions back into the schema.
- **Asteroids shrink as they are mined.** The schema's `radius` is the
  full size and never changes on the wire. Server and client both derive
  the current radius from hp with `asteroidRadius` (shared), so the
  collider, mining reach, pathing and the drawn rock stay in step.
- **Owner-bit collision groups.** Each player gets one of 15 bits at
  join (freed at leave). Every structure filters its owner's bit out of
  its collision mask, so the owner's units, ship, and projectiles pass
  through freely while enemies still bounce off. This sidesteps
  pathfinding entirely: units inside a wall ring flow out to engage,
  units spawn at the base center without being shoved out, and a
  formation orbiting home flows through its own buildings. Bit transfer
  is wired into wreckage claim too: claimed units re-collide against
  their new owner's structures.
- **Client predicts the local ship** kinematically (no Rapier in the
  browser bundle) using `stepPlayer` from shared. Reconcile snaps to
  authority when drift exceeds threshold. The predictor's obstacle
  list excludes every structure the local player owns, so prediction
  agrees with the server's owner-bit filter.
- **Remote ships and units interpolate** server snapshots an adaptive
  delay behind server time (`InterpolationDelay`: one tick plus the
  recent peak of snapshot lateness, floor two ticks, ~67 ms on a steady
  link, slewed gradually so render time never jumps). Velocities aren't
  on the wire: each sample's Hermite tangent is the secant from the one
  before it. An entity is only in a patch when it changed, so a gap in its
  samples is held as a stop, and it isn't extrapolated while newer
  snapshots exist. Bullets *extrapolate* from the latest snapshot anchor so
  hits land where the server saw them, with no interpolation lag.
- **Density-based mass**: ship density 12 vs unit density 1, so heavy
  ships shove enemy units aside (own units pass through the ship).
- **Area-of-interest** filtering via Colyseus StateView: each client
  only sees entities within ~1500u of its ship (with hysteresis to kill
  edge-flicker).

## Formations

Units that aren't engaging hold a formation around their anchor: the
owner's ship, or the wreckage they orbit once orphaned.

- **Layout** (`shared/src/formation.ts`): a sunflower disc. Slot *i* sits
  at radius `sqrt(R0² + i·A/π)` and angle `i·φ` (the golden angle), so
  every slot owns the same area and the disc stays evenly packed at any
  size. Slot *i* never depends on the swarm size, so a new unit adds one
  slot at the rim and nothing else moves.
- **Frame** (`server/src/formation.ts`): the whole disc rotates as one
  rigid body, at a constant rim speed while the anchor is parked and not
  at all once it moves faster than 100 u/s. Slots never cross each other.
- **Assignment**: each formation tier gets a contiguous band of slots,
  inner tiers first. A unit keeps its slot while it's still in its band,
  and displaced units or newcomers take the nearest free one, so a spawn
  or death moves at most one unit per band. Assignment only reruns when
  the anchor's membership changes.
- **Steering**: `holdFormation` follows the slot's own velocity (anchor
  velocity plus spin) and adds a proportional correction toward it,
  capped at the kind's `formationSpeed`. It is first order, so units ease
  onto their slot without overshoot and sit still on it. A slot clamped
  inside the world edge drops its velocity along that axis; otherwise the
  feed-forward settles the unit past the clamp, into the lethal boundary.
- **Obstacles**: when the straight path to a slot crosses an asteroid or
  an enemy structure (or the slot sits inside one), `detourVelocity` takes
  over: it circles the obstacle's inflated rim toward the slot's side at
  half speed, holding the rim radius, so a formation sweeping over rocks
  flows around them and a slot buried in a rock parks its unit on the rim.
- **Behaviors only describe combat.** `KindBehavior.engage` returns a
  velocity while the unit is engaging, or `null` to hold formation.
  Orphans, over-supply sleepers, and the whole fleet of a dashing owner
  always hold formation. Boid separation applies only to engaging units.

## Combat + economy

- Every Combatant has hp/maxHp and (optionally) shield/maxShield.
  Damage drains shield first.
- Collision damage scales with relative velocity (engine-wash from a
  dashing ship melts your own fleet too).
- Units acquire nearest enemy in `aggroRadius` (sticky to
  `releaseRadius`, with neutral-target rejection so dead-player wreckage
  units don't keep half the map locked on them). Behaviors: ram,
  kite-and-shoot (hitscan laser, ballistic gunner), repair beam, shield
  aura, mine.
- **Manual focus targeting** layered on top: left-click an enemy or
  asteroid to set `Player.focusTargetId`. Owned attack units (rammer,
  gunner, laser) pursue that target across the map regardless of
  aggro/release radii; miners pursue a focused asteroid the same way.
  A pulsing crosshair tinted to the player's color marks the chosen
  target. Server clears focus on death and per-tick when the target
  no longer resolves.
- Per-player **supply cap** from depots. Excess units flip to a
  deactivated state and inertly orbit until cap returns.
- **Base** (Q, free, max 1) gates all unit production and projects a
  600u territorial claim that blocks enemy structure placement.
  **Walls** (R) are tough one-way barriers, **turrets** (E) are 96-DPS
  hitscan defenders, **medbays** (T) heal everything friendly in a
  320u aura including walls, **supply depots** (W) raise your unit cap.
  All structures snap to the 100u grid and can be **recycled** (X) for
  up to 75% of their cost, scaled linearly by remaining HP.
- **Construction**: a placed structure is a site for its kind's
  `buildSeconds` (wall 4 s up to turret and medbay 12 s). Until
  `Structure.completesAt` it does nothing (no firing, healing, supply or
  unit production) and its HP climbs from 10%. Recycling a site refunds
  it in full. Destroying an enemy structure pays its `killBounty` (base
  40), scaled by build progress, with a private `structure-kill` event.
- **Fleet drag**: the captain's speed is 1 / (1 + fleet / 50), floored
  at 0.2, so big swarms move far slower than small ones. Dash doubles it.
- **Spawn safety**: a no-build bubble around world-center prevents
  walling in the spawn zone, and fresh / respawned ships get 20 seconds
  of damage immunity (visualized as a pulsing alpha on the ship).
- **Wreckage**: dying drops a gold square sized by your credit pile,
  holding your credits and orphaned units. Touch to claim. Expires
  after 30s. Click-to-respawn: death leaves you gone until you press
  the button.

## Events, emotes, alerts

A transient event channel rides alongside the schema (Colyseus messages,
not synced state) for one-shot signals:

- **Kill toasts** stack top-center for everyone in earshot: name vs
  name, dimmed for environmental kills.
- **Emotes**: right-click hold opens a 9-wedge radial menu (greet,
  help, attack, truce, thanks, love, laugh, cry, rip). Drag-release
  fires; tap-without-drag cancels. Server rate-limits to 1/sec/player,
  enum-validates, and broadcasts an `EmoteEvent` that renders both as
  a top-center toast AND a world-space bubble that pops above the
  sender's ship and floats up over ~2s.
- **Base-under-attack** alerts fire privately to the base owner only,
  cooldowned at 30s/base so a sustained attack only pings once.
