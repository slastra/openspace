# openspace

Multiplayer top-down space arena: build a ship out of modules, launch drones from it, mine asteroids and fight other players.

![Two allied ships fight the Broodmother, a named boss, while its bombs count down inside red rings](docs/screenshots/boss-fight.webp)

Live: <https://space.lastra.us>

| | |
| --- | --- |
| ![A ship with a Fury core about to be placed: its circle lights up the two guns it would speed up](docs/screenshots/building.webp) | ![Miners cutting two asteroids and flying back to the ship with full holds](docs/screenshots/mining.webp) |
| **Build.** A core lights up the parts it would help before you place it. | **Mine.** Drones cut rocks and haul the minerals home. |
| ![A big ship and its drones taking a huge dead ship apart](docs/screenshots/derelict.webp) | ![The start screen, with the pilot's name and the basic controls](docs/screenshots/join.webp) |
| **Salvage.** A derelict comes apart piece by piece, and others want it too. | **Launch.** Pick a name and go, nothing to install. |

Server-authoritative physics via Rapier2D, geometric Pixi.js
rendering, Colyseus state sync, Svelte 5 HUD.

## Usage

| Key | Action |
| --- | --- |
| Mouse | Steer toward cursor |
| **Left-click** | Focus a target: attack drones go after the picked enemy, miners the spot on the rock you picked, tunneling if they have to, within 900u of your ship. Click empty space to clear. |
| **Space** (hold) | Charge a space jump toward the cursor and call your drones in. Release to jump |
| **A / S / D / F / G / H** | Buy a rammer / miner / gunner / laser / repair / shielder drone |
| **Shift + A / S / D / F / G / H** | Scrap one of those drones for up to half its cost, a grounded or hurt one first. Works without Shift in recycle mode. Captured ones pay nothing |
| **Q / W / E / R / T / Y / U / O / P** | Toggle hull / armor / turret / bay / medbay / engine / cannon / shield generator / saw placement (click a cell next to your ship, or drag across several; anything but hull also goes straight onto a hull piece and replaces it) |
| **V** | Turn a cannon or saw: the one you are placing, or click those you have |
| **X** | Recycle mode: click a module for a partial refund (full refund while it's still being built) |
| **J / K** | Join the pilot who asks to team up, or decline |
| **Esc** or **Right-click tap** | Cancel placement / recycle mode |
| **Right-click hold + drag** | Open radial emote menu, drag to a wedge to send |
| **F1** | Debug overlay (hitboxes, target lines, prediction divergence) |
| **F2** | Mark the moment: something looked wrong, save the last few seconds for a look |

You start as a bare core with 20 minerals. Buy a couple of miners, park
near a rock with ore showing, and spend what they bring in on modules and drones.

- **Your ship is what you build.** Modules go on a grid, up to 3
  cells from the core. Drag to lay several at once. Each takes a few seconds
  to build, and weight slows your flight and turning.
- **Cores are won.** Kill the Dreadnought, or a pilot who has put at least 60
  minerals into their ship, or break a derelict's core, and pick a broken core
  out of the wreck. You carry
  one at a time. Repair it for 40 minerals into the type you want (1 to 4) and
  place it, drop it onto a core you have to upgrade that (I, free, up to level
  3), or use it up to heal 600 HP (C).
- **Four types of core.** Bastion: modules in its circle take 10 / 15 / 20% less
  damage by level. Fury: guns in its circle fire that much faster. Rift: the
  whole ship weighs 15 / 25 / 35% less. Harvest: 20 / 35 / 50% more minerals.
  Two of a type don't add up. While you place or upgrade one, its circle and the
  parts it would help light up in its color. A level 2 or 3 core that dies leaves a broken one.
- **A placed core lets your ship grow.** Each opens a new circle to build in, and they
  can be chained, up to four. Lose one and everything only it reached breaks
  off, so overlap them or guard them. Each level widens a core's circle by a cell
  all around, for building and for its bonus.
- **Rocks are made of blocks.** You only ever see the ore in a rock's outermost blocks; what lies behind comes to light as you dig. Big rocks hide most of theirs:
  click one and your miners tunnel in there. Only one miner fits at each open
  block of ore, so a wide seam feeds more of them. Cannons, rammers, strikes and saws
  break rock too, though a blast wastes some of the ore.
- **Rock is cover.** Nothing shoots through it, and your own guns hold their fire
  when it is in the way.
- **Miners haul.** Each fills up with 10 minerals, flies back to a bay or your
  core, and you are paid when it docks. Shoot one down and it drops its load for
  whoever gets there first. More bays send them out again sooner.
- **Upgrade instead of growing.** With any part but hull in hand, click one you
  already have, or drag across several of them. Level 2 costs twice its price and does 1.5 times as much, level
  3 costs five times its price more and does 2.25 times as much. For armor that
  is its HP: 280, 420, then 630, at the same weight. It keeps working meanwhile. Another one is cheaper, if you have the room.
- **Shield generators** put 60 shield on the eight cells around them (90 and 135
  upgraded). It refills for free from 3 seconds after the last hit on the ship, so
  it favors hit and run. Two over the same part don't add up.
- **Repair drones help build.** With nothing to heal, they work on parts being
  built or upgraded. Each adds half the normal pace, so two make it twice as
  fast and four three times. Under fire they help much less.
- **Repairs cost minerals.** Medbays and repair drones charge half of what a
  part is worth to mend it fully, so upgraded parts cost more to keep. The core
  and drones heal free. With no minerals left, repairs stop.
- **Armor blocks shots.** A shot stops at the first module in its way.
  Lose the core and the ship is gone.
- **Engines move your ship.** You start with one, and it carries 16 weight
  before you slow down. Twice the ship needs twice the engines, and past 60
  weight sheer mass slows you however many you have. A ship under 60 is faster
  than normal, up to 125%, so a small one can outrun a giant. A hurt engine
  pushes less. With none left you limp at a quarter speed and can't jump. The
  placement note shows what a module does to your speed.
- **Every part has its own weight.** Hull 1, engine 2, turret 3, armor 4,
  saw 4.5, shield 5, medbay 6, bay 7, cannon 8, and a placed core 15.
- **Cannons are aimed by flying.** They only fire straight out from the side
  they face, but outrange everything a ship can carry.
- **Fly together.** Ask another pilot with the button beside their name in the
  pilot list; up to three ships make an alliance. Allies can't hurt each other,
  repair drones, medbays and shielder drones look after them too (each pilot pays
  for repairs to their own parts), and they split bounties when they are near.
  The map shows where they are. Leaving starts a 10 second truce.
- **Pirates are neutral** until you attack one, by clicking it or flying into
  it. Then it fights back, aims for your guns first, and rams you once it has
  nothing left to shoot. They come sized to your ship, and the bigger ones
  can jump after you. Sink one and its wreck is yours, drones included. Every
  minute or two a Dreadnought arrives and is marked on everyone's map. It comes
  in four tiers, each bigger than the last, with its parts upgraded further and one more core. A lone
  pilot meets tier 1, two can meet tier 2, and four or more can meet tier 4.
  Its parts take a third more than yours do and its core twice as much, so bring
  about 2,000 minerals of ship to a tier 1 alone.
- **The threat level is everyone's score.** It starts at 1 and goes up with every
  Dreadnought or named boss you sink. Pirates get bigger and arrive faster with
  it. From threat 3 they fly in packs, and some packs come hunting for the
  pilots with the most to lose. From 4 Ambushers jump at you from out of sight
  and start sawing. Scouts come too, small and unarmed, to look your ship over.
  Sink one within a few seconds and that is the end of it. If it gets away, the next pack
  is built to beat your ship: saws against a swarm of drones, drones against
  anything else. From 5 a Warden flies behind its pack and shields it, and
  the others hardly take a scratch until it is gone. Losing a real ship lowers
  the threat, and it starts over once the arena is empty. Your best is kept
  in your browser.
- **Every third level a named boss comes instead**, tougher each time around.
  The Sunlance fires a beam along the strip it lights up first. The Hailmaker
  drops blasts around you, each inside a ring that shows how long you have. The
  Broodmother hatches more drones for as long as you let it live, and has the
  weapons of both the others. Attack it and every pirate nearby comes for you.
  Half destroyed, any of them turns furious and strikes faster, and the Broodmother
  uses everything at once.
- **The arena is big**, about 70,000 across. The map shows the part around you, with
  far marks held at its border and all of the arena in the corner. New pilots
  start a jump or two from somebody else, or near an ally.
- **A derelict drifts in now and then**, a huge dead ship marked on everyone's
  map, with about 1,000 minerals aboard. Click it and your guns take it apart
  piece by piece. What breaks off is salvage that only miners can carry home,
  and it belongs to whoever gets it first. Break its armored core and the rest
  goes up at once, leaving a broken core for whoever gets there first. Ships fly
  over the debris. It stays until somebody breaks that core, and only then does
  another drift in. A pirate usually takes some of it too, but
  leaves the better part.
- **Shielders carry a bubble.** Each one holds a dome close against the side of
  your ship that is being shot at, and the dome takes the hits on everything of
  yours inside it: 120 damage, then it bursts and is back 7 seconds later. Left
  alone for 3 seconds it fills up again. Bubbles over the same spot share the
  hits, so more of them last longer, and they spread around the ship as you add
  them. Beams and shots stop at the dome, where you can see it take them. A ship
  that rams you or jumps into you is not stopped, and neither is a saw.
- **Turrets fire over your own ship**, but not over armor or other guns. Wall one
  in and it is safe but blind on that side. Placing one shows what it can hit.
  Turret shots burst among drones, so a few turrets can thin out a swarm.
- **Cannons need a clear path**, past everything but a shield generator. They can
  face any side of the ship: press V while placing one, or V and click one you have.
  Turning it makes it load again.
- **Saws are for getting close.** A saw holds a blade out of one side of the
  ship. It cuts the enemy part you press it against three times as fast as a
  turret shoots, and shreds every drone that flies into it. It needs the cell in
  front of it empty, and turns with V like a cannon. Flying a saw into
  something doesn't hurt it, so a bow of saws cuts its way into a bigger ship, or
  into the derelict, which it cuts without being ordered to. A jump crash still
  trades its HP like any other part's.
- **Being far ahead has a price.** A ship worth 600 minerals and half again as
  much as any outside its alliance gets a bounty. Everyone's map shows where it was
  every few seconds, and whoever destroys it collects: 100 minerals, and 40
  more for each minute it has led, up to 400. Its allies can't collect. After a while a pirate comes for it
  too.
- **Ramming works.** Damage goes by speed, and the lighter ship takes more of
  it. An armored bow takes half and hits harder. Scraping past is harmless.
- **Sections break off.** Destroy a connector and everything beyond it
  drifts away, leaving salvage worth half its cost.
- **Drones live inside.** They launch when there's something to shoot,
  mine or fix, and come home to heal. Every piece of hull makes room for
  more of them (3 supply), and every bay gets them out faster.
- **Cores blow up.** A ship's core goes off a second after the ship does, and
  hurts every enemy inside the ring. The more the ship was worth the wider it
  reaches, and the bigger you are next to it the more you lose: up to 90% of
  everything's HP right beside it, or about a quarter if you are the small one. Finish off a ship from a distance, or jump. A placed core bursts too,
  smaller and with no warning. Allies are safe.
- **Jump out of trouble, or into it.** The longer you charge, the farther
  you go. A short jump shows where you'll land; a long one only shows the
  way. Drones aboard come along, any still out are left behind, and
  enemy drones where you land are thrown back. Heavy ships take longer to
  recharge.
- **Land a jump inside an enemy and you crash into it.** The landing outline
  turns amber when you would. Your ship plows in from the side it came from,
  and each of your parts trades HP with every part it meets: the weaker one is
  destroyed, the stronger keeps the difference. Armor up front goes a long way.
  A reactor holds out as if it had five times its HP, and one crash takes at
  most two fifths of it, so a jump guts a ship without ending a healthy one.
  The reactor of the ship that jumped gets no such help, so a bare core gains
  little by throwing itself in. Allies
  and freshly spawned ships can't be landed on. A pirate with no guns left
  does this to you.
- **The edge of the arena is deadly.** Whatever touches the red line is
  destroyed: a drone, a part, or the whole ship if it is the core. You are
  warned once as you come near, and what you lose there lands a little way in,
  where it can be fetched.
- **Death** leaves a wreck with your minerals, half your modules' value and
  your drones. The first player to touch it within 30s takes everything.
  You respawn as a bare core with 20s of spawn protection.

## Known landmines

- **Schema definitions**: synced types are `schema({...})` values with
  a same-named `SchemaType` alias (`shared/src/schema.ts`), every field
  with an explicit `.default()`. Server-only fields use `.noSync()`.
- **DPR drift**: camera math uses `app.canvas.getBoundingClientRect()`,
  not `renderer.width / resolution` (Firefox disagrees).
- **Server time is the simulation clock**: `state.serverTime` advances by
  exactly `TICK_MS` per tick, and the room sends one patch per tick from
  `update()`. Don't stamp it with wall time: physics steps a fixed dt, so
  wall-clock stamps turn timer jitter into visible speed changes in client
  interpolation. The room runs its own tick loop (`runLoop`) rather than
  `setFixedTimestep`, whose 33 ms interval sent snapshots in uneven pairs.
- **Keep per-frame redraws out of the units layer**: units live in their
  own Pixi render group (`renderer.units`). Anything that adds, removes or
  redraws a Graphics there every frame makes Pixi re-batch the whole swarm
  every frame; trails, effects and overlays belong in other layers.
- **Rapier init is async**: cached at process scope, shared across
  rooms.
- **Body cleanup is mandatory**: `removeRigidBody` on every destroy,
  `world.free()` on room dispose. WASM heap leaks otherwise.
- **Owner-bit count is hard-capped** at `MAX_PLAYERS_PER_ROOM = 15`.
  The collision-group mask is derived from this; raising the cap past
  16 requires switching the bit packing strategy (Rapier groups are
  16+16 bits).
- **A module shares its ship's body**: `BodyRef.body` of a module is the
  whole ship. Removing one takes out its collider only; removing the body
  deletes the ship.
- **Hull contact lives in shared code**: Rapier doesn't push ships out of
  rocks. Server and client both call `resolveHull`, because solver
  push-out left prediction as much as 20u off on a turning hull.

## How it works

The server runs the whole simulation in Rapier and syncs it to clients
through Colyseus; each client only sees entities near its ship. The
client predicts its own ship with the shared `stepPlayer` and
interpolates everything else. Modules send only their grid cell and their
place in the world follows from the ship's pose, so a moving hull costs no
extra bandwidth.
[docs/architecture.md](docs/architecture.md) has the package layout and
the authority, combat and event details.

## Development

```bash
pnpm install
pnpm dev
```

Open <http://localhost:5173> in two browser tabs, pick a name, fly with
the cursor.

| Command | Effect |
| --- | --- |
| `pnpm dev` | Server (2567) + client (5173) with hot reload, in dev sandbox mode (`DEV_SANDBOX=1`: joins start with 100k credits and a 2000 supply cap) |
| `pnpm typecheck` | Strict TS across all packages (incl. svelte-check) |
| `pnpm lint` | ESLint over the repo |
| `pnpm test` | Vitest: shared helpers and server simulation |
| `pnpm --filter @openspace/server loadtest` | 14 bots that build hulls and buy drones, against a running server |
| `bun --conditions=source scripts/bench.ts` (in `packages/server`) | The same big battle every time: what each part of a tick costs, and a fingerprint that only changes if the game plays differently |
| `pnpm build` | Production builds (shared, then server, then client) |

[docs/extending.md](docs/extending.md) covers adding a drone or module kind.
