# Architecture

How the packages split the work, and how authority, physics, combat and events fit together. The [README](../README.md#how-it-works) has the short version.

## Layout

```
packages/shared/      cross-process source of truth
  schema.ts           Colyseus Schema (ArenaState, Player, Unit, Module, Wreckage, Projectile, Asteroid)
  constants.ts        world dims, tick rate, gameplay tunables
  kinds.ts            UNIT_KIND_META — rammer / miner / gunner / laser / repair / shielder
  cores.ts            the four core types, their levels and bonuses
  modules.ts          MODULE_KIND_META: hull / armor / turret / bay / medbay / shield / engine / cannon / saw / subcore, recycle and salvage math
  rock.ts             rocks: the grid, what touches it, lines through it, packing for the wire
  ores.ts             the five ores, which ore a kind's upgrades take, prices (`Price`, `shortOf`, `payPrice`), ore refunds and salvage
  fleet.ts            drone levels from sub cores: the packed `Player.fleet` (`fleetOf`), the three upgrades of each kind, `droneStats`
  hull.ts             hull grid: cell transforms, placement, break-off, line of fire, push-out, does-it-fit
  combat.ts           Combatant union; type guards; targeting helpers
  formation.ts        sunflower-disc formation slot layout
  movement.ts         stepPlayer (flight and turning, used by server and client prediction)
  types.ts            wire message types (inputs, build/recycle, GameEvent, EmoteMessage)

packages/server/
  rooms/ArenaRoom.ts  Colyseus room; message handlers; SimContext; per-player owner-bit allocator
  views.ts            what each client is sent (AOI around its ship)
  physics.ts          Rapier wrapper (bodies, colliders, contact draining, owner-bit collision groups)
  simulation.ts       one tick, in order: the list of what happens; each step lives in a file below
  context.ts          what the parts of a tick share (SimContext), and an empty one to start from
  steering.ts         how ships move: pilots' inputs, jumps, where a tick leaves them
  drones.ts           what a deployed drone does: whom it goes after, how it flies, when it fires
  building.ts         a ship's parts: put up, improved, turned, used, taken off
  damage.ts           what a hit does, and what touching costs
  aim.ts              where a shot goes: leading a target, line of fire
  deaths.ts           clearing away what was destroyed, and what that pays
  spawning.ts         where a ship starts, and starts again
  fleet.ts            the drones a ship owns: slots, scrapping, removal
  guns.ts             a ship's own weapons: turrets, cannons and saws, and what their hull hides from them
  projectiles.ts      shots under way: gunners' rounds and cannon shells, stopped by bubbles
  upkeep.ts           shield generators, medbays and repair drones (`mend` charges for the work)
  pirates.ts          ships without a pilot: arrivals, hunting, how they fly and fight
  pirate-designs.ts   what they are built like: styles, spending a budget, the Dreadnought's drawings
  threat.ts           the threat level: what moves it, and how much harder it makes things
  strikes.ts          the named bosses' announced blows: beams and blasts that land when their time is up
  suggestions.ts      what players write in the suggestion box, kept in a file
  telemetry.ts        the record of play: a JSON line per event, a file per day, when TELEMETRY_DIR is set
  contact-probe.ts    what ships in contact did, summed up per contact, traced tick by tick when one shakes
  crashes.ts          ships pushing each other apart, and crash damage
  rocks.ts            the rocks: digging, blasting, crumbling, which are near
  rock-field.ts       how rocks are shaped and where they lie, and replacing them
  rock-paths.ts       ways into a rock, tunneling included
  rock-routes.ts      drones' ways around and into rocks
  digging.ts          which block each miner works on
  rock-views.ts       which blocks each client is sent
  mining.ts           what miners and hulls dig out, and what it pays
  wreckage.ts         what the dead leave, who claims it, parts breaking off
  alliances.ts        invitations, who flies with whom, truces
  derelict.ts         when and where the derelict appears, and the salvage that comes off it
  carrier.ts          drone launch, recall, docking and docked healing
  behaviors.ts        per-kind targeting registry: what each kind goes after
  core-blast.ts       what a dying core does to everyone around it
  bubbles.ts          shielders' bubbles: `shelter` takes a hit's share in `damage`, `stopShot` a shot at the dome, `runBubbles` refills them
  fronts.ts           how every working drone moves: a place on an arc by its work (POSTS)
  formation.ts        one target per drone, the disc around a wreck, steering, detours
  spatial.ts          uniform-grid neighbor index for O(1) acquire / aura queries

packages/client/
  main.ts             bootstrap: renderer, net, HUD, join overlay
  game.ts             what the server's snapshots change, and the frame loop
  world.ts            everything in the arena, shared by the parts of the game below
  building.ts         a part in hand, or a tool: keys, clicks, the ghost and its notes
  arena-events.ts     what the server says happened: feed, sound, and where it was
  impacts.ts          shots, hits, crashes and things falling apart
  scrapes.ts          sparks, dust and the grinding sound where a hull slides along a rock
  jumps.ts            a jump's charge, landing marker, cooldown and flash
  pointers.ts         arrows to things off the screen
  spawn-keys.ts       the keys that buy drones, and scrap them
  steering.ts         where the ship is steered to
  notices.ts          why something can't be done
  server-clock.ts     the server's time, judged by when snapshots arrive
  build-notes.ts      what the cursor says while building: prices, speed, cover, why not
  bubble-stop.ts      where a beam meets a shielder's dome
  arena-edge.ts       how near the lethal edge a hull is, and the one warning per approach
  allies.ts           the player's side of alliances: invitations, truces, where allies are
  module-removals.ts  how a part leaves its ship: recycled, blown off, set adrift, or with the whole ship
  rewards.ts          one sum for the rewards of parts destroyed together
  ship-facts.ts       what a ship is worth, what hangs on a part, what a core aboard can do
  hud-sync.ts         the frame's counts, rank list and tip facts into the HUD's state
  placing.ts          why a part can't go on a cell
  picking.ts          what a click in the arena lands on
  debug-metrics.ts    the F1 panel's numbers
  run-score.ts        one life's score for the death screen, and this browser's best
  net/client.ts       Colyseus wrapper exposing typed snapshots + emote send + onEvent
  prediction.ts       client-side prediction for the local ship
  interpolation.ts    snapshot interpolation for remote entities
  entities/           LocalPlayer, RemotePlayer, Unit, Module, Asteroid, Projectile, Wreckage
  render/             Pixi views (ships, units, modules, minimap, background,
                      wreckages, mining particles, heal tethers, build icons)
    renderer.ts       the camera, and the order the layers are drawn in
    fx.ts             all light, sparks and smoke, in pooled batches; drone flames have their own
    module-art.ts     how each part, core and hull outline is drawn, per level, and the light on a hull
    light.ts          where the light comes from, and rims drawn by it
    bake.ts           drawings turned into textures, one per kind, color and level
    showcase.ts       the ship behind the join screen, and the rocks it passes
  effects/            core blast, respawn pulse, explosions, beams, jumps, hull breakup, emote bubbles
  hud/                Svelte 5 components — Hud (root), StatsPanel, PlayerList, BuildHud,
                      JoinOverlay, RespawnOverlay, EventFeed (top-center toasts),
                      RadialEmoteMenu (right-drag wheel), DebugPanel, Status
  debug/overlay.ts    F1 toggleable
```

## Authority + physics

- **Server runs Rapier.** A ship is one rigid body with a ball collider
  for the core and one per module; units and chunks of salvage are
  bodies of their own. Rocks are not in Rapier. Each tick: write desired velocities, step, drain contact events for
  damage, read positions back into the schema.
- **Hulls are a grid.** Modules sit on 32u cells around the core at (0,0),
  at most 4 cells out and edge to edge. Only `gx`/`gy` are synced. The
  server derives world positions from the ship's pose each tick, and the
  client from the *rendered* ship, so modules never lag their hull.
- **Rocks are grids of blocks** (`RockGrid` in `shared/rock.ts`), 32u each and lined
  up with the world. A block is 0 to 15 full, `at` reads between blocks, and the
  surface is where that crosses half. Ships, drones, shots and the client's shader
  all read the same field. The shader squares the edge up toward the grid, by
  5 units typically and 14 at most (`render/rocks.ts`), and ore is drawn by grade
  (`oreLevel` packs grade and share left into the block's 4 bits). Ore is the
  block itself with gold set in it: a few chips for a trace, nuggets in a dark
  bed for a vein, a deposit nearly all gold. Pieces go one at a time as it is
  dug, none changes size, and nothing reaches past its block. What is drawn
  glides toward what is there (`RockView.tick`).
- **One light for everything.** It comes from up and to the left
  (`render/light.ts`), as the rock shader has it. Salvage and wrecks don't turn,
  so their edges are painted by how they face it. A ship turns, so the rim of
  its hull and the edges of its plates are drawn once per way they can face
  (`createHullLight`: four sides and four braces) and each is only made
  brighter or darker as the hull turns. Debris off a rock is in the rock's own
  two tones (`INK.stone`, `INK.stoneShaded`).
- **Parts that work keep moving** (`WORKS` in `module-art.ts`): a shield
  emitter's field turns and a medbay's light breathes, as a sprite over the
  baked deck, so nothing is redrawn.
- **A hull that slides along a rock throws sparks** (`scrapes.ts`). Nothing is
  sent for it: the client asks `rockGraze` where each ship in view lies along
  a rock, with the outline the collision uses, and how fast it runs along it.
  The same answer drives the `scrape` sound loop, from whichever ship grinds
  loudest as heard from the camera.
- **Rocks stop ships in shared code.** `clearRocks` runs on the server and in the
  predictor, so both agree while scraping through a crater. It works in three
  steps, each there because a ship held against a rock used to shake. First
  the step itself is fitted to the surfaces the hull could reach this tick
  (`slide`): it keeps only what goes into none of them, so a resting ship
  doesn't move and one at an angle slides. Then the hull turns only as far as
  there is room for. Last, whatever still overlaps is pushed out by the
  measured distance to the surface (`wayOut`), not one guessed from the slope.
  The hull is checked at points around its outline (`outlineOf`), close enough
  together that no spur of rock slips between them.
- **Salvage shrinks as it is emptied.** The schema's `radius` is the
  full size and never changes on the wire. Server and client both derive
  the current radius from hp with `asteroidRadius` (shared).
- **Owner-bit collision groups.** Each player gets one of 15 bits at
  join (freed at leave). A ship filters its owner's bit out of its
  collision mask, so its own drones and projectiles pass through the hull
  while enemies bounce off. Claiming a wreck moves its drones to the new
  owner's bit.
- **Client predicts the local ship** kinematically (no Rapier in the
  browser bundle) using `stepPlayer` and `resolveHull` from shared.
  Reconcile snaps to authority when drift exceeds a threshold. When an
  input is late the server flies on with the last one and skips one later;
  `Player.coastedSteps` tells the client how many not to replay. Enemy hulls
  are solid to the predictor, carried forward from the newest snapshot at
  the speed they were moving and turning.
- **Ships push each other apart exactly** (`separateShips` in
  `crashes.ts`), moving and turning in small steps, more of them the faster
  the wing tips travel (`contactSteps`). Rapier's solver leaves
  ship-to-ship contact alone. Bigger steps made interlocked hulls rattle.
- **A crash is one event per pair of ships** (`crash.ts`, `crashShips`), by how
  fast they really closed: damage to the cells in front, and a kick both
  ships' predictors know about (`kickVx/Vy`). The pair can't crash again for
  1.5 s, only shove. Rocks work the same way without the kick (`hitRock`).
- **A wide ship turning against a rock turns only as far as it can** without
  being flung off it (`clearRocks`), on the server and in the predictor.
- **A ship lying against another turns only as far as doesn't swing it in
  deeper** (`turnBeside`, called from `besideOthers` and the predictor's
  `turnBesideShips`). Steering used to be absolute: two ships in contact each
  turned straight through the other and were shoved back out every tick,
  which shook both. The heavier of the two still
  sweeps the other aside slowly (`turnGive`), and the derelict gives nothing.
  Near another ship a hull also turns no faster than its rim may travel in a
  tick: `TURN_GRIND` while they touch, and more with the gap between them
  (`TURN_OPENS`), turning away included. The record of play showed why: a held
  turn was let go all at once, up to 27 degrees in one tick, as soon as its
  end was clear. Beyond `TURN_LOOKOUT` a ship turns freely.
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

Deployed drones that aren't engaging hold a formation around their anchor:
the owner's ship, or the wreckage they orbit once orphaned. In practice
that is mostly escorts (laser, shielder). The disc's inner radius grows
with the hull.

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
- **Obstacles**: rocks are routed around or through (`rock-routes.ts`). When the
  straight path to a slot crosses an enemy hull (or the slot sits inside one), `detourVelocity` takes
  over: it circles the obstacle's inflated rim toward the slot's side at
  half speed, holding the rim radius, so a formation sweeping over one
  flows around it and a slot buried in one parks its unit on the rim.
- **Behaviors only describe combat.** `KindBehavior.engage` returns a
  velocity while the unit is engaging, or `null` to hold formation.
  Orphans always hold formation, and returning drones fly to their dock. Boid separation applies only to engaging units.

## Combat + economy

- Every Combatant has hp/maxHp and (optionally) shield/maxShield.
  Damage drains shield first.
- Collision damage scales with relative velocity.
- **Line of fire**: `firstCellHit` stops hitscan shots at the first cell on
  their path, so armor shields what is behind it. A blast damages at most
  3 cells of one ship, the nearest ones with nothing between them and it.
- **Carrier drones** (`server/src/carrier.ts`): docked → deployed →
  returning → docked.
  - *Launch* at 90% HP or more, when the ship has an enemy, rock or damaged
    friendly in reach. Escorts launch while an enemy is within 700u. The
    core releases one drone per 800 ms, and each finished bay one per
    400 ms (`launchIntervalMs`).
  - *Return* below 35% HP, after 1 s without a target, past 900u, while the
    ship charges a jump, or when grounded.
  - *Returning* drones shut out for 4 s, usually by an enemy hull pressed
    against the ship, dock from farther and farther away.
  - *Docked* drones have no active body, can't be hit, send no movement, and
    heal 10 HP/s plus the ship's medbays.
  - *Grounded*: losing hull grounds the newest drones over the cap.
- **Focus targeting**: left-click sets `Player.focusTargetId`. Attack drones
  (rammer, gunner, laser) go after an enemy and miners an asteroid, inside
  the 900u control range. A pulsing crosshair marks the target. The server
  clears it on death or when it no longer resolves.
- **Modules**: hull (Q) is cheap and light and adds 3 supply, armor (W) is tough and heavy,
  turrets (E) are 19 DPS hitscan at 440u and a shot at a drone also hurts
  those within `burstRadius` for `BURST_SHARE` of it, bays (R) launch drones, medbays (T) heal
  modules and drones within 200u. Recycling (X) refunds up to 75% of cost,
  scaled by remaining HP, and is refused if it would cut off other modules.
- **Field of fire** (`shared/src/firing.ts`): armor and other guns (`tall`) block a
  turret, everything else is fired over. A cannon is blocked by every part but a
  shield generator. It fires to the side in `Module.facing`, set when it is built or
  later with `turn-gun`, which starts its cooldown over. A saw (`bladeReach`) faces a
  side the same way but fires nothing: `runSaw` hurts the nearest enemy part and every
  enemy drone within its blade, a circle `SAW_OFFSET` out from its cell, and only the
  cell in front of it can be in its way. Like a crashing hull it is `solid` to
  `damage`, so a shielder's bubble doesn't take the cut. It cuts the derelict without
  an order, and takes nothing of a crash it is flown into (`crush`), or it would
  break against what it was brought to cut. It hits what it runs into half as hard
  (`CRASH_SAW_DEALS`), and a jump crash trades its HP like any part's.
- **Bounty** (`server/src/bounty.ts`): a `wanted` event goes to everyone when it
  starts, every `BOUNTY_REPORT_TICKS` while it stands, and when it ends. `pirates.ts`
  sends one hunter at a time (`pickHunter`). Rewards go through `pay`
  (`deaths.ts`): a pilot whose ship is gone, say by a core blast that took the
  wanted ship with it, gets theirs with the next ship (`SimContext.owed`).
- **Scrapping drones**: `scrap-drone` names a kind, and `scrapDrone` picks which.
- **Construction**: a new module does nothing until its `buildSeconds` are
  up, and its HP climbs from 10%. It does hold the hull together and count
  as weight. Recycling it before then refunds it in full. Destroying an
  enemy module pays its `killBounty`, scaled by build progress.
- **Break-off**: when a module dies, `disconnectedModules` flood-fills from
  the core. Whatever it can't reach is removed and leaves one salvage wreck
  worth half its cost, unclaimable for 3 s. The client infers the breakup
  animation from what is left of the ship.
- **Weight**: speed is 1 / (1 + weight / 100), floored at 0.25, and turn
  rate falls faster.
- **Reach** (`shared/src/hull.ts`): there is no module cap. A cell can be built
  on when a live core reaches it: 3 cells from the ship's own, 2.5 / 3.5 / 4.5
  from a sub core by its level (`subCoreReach`), and a sub core is live only within reach of another live one.
  `looseModules` finds what comes off when a module dies, by reach and by
  connection together. A finished sub core also blasts its neighbors.
- **Core blasts** (`server/src/core-blast.ts`): a ship's core goes up
  `CORE_BLAST_FUSE_MS` after it dies, where it died. The reach grows with what
  the ship was worth (`shipWorth`). Everything in it that isn't spared loses a
  share of its *full* HP: `CORE_BLAST_SHARE` beside it, `CORE_BLAST_EDGE` of that
  at the rim, and up to `CORE_BLAST_TILT_MAX` times more or less for a ship worth
  more or less than the dead one, but never over `CORE_BLAST_MOST`. Armor doesn't shelter anything. Kills count for
  the dead pilot, but no pirate takes offense. A placed core does the same at
  once, smaller. The `core-blast` event carries the reach and the fuse, so the
  client's ring is exactly what gets hurt.
- **Cores** (`shared/src/cores.ts`): a pilot killed by someone drops a broken
  core in their wreck (`Wreckage.core`) if they had `invested` at least
  `CORE_DROP_WORTH`; a Dreadnought carries one per tier, and a derelict leaves one
  when its core is destroyed (not when it falls apart by itself). Claiming it sets
  `Player.hasCore`; a claimer who has one leaves the core behind. `build-module`
  spends it, minerals and 200 of the type's ore on a sub core of a type
  (`Module.core`), `upgrade-core` adds a level for 200 more, `use-core` heals
  `CORE_HEAL`. `level` stays 0 until the sub core
  is built, so `coreBonus` needs no other check. Rift works through
  `hullWeight`, which prediction shares. Losing a level 2 or 3 core drops a
  broken one.
- **Engines** (`hullWeight` in `shared/src/hull.ts`): the ship's weight over its
  engines' thrust, past `ENGINE_CARRIES`, plus its bulk past `BULK_FREE`, which
  engines don't help with, less up to 20 for a ship under `LIGHT_MASS` (so it can
  be negative, faster than normal), is the one number behind speed, turn rate and jump
  cooldown. It rides on every input as `weight`, so prediction
  and server agree while engines are hurt or lost. No thrust gives
  `LIMP_WEIGHT`, which also stops a jump. Pilots get a free engine when they
  join and respawn (`addStarterEngine`), pirates in `designPirate`.
- **Rocks** (server): `rocks.ts` owns them (digging, blasting, crumbs),
  `rock-field.ts` lays out the arena and replaces what is used up out of sight.
  - Each miner claims one block (`digging.ts`). `findLode` picks the ore, or the spot
    that was ordered (`focusTargetId` is `rockId:cell`, see `rockSpotId`). With no
    order the lode is all the open ore the ship reaches on the nearest rock, and
    miners head for blocks nobody has claimed. No more are launched than it has
    room for. A pirate's id (`pirate:3`) parses as a spot too, so only an id
    whose rock exists is treated as one.
  - `Player.oreFirst` is the ore a pilot's miners take before any other (an
    index into `ORES`, 0 for none). It is set by ordering them at a block of
    fine ore the pilot can see, or by the `ore-first` message from the ore
    counters in the top bar. `Lode.first` is that ore among the lode's blocks:
    miners with no block yet go there, and the rest work what is left, so
    nobody waits. With none of it on their rock and some on another in reach,
    they change rocks.
  - `rock-paths.ts` searches from the outside with stone as slow ground,
    so one search both finds the way and says what to dig. It is kept until the
    rock changes.
  - They are not in the schema. `rock-views.ts` sends a rock's blocks packed when it
    comes into view, then only what changed. **Buried ore is never sent**: only ore in a block that touches open
    space, corners included (`ORE_SHOWS_THROUGH`). The
    giants' places always are, for the mini-map.
- **Mining**: `mine` fills `Unit.hold` up to the kind's `cargo`, a full
  miner returns (`shouldReturn` in `carrier.ts`), and docking pays (`unload`).
  `Unit.cargo` is the whole-number part, all that clients need. Ships touching a
  rock still dig a little straight into their account.
- **Ores** (`shared/src/ores.ts`): gold, which is `Player.credits`, and four
  fine ores, each for one system: jade (medbays, repair drones), cobalt
  (shield generators, shielders), ruby (turrets, laser drones), iron
  (cannons, gunners). They are the brake on progression: a price is gold plus
  at most one ore, and whatever belongs to a system takes its ore from the
  first one built. Gold alone buys the frame of a ship (hull, armor, engines,
  bays, saws) and the drones that fetch the rest (miners, and rammers to
  guard them), so a new pilot's first errand is an ore rock.
  - *In the rock.* `Rock.kinds` holds the ore of every block, and
    `RockGrid.kind` only what shows, as with the ore itself. A block on the
    wire is 16 bits (`packBlock`: kind, fill, ore). Patches are gold only.
    Every mid-size rock and giant has one fine ore (`Rock.fine`), dealt so
    that all four are near any spot (`RockField.deal`), with a vein of it at
    the surface and the bulk buried. A miner takes 0.8 a second of it against
    2.5 of gold (`oreRate`). A rock is used up by its fine ore, and its
    replacement has the same.
  - *In the hold.* A miner's load is kept by ore on the server
    (`Unit.heldJade` and so on, `stow` and `cargoOf` in `carrier.ts`);
    clients get `cargoOre`, the ore most of it is, for its color. `earn` and
    `credit` in `mining.ts` add to `fineAccrual` beside `creditAccrual`, and
    `payOut` moves whole units to the pilot.
  - *Spent.* `partPrice` and `dronePrice` are what a new part or drone costs:
    half as much ore as gold (`FIRST_ORE`). The server charges them in
    `build-module` and `spawn-unit`, and the cards, the placement ghost
    (`placing.ts`) and the drone keys (`spawn-keys.ts`) read the same two, so
    nothing is offered that would be refused. `upgradePrice` adds ore to a
    part's upgrade (once and three times its price for levels 2 and 3).
    A sub core takes the most of anything: `CORE_ORE_AMOUNT` (200) to repair
    one and again for each level (`partPrice` with its type,
    `coreLevelPrice`), of the ore nearest to what the type does: cobalt for
    Bastion, ruby for Fury, iron for Rift, jade for Harvest.
    `moduleOreRefund` gives the same share back as of the gold, a scrapped
    drone likewise (`scrapDrone`), and `salvageOres` puts half of what the
    lost parts took in a wreck. A wreck holds the
    ore its ship carried as well (`Wreckage.jade` and so on). A pirate holds
    ore by what it flies (`oreAboard` in `pirate-designs.ts`): a tenth of its
    budget, and a Dreadnought as much as its gold.
  - *In a wreck.* A wreck shows what it holds (`render/loot.ts`,
    `render/wreckages.ts`): a nugget of each ore for about its share, a count
    of each in its color, and a glow of the mix. It is as big as all of it
    (`sizeWreck`). Taking one sends chips of those colors to the ship and, for
    the pilot who took it, a line of "+N" for each ore.
  - *On screen.* `ORE_INK` in `render/palette.ts` and the `--jade` family in
    `hud/theme.css` are the colors, and the rock shader has the same four
    stops per ore. The mini-map (`render/minimap.ts`) rings giants in their
    ore's color and keeps every rock seen, drawn the same in sight and out of
    it. It is one map that zooms (`MAP_SPANS`, from 12,000 across to all of
    the arena): the wheel over it, its two buttons, or the plus and minus
    keys, and the level is kept in `localStorage`.
  - `server/scripts/rocks-check.ts` (with `ORES=1` for this part alone) prints
    where each ore is from a start, how much there is, what a full build
    takes, and what ten miners bring home.
- **Drone levels** (`shared/src/fleet.ts`, `server/src/fleet.ts`) come from
  the ship's sub cores, and nothing else is paid for them.
  - *Families.* A type of core raises a family (`fleetCore`): Fury the
    gunners and lasers, Bastion the shielders and repair drones, Rift the
    rammers, Harvest the miners.
  - *Stacking.* The levels of all finished cores of a type add up
    (`fleetOf`), to `MAX_FLEET_LEVEL` (12: four cores at level 3). They are
    packed four bits to a type in `Player.fleet`. The circle and ship bonuses
    of a core still go by the best one (`coreBonus`).
  - *Upgrades.* Each kind has three (`UPGRADES`), and a level raises them in
    turn, the first one first (`upgradeTier`), four steps each. `droneStats`
    is the one place that says what a drone of a kind is at a level, and it
    is what `drones.ts` (range, rate, damage, flak, focus, blast),
    `projectiles.ts` (a flak shot bursts among drones), `bubbles.ts` (hit cap,
    time down, radius), `upkeep.ts` (reach, share under fire, second beam),
    `fronts.ts` (speed, afterburner), `digging.ts`, `mining.ts` and
    `carrier.ts` (hold, speed, digging) read. The client reads the same for
    its cards and drawing.
  - *Change.* `rebuildHulls` works out `Hull.fleet` each tick, and
    `syncFleets` right after it sets `Player.fleet` where that differs, refits
    the ship's drones (`fitDrone`, which never kills one) and sends a
    `fleet-level` event to everyone. That one path covers a core finished,
    raised, broken and recycled. Death clears it without a word. New drones
    and ones claimed from a wreck are fitted to their ship's level.
  - *Research time.* A core takes `CORE_RESEARCH_SECONDS` (30) to be repaired
    and as long for each level: dropping a broken core on sets
    `Module.upgradesAt`, and `advanceConstruction` raises it then. Break the
    core first and the level is lost.
  - *Bosses.* A Dreadnought's and a named boss's sub cores are typed, Fury and
    Bastion in turn (`BOSS_CORES` in `pirates.ts`), so its drones fly upgraded
    until those are broken. Pirates get nothing else from them (`guns.ts`,
    `damage.ts`).
  - *On screen.* `fleet-notes.ts` has the words. A drone card wears its level
    in its core's color and lists the three upgrades; the core panel says
    which drones a type raises and to what; drones wear marks across the tail
    (a bar for three levels, a dot for each over).
- **Upgrades** (`shared/src/modules.ts`): `upgrade-module` pays `upgradePrice`
  (`upgradeCost` in gold, and the part's ore if it takes one)
  and sets `Module.upgradesAt`; `advanceConstruction` raises the level then.
  `modulePower` scales damage, healing, launches and thrust, `moduleMaxHp` the HP
  (armor by the full power curve).
  `moduleWorth` counts upgrades in refunds, salvage, repairs and ship worth. Sub
  cores use the same `level` field but take broken cores, not minerals.
- **Shield generators**: `runShieldGenerators` fills parts within `SHIELD_REACH`
  unless the ship is under fire (`underFireUntil`, as for healing).
- **Repairs** go through `mend` in `upkeep.ts`, which charges a pilot
  `repairCost` for modules. Fractions wait in `SimContext.repairDebt`. What
  can be paid for is in `repairs.ts`: a ship without an engine keeps back the
  price of one, and repair drones skip what can't be paid for.
  With nothing hurt they go to building sites (`nearestWork`), where
  `helpBuild` brings `completesAt` or `upgradesAt` nearer every fifth tick.
- **Space jump** (`shared/src/jump.ts`): Space held sends `charge` on each
  input, letting go sends `jump`. 200u to 3200u by charge (0.1 to 2.5 s), at half
  speed meanwhile for a heavy ship, 85% for a light one; 5 to 12 s cooldown by weight. Only the landing spot has to
  be clear, and it slides back along the line until it is.
  - Server and predictor both run `stepJump` per input. Progress is stored as
    input sequence numbers (`chargeSeq`, `jumpReadySeq`), so nothing is sent
    while charging or cooling down and replays agree. The server also holds
    both to its own tick count, since clients choose their sequence numbers.
  - Skipped inputs (late packets) still run `stepJump`, or a jump could vanish.
  - The landing can be far outside the streamed area, so `rock-views.ts` also sends
    the rocks around it while a ship charges. Prediction needs them. The pilot
    doesn't get to see them: the view stays on the ship, and once the
    landing is off screen or past `JUMP_SIGHT` (900u) the marker and the minimap
    only show the heading.
  - `jumpLanding` tries many spots, so it only asks `hullFitter` whether the hull
    fits. Solving the push-out at each spot stalled the server for up to 0.4 s.
  - Clients tell a jump from flight by `jumpCount` and restart interpolation.
  - Enemy drones near the landing are thrown back and can't steer for 0.4 s.
  - A landing inside another ship is a crash (`jumpCrash` in `server/src/crashes.ts`):
    such ships are left out of the landing obstacles (`crashesInto`), and every
    pair of parts that meet on the way in, in the order they meet, trades HP.
    A reactor counts for `JUMP_CRASH_CORE_TOUGHNESS` times its HP and loses at most
    `JUMP_CRASH_CORE_MOST` of its full HP to one crash.
    A pirate only crashes into the ship it is out to ram (`SimContext.rams`).
    The client predicts the landing with rocks alone, so nothing changes there;
    it only colors the marker (`landsInShip` in `game.ts`).
- **Derelict** (`shared/derelict.ts` has the plan, `server/src/derelict.ts` runs
  it): a `Player` with an id starting `derelict:`, nobody at the controls, no
  player slot, and about 200 ordinary modules at half HP. `makeWreck` fixes it in
  place and lets drones fly over it.
  - It is only shot at on orders (`atPeace`). When the ordered part is gone the
    order moves to the nearest one (`keepOrders`).
  - It never leaves by itself. The next one comes 100 s after its core breaks.
  - Lost parts go to `SimContext.lostParts`. `Derelict.update` turns them into
    chunks: what the schema still calls `Asteroid`. Ships fly over them and
    can't mine them themselves. Parts cut off from the core count too
    (`severedModules`: core reach doesn't apply to it).
  - One pirate goes there with four miners (`pickClaimant` in `pirates.ts`).
    It leaves 60% of the parts, and the core, for the pilots.
  - It is usually outside everyone's view, so clients follow it by `derelict`
    events.
- **Spawn safety**: ships spawn at the most open of several random points
  near an ally, or else about `SPAWN_NEAR_PILOTS` from another pilot (the center
  when there is nobody), with 20 s of damage immunity for the whole hull (shown
  as a pulsing alpha).
- **Wreckage**: a dead ship drops a square sized by its value: its minerals
  plus half its modules' cost, with its drones orbiting. Touch to claim.
  Expires after 30 s. Respawning waits for the button.

## Events, emotes, alerts

A transient event channel rides alongside the schema (Colyseus messages,
not synced state) for one-shot signals:

- **The frame** (`hud/theme.css`): a ruled grid of black cells divided by 1px
  lines, square corners, no shadows. A bar along the top (`StatsPanel`, with the
  pilot strip as its lower rule), one along the bottom (`BuildHud`), the map in the
  corner, and everything else hangs off those. `--top-bar-h`, `--bottom-bar-h` and
  `--minimap-size` are what the parts measure from. The arena still fills the
  window behind them. Titles are in Oxanium, the rest in a monospace.
- **Layers, bottom to top** (`render/renderer.ts`): ship trails; rocks, wrecks
  and ships; drone flames; drones; shielders' bubbles; names and bars; sparks,
  shots and smoke. A drone and its flame are both above every ship, so neither
  shows without the other.
- **Kill toasts** stack top-center for everyone in earshot: name vs
  name, dimmed for environmental kills.
- **Emotes**: right-click hold opens a 9-wedge radial menu (greet,
  help, attack, truce, thanks, love, laugh, cry, rip). Drag-release
  fires; tap-without-drag cancels. Server rate-limits to 1/sec/player,
  enum-validates, and broadcasts an `EmoteEvent` that renders both as
  a top-center toast AND a world-space bubble that pops above the
  sender's ship and floats up over ~2s.
- **Module bounties** go privately to the player who destroyed the module.

## Alliances

Every ship stays a team of its own (`teamOf`), and an alliance is a shared id in
`Player.alliance`, copied to the leaderboard so everybody can see it.
`Alliances` (`server/src/alliances.ts`) handles the messages and writes it.

- `areAllies` says who helps whom, `isSpared` who can't hurt whom: allies, and
  former ones while a truce holds (`Player.truces`, server-only). `mayAttack`
  asks `isSpared` first, so no order gets around it.
- The grid skips whole cells of other teams, so anything that helps allies scans
  once per ship (`forEachFriendInRadius`, `nearestWork`).
- Allies are mostly out of view: the room sends an `ally-where` event with
  their position and core health three times a second.
- On screen, invitations and news of the alliance go in `hud/TeamBanner.svelte`
  under the top bar and not in the feed (`hud.invites`, `hud.teamNote`, set in
  `allies.ts`): they were easy to miss there. An invitation is said again at
  half time, the asking pilot's row pulses, and their ship gives off rings.

## Pirates

A pirate is an ordinary `Player` in the state whose id starts with
`pirate:`. The room asks `Pirates.update()` to fly them right before each
simulation step, and it does so by queueing the same inputs a client sends,
so damage, break-off, salvage and drones need no special cases. Their hulls
are bought from a budget matched to a pilot's own ship (`designPirate`).

`steer` picks their course: it weighs a ring of headings by where they want
to go, where they are already going, and what is in the way, then turns at a
limited rate. Summing pushes away from rocks instead made them flip back and
forth. From Raider rank up they jump, under the same rules as pilots.

They are neutral until hurt. `grudges.ts` keeps who each one is angry at for
25 s after the last hit, and `mayAttack` is the one test every gun, drone and
blast goes through. It lets a pilot's own go at a neutral ship only when it is
their `focusTargetId`. A pirate uses its `focusTargetId` to aim at one part of
its prey, and rams when `disarmed`.

They use up player slots, because every ship needs an owner bit in physics.
One slot always stays open, and a joining pilot evicts a pirate if the room
is full. The leaderboard panel leaves them out. `BOSS_TIERS` has the four
Dreadnoughts, and `bossTier` picks one: at most a tier per pilot, the highest
likeliest. It flies `BOSS_DRONES` times the drones of its drawing, and its
parts and core take `BOSS_PART_HP` and `BOSS_CORE_HP` times a pilot's, which
together make it about twice the fight. Cores past its first are in `SimContext.extraCores`, and
`scatterCores` leaves them round the wreck for 75 s. It is mostly
outside everyone's view, so its position reaches the minimap as a `boss`
event every couple of seconds. Start the server with `PIRATES=0` to turn
them all off.

### The threat level

`ArenaState.threat` goes up by one when a boss is sunk and down when a pilot
loses a ship worth `THREAT_LOSS_WORTH` (`Threat` in `threat.ts`, which also has
the curves: budgets, pack sizes, how many roam, how tough a boss is). What comes
from which level is in `shared/threat.ts`, because the client announces it.

- A Scout (`SCOUT`, `runErrand`) comes for a pilot worth `RAID_WORTH` from threat 4.
  It circles until it has seen enough, shot at or not, then leaves slower than
  it came. If it gets out of sight, `intel` holds what beats that ship
  (`counterTo`), and the next pack set to hunt it has that style as its leader and
  every other mate.
- Turret ships carry their guns on one side (`Style.broadside`) and circle
  with it toward their prey; `steer` also leans to whichever heading has more turrets
  in view (`turretView`). Cannon ships slow down inside their reach with the bow
  on their prey before they break off.
- A pack (`Pirates.band`) shares an `alliance`, so its ships don't hurt each other
  and one's grudge is everyone's. One whose `raid` is set attacks unprovoked.
- A Warden sets `Player.ward` on the rest of its pack within `WARD_REACH`, and
  `damage` lets only `WARD_LETS` of a hit through to those.
- `NAMED_BOSSES` come in turn, every `NAMED_EVERY` levels. `strikeWhenDue` goes
  through their `blows` in turn; the Broodmother hatches with every one, and
  takes turns with the barrage and the beam. While it is under attack it also
  provokes every pirate within `CALL_RANGE` on its attackers (`callForHelp`).
  With half its parts or core gone a boss is `furious`: less time between blows, and
  its `fury` list instead of `blows`. Beams and barrages go through `armStrike`, which sends a
  `strike` event at once and does the damage when the fuse is up, so what the
  client draws is what will hit. A strike takes at most `STRIKE_CORE_MOST` of a core.
- Pirates look ahead along several lanes for rock (`rockAhead`), and stay out of tunnels.

## The record of play

With `TELEMETRY_DIR` set the server appends a JSON line per event to
`<dir>/<day>.jsonl` (`telemetry.ts`; three weeks kept, 64 MB a day at most).
Without it nothing is written. The kinds:

| kind | when | what |
|---|---|---|
| `room`, `join`, `leave` | as they happen | who, and on leaving how long they stayed and what they had |
| `server` | every minute | tick time (middle, p99, longest), how much is in the arena, memory |
| `client-hello` | on joining | browser, screen, touch or mouse |
| `pirate` | a pirate is sunk or leaves | its style, budget and threat level, whether a Scout's report picked it, seconds alive and in a fight (`PirateCareer`) |
| `slow-tick` | a tick over 30 ms, or begun that late | which parts of it took how long (`Laps`); one every 2 s at most |
| `client-perf` | every 15 s of play | fps, slow frames, how far the server corrected the predicted ship, late snapshots (`Reporter`, client `telemetry.ts`) |
| `client-error` | as they happen, five a visit | what threw and where |
| `kill`, `core-used` | as they happen | |
| `contact` | when two ships part, every 30 s, or as the arena closes | how long they touched, and for each: turns held back, changes of turn direction (past a degree), the worst jolt, the biggest turn right after one was held, jumps made. A jump, and ticks the pair went unsampled, don't count as a jolt |
| `jump` | a ship jumps | who, how far, whether it landed in another ship |
| `contact-trace` | a ship shakes, or a pilot presses F2 | both hulls and every tick of the last five seconds: position, rotation, the rotation asked for, the shove, the steering target |
| `threat` | the threat level moves | from what to what, and how many pilots |
| `mark` | a pilot presses F2 | who, where, and how their client was running |

`ContactProbe` is fed by `separateShips` through `SimContext.probe`. A client
is heard at most twelve times a minute and only flat numbers and short
strings are kept (`cleanReport`). `scripts/telemetry.mjs` copies the files
down (`pull`) and sums up a day (`report`); `trace <n>` writes one trace out
to fly again in a test.

The suggestion box writes to `<dir>/suggestions.jsonl` next to them, which is
kept for good. `pull` brings it along and `suggestions` prints it. Without
`TELEMETRY_DIR` players are told that theirs didn't go through.
