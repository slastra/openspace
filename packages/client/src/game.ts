import {
  EmoteKind,
  CellProblem,
  CircleObstacle,
  HullCell,
  MODULE_CELL,
  MODULE_RADIUS,
  JUMP_CRASH_WIDTH,
  PLAYER_CONTACT_RADIUS,
  cellProblem,
  hullUnder,
  coreBonus,
  moduleLevel,
  modulePower,
  SHIELD_REACH,
  moduleWorth,
  upgradeCost,
  withBuilt,
  cellToWorld,
  type HullPart,
  inReach,
  liveCores,
  looseModules,
  moduleName,
  CORE_TYPES,
  CORE_TYPE_META,
  CORE_HEAL,
  subCoreReach,
  type CoreType,
  isCoreType,
  MAX_CORE_LEVEL,
  MAX_SUB_CORES,
  moduleRecycleRefund,
  firstCellHit,
  AOI_RADIUS_U,
  salvageValue,
  worldToCell,
  MODULE_KIND_META,
  UNIT_SPAWN_COOLDOWN_MS,
  ModuleKindName,
  UNIT_KIND_META,
  hullRadius,
  hullWeight,
  hullDragFactor,
  LIMP_WEIGHT,
  type MassPart,
  jumpCooldownTicks,
  isGun,
  isFixedGun,
  isSaw,
  gunHeading,
  SAW_OFFSET,
  FACINGS,
  type AllyNewsEvent,
  type CoreBlastEvent,
  type AllyWhereEvent,
  type DerelictEvent,
  type WantedEvent,
  INVITE_MS,
  MAX_ALLIANCE,
  TRUCE_MS,
  lerp,
  isDerelict,
  isPirate,
  openField,
  openShare,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "@openspace/shared";
import { Renderer } from "./render/renderer.js";
import { InputState } from "./input.js";
import { NetClient } from "./net/client.js";
import { LocalPlayer, RemotePlayer, spawnInvulnAlpha } from "./entities/players.js";
import { Unit, renderUnits } from "./entities/units.js";
import { InterpolationDelay } from "./interpolation.js";
import { Asteroid, tickAsteroids } from "./entities/asteroids.js";
import { Projectile, renderProjectiles } from "./entities/projectiles.js";
import { Hulls, Module } from "./entities/modules.js";
import { Wreckage, tickWreckages } from "./entities/wreckages.js";
import { resolveRenderedPosition } from "./entities/lookup.js";
import { type BuildDrag, createBuildDrag } from "./build-drag.js";
import { createPlacementGhost } from "./render/modules.js";
import { EffectManager } from "./effects/manager.js";
import { createRespawnPulse } from "./effects/respawn.js";
import { createBeam } from "./effects/beam.js";
import { createJumpEffect } from "./effects/jump.js";
import { createHaul } from "./effects/haul.js";
import { type PilotState, type Tip, type TipStorage, Tips } from "./onboarding.js";
import { createCrashEffect } from "./effects/crash.js";
import type { PlayerSnapshot } from "./net/client.js";
import type { MovingShip } from "./prediction.js";
import { JUMP_SIGHT, createJumpMarker } from "./render/jump-marker.js";
import { createDelayedBlast, createDriftingModule } from "./effects/hull-breakup.js";
import { createBulletPop } from "./effects/bullet-pop.js";
import { createEmoteBubble } from "./effects/emote-bubble.js";
import { createCoreBlast, createCoreFuse, createExplosion } from "./effects/explosion.js";
import { createBoardingTally, type BoardingTally } from "./effects/boarding-tally.js";
import { createCreditPopup } from "./effects/credit-popup.js";
import { createTargetCrosshair, type TargetCrosshair } from "./effects/target-crosshair.js";
import { lighten, parseHexColor, shieldTint } from "./render/colors.js";
import { CORE_COLOR, INK, VAGUE } from "./render/palette.js";
import { type NotePart, coreCovers, coreEffect, coreNote } from "./core-notes.js";
import { pollBuildInfo } from "./net/build-info-poll.js";
import { isTouch } from "./hud/device.js";
import { sfx } from "./audio.js";
import { BUILD_INFO } from "@openspace/shared";
import { DebugOverlay } from "./debug/overlay.js";
import { HealTetherLayer } from "./render/heal-tether.js";
import { MiningParticleLayer } from "./render/mining-particles.js";
import { Minimap } from "./render/minimap.js";
import { DERELICT_REACH, DerelictSign, derelictStatus } from "./render/derelict.js";
import { Threats } from "./render/threats.js";
import { hud, SCORE_PER_KILL, type CoreUses, type BlockReason, type LeaderboardEntry, type AllyPointer, type DebugMetrics, type DerelictPointer, type WreckPointer, type RunSummary } from "./hud/hudState.svelte.js";

export interface GameDeps {
  renderer: Renderer;
  input: InputState;
  net: NetClient;
}

/** Size of the pop as a ship breaks up, before its core goes. */
const SHIP_POP = 70;
/** How far off a blast still shakes the view. */
const RUMBLE_REACH = 900;
/** A ship this near to a wreck that goes (from its hull) is who took it. */
const CLAIM_REACH = 90;

/** Share of its HP below which the pilot's core counts as about to go. */
const LOW_CORE = 0.35;

/**
 * Wires the running game together: spawns entities from net events, runs
 * the per-frame loop (predict local → send → interpolate remote → render
 * units → effects → camera → HUD).
 *
 * All gameplay (targeting, ramming, damage, respawn, kind-specific behavior)
 * is server-authoritative. The client just renders interpolated/predicted
 * snapshots, dispatches input, and emits transient FX on death/respawn.
 */
export function startGame({ renderer, input, net }: GameDeps) {
  const remotes = new Map<string, RemotePlayer>();
  const units = new Map<string, Unit>();
  const asteroids = new Map<string, Asteroid>();
  const projectiles = new Map<string, Projectile>();
  const modules = new Map<string, Module>();
  /** The same modules, grouped into ships. */
  const hulls = new Hulls(renderer);
  /** Modules still under construction; ticked each frame for their bar. */
  const unfinished = new Set<Module>();
  const wreckages = new Map<string, Wreckage>();
  let local: LocalPlayer | null = null;
  /** Active build mode: module kind name to place on next click, or null. */
  let placing: ModuleKindName | null = null;
  /** True while the player is in recycle mode (X). Click an owned module
   *  to reclaim it for a partial refund. Esc / right-click cancels. */
  let recycling = false;
  /** What the core being placed is repaired into. Set while `placing` one. */
  let coreType: CoreType = "bastion";
  /** What the core panel was last told. */
  let lastCoreKey = "null";
  /** Picking which sub core to drop the broken one aboard onto. */
  let upgrading = false;
  /** Turning cannons (V): each click on one points it to the next side. */
  let turning = false;
  /** Where the next cannon placed will point (gunHeading). */
  let facing = 0;
  /** Modules being laid by holding the button down (see build-drag.ts). */
  let drag: BuildDrag | null = null;
  /** Asked of the server and not on the ship yet. They count as built for the
   *  next placement, which is why each has a time to give up on it. */
  const ordered: (HullPart & { until: number })[] = [];

  // Modules owned by kind, kept up to date as they come and go.
  const localModuleCounts: Record<string, number> = {};

  // Local crosshair state: the most-recent focusTargetId we've rendered
  // for, and the active crosshair effect tracking it. Updated only when
  // server snapshots report a new focusTargetId, so we don't churn one
  // effect per frame.
  let lastFocusId = "";
  let focusCrosshair: TargetCrosshair | null = null;
  let boarding: BoardingTally | null = null;
  /** Crosshair half-extent when the focused entity isn't currently
   *  visible (out of AOI). Sized for "small ship" so the ring still
   *  reads as a target marker until the real radius comes back. */
  const FOCUS_FALLBACK_RADIUS = 24;

  // Effects layer lives in world space (above the entities) so explosions
  // and spawn pulses pan with the camera.
  const effects = new EffectManager(renderer.world);
  const { fx } = renderer;
  // Impact sparks + tick sound for anything taking damage, capped per
  // frame so a 200-drone brawl stays readable (and cheap).
  const MAX_SPARKS_PER_FRAME = 10;
  let sparksThisFrame = 0;
  const hitFeedback = (x: number, y: number, color: string) => {
    if (sparksThisFrame >= MAX_SPARKS_PER_FRAME) return;
    sparksThisFrame++;
    // The struck part lights up for an instant.
    const tint = parseHexColor(color);
    fx.emit({ x, y, life: 0.1, size: 19, endSize: 13, color: lighten(tint, 0.6), alpha: 0.75 });
    fx.sparks(x, y, 4, lighten(tint, 0.4), 170);
    sfx.play("hit", { x, y, volume: 0.5 });
  };
  const healTethers = new HealTetherLayer(fx);
  const miningParticles = new MiningParticleLayer(fx);
  const run = createRun();
  const threats = new Threats(renderer.app);
  /** Whether the pilot has been told what to do with this derelict. */
  let toldToShoot = false;
  const derelictSign = new DerelictSign(renderer.entities);
  const minimap = new Minimap(renderer.app);
  // Placement ghost lives in world space; visibility tracks `placing` state.
  const placementGhost = createPlacementGhost();
  placementGhost.container.visible = false;
  renderer.world.addChild(placementGhost.container);
  // Debug overlay sits on top of effects; F1 toggles it.
  const debug = new DebugOverlay(renderer.world);

  // Track an estimate of (clientNow - serverNow) so we can timestamp samples
  // and render in the same clock domain. Both directions are smoothed so a
  // single jittery sample doesn't snap the world relative to the camera-
  // followed local ship: attack at ~10%/sample (catches up to a sustained
  // change in ~5 samples / 250ms), decay at ~1%/sample. Late samples that
  // briefly fall behind the buffer are absorbed by capped extrapolation in
  // RemoteInterpolator. The older "forever min" approach pinned to the
  // lowest-RTT sample seen and froze entities whenever transit exceeded it.
  let serverOffset: number | null = null;
  // Diagnostic side-tables for the F1 debug panel. Cheap rolling windows;
  // sized for ~2s of history at the relevant rate.
  const offsetSamples: number[] = [];
  const frameDtSamples: number[] = [];
  const snapshotIntervals: number[] = [];
  const snapshotArrivalTimes: number[] = [];
  let lastSeenServerTime = 0;
  const interpDelay = new InterpolationDelay();
  const updateOffset = (snapServerTime: number) => {
    // Colyseus delivers each changed entity in a snapshot through its own
    // callback, so this runs once per entity with the same `now` and
    // `snapServerTime`. Filter to one sample per distinct snapshot: running
    // the EMA per entity compounds the gain (1 - 0.9^K for K changed
    // entities), so with a big swarm the offset tracked raw packet jitter
    // and every interpolated entity wobbled against the predicted ship.
    if (snapServerTime === lastSeenServerTime) return;
    const now = performance.now();
    const offset = now - snapServerTime;
    if (serverOffset === null) {
      serverOffset = offset;
    } else {
      interpDelay.observe(offset - serverOffset);
      if (offset > serverOffset) {
        serverOffset = serverOffset * 0.9 + offset * 0.1;
      } else {
        serverOffset = serverOffset * 0.99 + offset * 0.01;
      }
    }
    if (lastSeenServerTime !== 0) {
      pushBounded(snapshotIntervals, snapServerTime - lastSeenServerTime, 60);
    }
    lastSeenServerTime = snapServerTime;
    pushBounded(snapshotArrivalTimes, now, 60);
    pushBounded(offsetSamples, offset, 60);
  };

  // Hold-to-spawn: bindings checked per frame in the ticker. Tapping fires
  // immediately (first frame the key goes down); holding repeats at the
  // server cooldown cadence so the message rate matches what the server
  // will accept — no point firing 60Hz worth of message just to be dropped.
  const SPAWN_BINDINGS: ReadonlyArray<readonly [string, string]> = [
    ["KeyA", "rammer"],
    ["KeyS", "miner"],
    ["KeyD", "gunner"],
    ["KeyF", "laser"],
    ["KeyG", "repair"],
    ["KeyH", "shielder"],
  ];
  /** Keys whose current press scrapped a drone, so holding them buys none. */
  const scrapKeys = new Set<string>();
  // Shift and its key scraps one, and so does the key alone while recycling.
  for (const [key, kind] of SPAWN_BINDINGS) {
    input.onKeyTap(key, () => {
      scrapKeys.delete(key);
      if (!recycling && !input.isKeyDown("ShiftLeft") && !input.isKeyDown("ShiftRight")) return;
      scrapKeys.add(key);
      if (!local || local.hp <= 0) return;
      if (!hud.unitCounts[kind]) return refuse(`You have no ${kind} drones to scrap.`);
      net.scrapDrone(kind);
    });
  }
  const lastSpawnSentAt = new Map<string, number>();
  /** Spawn keys whose current press has already explained why it's refused. */
  const spawnNoticed = new Set<string>();
  let lastSpawnNoticeAt = -Infinity;
  input.onKeyTap("F1", () => debug.toggle());
  // Hold Space to charge a jump, let go to make it (see shared/jump.ts).
  // Charging also calls the drones in.
  input.onKeyTap("Space", () => {
    if (!local || local.hp <= 0) return;
    cancelModes();
    if (hud.speed.limping) return refuse("No engine to jump with. Build one.");
    local.prediction.pressJump();
  });
  input.onKeyUp("Space", () => local?.prediction.releaseJump());
  // Losing focus lets go of every key, and shouldn't fling the ship. Added
  // after the listener in input.ts, so it has the last word.
  window.addEventListener("blur", () => local?.prediction.cancelJump());
  const BUILD_BINDINGS: ReadonlyArray<readonly [string, ModuleKindName]> = [
    ["KeyQ", "hull"],
    ["KeyW", "armor"],
    ["KeyE", "turret"],
    ["KeyR", "bay"],
    ["KeyT", "medbay"],
    ["KeyY", "engine"],
    ["KeyU", "cannon"],
    ["KeyO", "shield"],
    ["KeyP", "saw"],
  ];
  const refuse = (text: string) => {
    hud.pushFeedEntry({ kind: "notice", text });
    sfx.play("deny");
  };
  for (const [key, kind] of BUILD_BINDINGS) {
    input.onKeyTap(key, () => {
      placing = placing === kind ? null : kind;
      drag = null;
      if (placing) {
        local?.prediction.cancelJump();
        recycling = false;
        upgrading = false;
        turning = false;
      }
      placementGhost.container.visible = placing !== null;
    });
  }
  CORE_TYPES.forEach((type, i) => {
    input.onKeyTap(`Digit${i + 1}`, () => {
      if (!local || local.hp <= 0) return;
      const again = placing === "subcore" && coreType === type;
      cancelModes();
      if (again) return;
      if (!local.hasCore) return refuse(NO_CORE_TEXT);
      if (hud.core?.place === "limit") return refuse("Your ship can't hold more cores. Upgrade one instead.");
      if (hud.core?.place === "credits") return refuse(`Repairing a core takes ${hud.core.short} more minerals.`);
      placing = "subcore";
      coreType = type;
      placementGhost.container.visible = true;
    });
  });
  input.onKeyTap("KeyI", () => {
    if (!local || local.hp <= 0) return;
    const again = upgrading;
    cancelModes();
    if (again) return;
    if (!local.hasCore) return refuse(NO_CORE_TEXT);
    if (!hud.core?.upgradable) {
      return refuse(hud.core?.placed ? "Your cores can't go any higher right now." : "No core to upgrade. Repair this one and place it first.");
    }
    upgrading = true;
  });
  input.onKeyTap("KeyC", () => {
    if (!local || local.hp <= 0) return;
    if (!local.hasCore) return refuse(NO_CORE_TEXT);
    if (!hud.core?.mends) return refuse("Nothing to heal. The core stays aboard.");
    if (placing === "subcore" || upgrading) cancelModes();
    net.useCore();
  });
  input.onKeyTap("KeyX", () => {
    recycling = !recycling;
    upgrading = false;
    turning = false;
    local?.prediction.cancelJump();
    placing = null;
    drag = null;
    placementGhost.container.visible = false;
  });
  input.onKeyTap("KeyV", () => {
    if (!local || local.hp <= 0) return;
    if (placing && isFixedGun(placing)) {
      facing = (facing + 1) % FACINGS;
      return;
    }
    const again = turning;
    cancelModes();
    if (again) return;
    if (!hulls.of(net.sessionId).some((m) => isFixedGun(m.kind))) return refuse("No cannon or saw to turn. Turrets aim by themselves.");
    turning = true;
  });
  const cancelModes = () => {
    placing = null;
    upgrading = false;
    turning = false;
    drag = null;
    placementGhost.container.visible = false;
    recycling = false;
    local?.prediction.cancelJump();
  };
  input.onKeyTap("Escape", cancelModes);
  // Scroll to zoom (clamped to what the server streams; see camera.ts).
  renderer.app.canvas.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      renderer.camera.zoomBy(Math.exp(-ev.deltaY * 0.0015));
    },
    { passive: false },
  );
  input.onPinch((factor) => renderer.camera.zoomBy(factor));
  input.onKeyTap("KeyN", () => {
    sfx.toggle("music");
    hud.sound.music = sfx.level("music");
  });
  input.onKeyTap("KeyM", () => {
    sfx.toggle("fx");
    hud.sound.fx = sfx.level("fx");
  });
  input.onRightClick(cancelModes);
  // Right-button DOWN also opens the radial emote menu at the click
  // point. Cancel + menu-open are non-conflicting: tap with no drag
  // closes the menu silently AND fires cancel; drag-and-release fires
  // an emote AND fires cancel (whatever build mode you were in is
  // cleared either way, which feels right).
  input.onRightDown((x, y) => {
    const rect = renderer.app.canvas.getBoundingClientRect();
    hud.emoteMenu = { x: rect.left + x, y: rect.top + y };
  });

  /** Ships near enough for yours to run into. */
  const solidShips = (): MovingShip[] => {
    const out: MovingShip[] = [];
    if (!local) return out;
    const own = hullRadius(hulls.of(local.id));
    const at = local.pose;
    for (const r of remotes.values()) {
      if (r.hp <= 0) continue;
      const reach = own + hullRadius(hulls.of(r.id)) + CRASH_LOOKOUT;
      if (Math.hypot(r.renderedX - at.x, r.renderedY - at.y) < reach) out.push(r.solid(lastSeenServerTime));
    }
    return out;
  };

  /** Two ships hit each other. Both report it; one report is enough. */
  let lastCrash = "";
  const showCrash = (snap: PlayerSnapshot, own: boolean) => {
    const force = Math.min(1, snap.crashSpeed / CRASH_HARDEST);
    if (own) renderer.camera.shake(5 + 9 * force);
    const key = `${snap.crashX},${snap.crashY},${snap.serverTime}`;
    if (key === lastCrash) return;
    lastCrash = key;
    effects.add(createCrashEffect(fx, snap.crashX, snap.crashY, force));
    sfx.play("crash", { x: snap.crashX, y: snap.crashY, volume: 0.5 + 0.7 * force });
  };

  const jumpMarker = createJumpMarker();
  renderer.entities.addChild(jumpMarker.graphic);
  let jumpWasCooling = false;

  const showJump = (
    from: { x: number; y: number },
    to: { x: number; y: number },
    hull: readonly HullCell[],
    color: string,
  ) => {
    effects.add(createJumpEffect(fx, from, to, hullRadius(hull), color));
    minimap.jumped(from, to, color);
    sfx.play("jump", { x: to.x, y: to.y });
  };

  /** Whether your hull, landing at `spot`, would come down inside a ship it
   *  can crash into (the server's `jumpCrash`). */
  const landsInShip = (ship: LocalPlayer, hull: readonly HullCell[], spot: { x: number; y: number }): boolean => {
    if (ship.invulnerableUntil > lastSeenServerTime) return false;
    const at = { ...spot, rotation: ship.pose.rotation };
    const own = [{ gx: 0, gy: 0 }, ...hull].map((c) => cellToWorld(at, c.gx, c.gy));
    const reach = hullRadius(hull);
    const touch = 2 * MODULE_RADIUS * JUMP_CRASH_WIDTH;
    for (const r of remotes.values()) {
      if (r.hp <= 0 || r.ally || r.invulnerableUntil > lastSeenServerTime || (truces.get(r.id) ?? 0) > performance.now()) continue;
      const theirs = hulls.of(r.id);
      if (Math.hypot(r.pose.x - spot.x, r.pose.y - spot.y) >= reach + hullRadius(theirs)) continue;
      for (const cell of [{ gx: 0, gy: 0 }, ...theirs]) {
        const p = cellToWorld(r.pose, cell.gx, cell.gy);
        if (own.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < touch)) return true;
      }
    }
    return false;
  };

  /** Your own jump's charge, landing marker and cooldown. */
  const showCharge = (ship: LocalPlayer, target: { x: number; y: number }) => {
    const { prediction } = ship;
    const hull = hulls.of(ship.id);
    const weight = hullWeight(hull);
    const limping = weight >= LIMP_WEIGHT;
    if (limping) prediction.cancelJump();
    const percent = Math.round(hullDragFactor(weight) * 100);
    if (percent !== hud.speed.percent || limping !== hud.speed.limping) hud.speed = { percent, limping };
    if (prediction.jumping) {
      const preview = prediction.jumpPreview(target);
      const heading = Math.atan2(target.y - ship.pose.y, target.x - ship.pose.x);
      // The view stays on the ship, so a landing off the screen is out of sight
      // too: from there on the marker only shows the way, and the map the spot
      // it is aimed at.
      const spot = preview.landing;
      const blind = preview.range > JUMP_SIGHT || (spot !== null && !renderer.camera.sees(spot.x, spot.y));
      jumpMarker.show(ship.pose, hull, preview, heading, blind, !blind && spot !== null && landsInShip(ship, hull, spot));
      const landing = blind
        ? {
            x: Math.min(WORLD_WIDTH, Math.max(0, ship.pose.x + Math.cos(heading) * preview.range)),
            y: Math.min(WORLD_HEIGHT, Math.max(0, ship.pose.y + Math.sin(heading) * preview.range)),
          }
        : spot;
      minimap.jump = landing ? { ...landing, ready: preview.ready } : null;
      ship.ship.setCharge(preview.ready ? preview.charge : null);
      sfx.charge(preview.ready ? preview.charge : null);
    } else {
      jumpMarker.hide();
      minimap.jump = null;
      ship.ship.setCharge(null);
      sfx.charge(null);
    }
    const cooling = prediction.jumpCooldown > 0;
    if (jumpWasCooling && !cooling) sfx.play("jumpReady");
    jumpWasCooling = cooling;
    hud.jumpCooldown = Math.min(1, prediction.jumpCooldown / jumpCooldownTicks(weight));
  };

  /** Draw an instant shot. It ends on the first cell of the target's ship in
   *  its way, which is also what the server damaged. */
  function fireBeam(
    from: { x: number; y: number },
    targetId: string,
    range: number,
    color: string,
    volume: number,
    power = 1,
  ): { x: number; y: number } | null {
    const target = resolveRenderedPosition(targetId, local, net.sessionId, remotes, units, modules);
    if (!target) return null;
    const shipId = modules.get(targetId)?.ownerId ?? units.get(targetId)?.ownerId ?? targetId;
    const ship = shipId === net.sessionId ? local : remotes.get(shipId);
    let end = (ship && ship.hp > 0 && firstCellHit(ship.pose, hulls.of(shipId), from, target)) || target;
    // A bubble over the target stops it at the dome, where it shows.
    const stop = bubbleStop(units.values(), shipId, from, end);
    if (stop) {
      end = stop;
      const glare = shieldTint(parseHexColor(stop.color));
      fx.emit({ x: stop.x, y: stop.y, life: 0.22, size: 34, endSize: 14, color: glare, alpha: 0.75 });
      fx.sparks(stop.x, stop.y, 3, glare, 110, stop.out, 1.3);
    }
    // Long shots look wispy, but never so faint they can't be seen.
    const dist = Math.hypot(end.x - from.x, end.y - from.y);
    const intensity = range > 0 ? Math.max(0.3, 1 - 0.7 * (dist / range)) : 1;
    effects.add(createBeam(fx, from.x, from.y, end.x, end.y, color, intensity, power));
    sfx.play("laser", { x: from.x, y: from.y, volume });
    return end;
  }

  /** Whether something removed at (x, y) just went out of view: the server
   *  stops streaming things this far away, and they shouldn't go bang. */
  function leftView(x: number, y: number): boolean {
    const { camera } = renderer;
    return Math.hypot(x - camera.x, y - camera.y) > AOI_RADIUS_U - VIEW_EDGE_MARGIN;
  }

  /** A blast felt from where the pilot is: less the farther off. */
  function rumble(x: number, y: number, strength: number) {
    if (!local) return;
    const near = 1 - Math.hypot(x - local.pose.x, y - local.pose.y) / RUMBLE_REACH;
    if (near > 0) renderer.camera.shake(strength * near);
  }

  /** A core is going up: a ship's own after a moment's warning. */
  function hearCoreBlast({ ownerId, x, y, radius, color, fuseMs }: CoreBlastEvent) {
    const blow = () => {
      effects.add(createCoreBlast(fx, x, y, color, radius));
      rumble(x, y, 12 + radius / 18);
      sfx.play("bigExplode", { x, y, volume: Math.min(1.5, 0.8 + radius / 500) });
    };
    if (fuseMs <= 0) return blow();
    const threat = ownerId !== net.sessionId && !remotes.get(ownerId)?.ally && (truces.get(ownerId) ?? 0) < performance.now();
    effects.add(createCoreFuse(fx, { x, y }, radius, color, fuseMs / 1000, threat, blow));
    if (threat && local && local.hp > 0 && Math.hypot(local.pose.x - x, local.pose.y - y) < radius + 60) sfx.play("alarm");
  }

  /** A rock mined out: what is left of it falls apart. */
  function rockCrumbles(x: number, y: number, radius: number) {
    fx.smoke(x, y, 7, Math.min(40, radius * 0.7), radius * 0.6);
    fx.sparks(x, y, 10, VAGUE.fg, 60 + radius * 2);
    fx.chips(x, y, Math.min(16, 6 + Math.round(radius / 6)), INK.mineral, 60 + radius * 1.6, 5);
    sfx.play("rockBreak", { x, y, volume: Math.min(1.3, 0.7 + radius / 160) });
  }

  /** Living drones the player owns, in and out of the ship, as of last frame. */
  let fleet = 0;

  /** Effects for things removed since the last frame. They wait for the camera:
   *  the patch that respawns the player far away also removes everything
   *  around the wreck, which would look like it all just died in view. */
  const removals: { x: number; y: number; show: () => void }[] = [];

  function onRemoved(x: number, y: number, show: () => void) {
    // No frames run in a hidden tab, so these would pile up.
    if (!document.hidden) removals.push({ x, y, show });
  }

  function showRemovals() {
    for (const r of removals) if (!leftView(r.x, r.y)) r.show();
    removals.length = 0;
  }

  /** Modules removed since the last frame. How each one goes depends on what
   *  is left of its ship, known once the whole patch is in. */
  const removedModules: Module[] = [];
  /** Modules this player asked to recycle, which come off without a bang, and
   *  when to give up on each: the server may refuse one it knows more about. */
  const recycled = new Map<string, number>();

  function showRemovedModules() {
    if (removedModules.length === 0) return;
    const byShip = new Map<string, Module[]>();
    for (const m of removedModules) {
      const list = byShip.get(m.ownerId);
      if (list) list.push(m);
      else byShip.set(m.ownerId, [m]);
    }
    removedModules.length = 0;
    for (const [shipId, gone] of byShip) {
      const ship = shipId === net.sessionId ? local : remotes.get(shipId);
      if (!ship) continue; // the whole ship left view, or its pilot left
      const { rotation, x: sx, y: sy } = ship.pose;
      const attached = new Set(["0,0", ...hulls.of(shipId).map((m) => `${m.gx},${m.gy}`)]);
      const cores = liveCores(hulls.of(shipId));
      const lostSubCore =
        shipId === net.sessionId && ship.hp > 0 && gone.some((m) => m.kind === "subcore" && !recycled.has(m.id));
      if (lostSubCore) {
        const others = gone.length - 1;
        hud.pushFeedEntry({
          kind: "notice",
          text: others > 0 ? `Sub core lost, and ${others} ${others === 1 ? "module" : "modules"} with it.` : "Sub core lost.",
        });
        sfx.play("alarm");
      }
      let adrift = 0;
      for (const m of gone) {
        const at = { x: m.worldX, y: m.worldY, rotation };
        const boom = () => sfx.play("explode", { x: at.x, y: at.y, volume: 1.5 });
        const swapped = m.kind === "hull" && hulls.of(shipId).some((o) => o.gx === m.gx && o.gy === m.gy);
        if (recycled.delete(m.id) || swapped) {
          if (!swapped && shipId === net.sessionId) sfx.play("recycle", at);
          effects.add(createBulletPop(at.x, at.y, "#e8b589"));
        } else if (ship.hp <= 0) {
          // The blast travels outward from the core.
          const delay = Math.hypot(m.gx, m.gy) * 0.11 + Math.random() * 0.08;
          effects.add(createDelayedBlast(fx, at, m.kind, m.color, moduleLevel(m), m.facing, delay, MODULE_BLAST_RADIUS, boom));
        } else if (
          // Shot off: it was touching the hull that remains. Anything else
          // came away because the piece holding it did, or the sub core.
          (m.kind === "subcore" || isDerelict(shipId) || inReach(cores, m.gx, m.gy)) &&
          [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => attached.has(`${m.gx + dx!},${m.gy + dy!}`))
        ) {
          effects.add(createExplosion(fx, at.x, at.y, MODULE_BLAST_RADIUS, m.color));
          boom();
        } else {
          effects.add(createDriftingModule(fx, at, m.kind, m.color, moduleLevel(m), m.facing, { x: sx, y: sy }));
          adrift++;
        }
      }
      if (adrift > 0 && shipId === net.sessionId) {
        if (!lostSubCore) {
          hud.pushFeedEntry({
            kind: "notice",
            text: adrift === 1 ? "A module broke away." : `${adrift} modules broke away.`,
          });
          sfx.play("alarm");
        }
        renderer.camera.shake(8);
      }
    }
  }

  /** Which way the pilot's own richest wreck lies, while it is off screen. */
  function pointToWreck(from: { x: number; y: number }, serverNow: number): WreckPointer | null {
    let wreck: Wreckage | null = null;
    for (const w of wreckages.values()) {
      if (w.ownerId === net.sessionId && w.expiresAt > serverNow && (w.core || w.credits > MINER_LOAD) && w.credits > (wreck?.credits ?? -1)) wreck = w;
    }
    if (!wreck) return null;
    const way = wayTo(from, wreck.view.container);
    return way && { ...way, secondsLeft: Math.ceil((wreck.expiresAt - serverNow) / 1000) };
  }

  function pointToDerelict(from: { x: number; y: number }): DerelictPointer | null {
    const wreck = derelictSign.current;
    if (!wreck || Math.hypot(wreck.x - from.x, wreck.y - from.y) < DERELICT_REACH) return null;
    const way = wayTo(from, wreck);
    return way && { ...way, status: derelictStatus(wreck) };
  }

  function showTip(tip: Tip | null) {
    const shown = hud.tip;
    if (tip?.id !== shown?.id || tip?.done !== shown?.done) hud.tip = tip;
    hud.rockPointer = local && tip?.id === "rock" && !tip.done ? pointToRock(local.pose) : null;
  }

  /** The way to the nearest asteroid, unless one is on the screen. */
  function pointToRock(from: { x: number; y: number }) {
    let nearest: { x: number; y: number } | null = null;
    let best = Infinity;
    for (const a of asteroids.values()) {
      const { x, y } = a.view.container;
      const d = Math.hypot(x - from.x, y - from.y) - a.radius;
      if (d < best) {
        best = d;
        nearest = { x, y };
      }
    }
    return nearest && wayTo(from, nearest);
  }

  /** Former allies, and until when neither side can hurt the other. */
  const truces = new Map<string, number>();
  /** Where the server last said each ally was. */
  let allySpots: AllyWhereEvent["allies"] = [];
  /** Where each is drawn: from out of view, eased between reports. */
  const allyAt = new Map<string, { x: number; y: number }>();

  function hearAllyNews({ news, id, name }: AllyNewsEvent) {
    const say = (text: string, good = false) => hud.pushFeedEntry({ kind: "notice", text, good });
    delete hud.asked[id];
    if (news === "joined") {
      truces.delete(id);
      hud.invites = [];
      say(`You and ${name} are allies`, true);
      sfx.play("core");
    } else if (news === "left" || news === "over") {
      const seconds = TRUCE_MS / 1000;
      if (id === net.sessionId) {
        for (const a of allySpots) truces.set(a.id, performance.now() + TRUCE_MS);
        say(`You left the alliance. ${seconds} second truce`);
      } else {
        truces.set(id, performance.now() + TRUCE_MS);
        say(`${name} left the alliance. ${seconds} second truce`);
      }
    } else if (news === "declined") say(`${name} doesn't want to team up right now`);
    else if (news === "expired") say(`${name} didn't answer`);
    else say(`An alliance holds ${MAX_ALLIANCE} ships at most`);
  }

  hud.ally = {
    invite(id) {
      hud.asked[id] = performance.now() + INVITE_MS;
      net.inviteAlly(id);
    },
    leave: () => net.leaveAlliance(),
  };
  const answer = (accept: boolean) => {
    const [first, ...rest] = hud.invites;
    if (!first) return;
    hud.invites = rest;
    net.answerAlly(first.id, accept);
  };
  input.onKeyTap("KeyJ", () => answer(true));
  input.onKeyTap("KeyK", () => answer(false));

  /** Those who invited us and have been in the list of pilots since. */
  const met = new Set<string>();

  /** Per frame: who is on our side, and where they are. */
  function trackAllies(now: number, dt: number) {
    const pilots = new Map(hud.players.map((p) => [p.id, p]));
    const alliance = pilots.get(net.sessionId)?.alliance ?? "";
    for (const r of remotes.values()) r.sideWith(alliance);
    // The list can be older than the invitation, when the tab was in the back.
    for (const i of hud.invites) if (pilots.has(i.id)) met.add(i.id);
    const isOver = (i: { id: string; until: number }) => now >= i.until || (met.has(i.id) && !pilots.has(i.id));
    if (hud.invites.some(isOver)) hud.invites = hud.invites.filter((i) => !isOver(i));
    for (const [id, until] of Object.entries(hud.asked)) if (now >= until || !pilots.has(id)) delete hud.asked[id];

    const pointers: AllyPointer[] = [];
    const marks: { x: number; y: number; color: string }[] = [];
    for (const spot of allySpots) {
      const p = pilots.get(spot.id);
      if (!p || !alliance || p.alliance !== alliance) continue;
      const health = Math.round((100 * spot.hp) / spot.maxHp) / 100;
      if (hud.allyHealth[p.id] !== health) hud.allyHealth[p.id] = health;
      const r = remotes.get(p.id);
      const last = allyAt.get(p.id);
      const far = !last || Math.hypot(spot.x - last.x, spot.y - last.y) > ALLY_LEAP;
      const ease = far ? 1 : 1 - Math.exp(-4 * dt);
      const at = r ? { x: r.renderedX, y: r.renderedY } : { x: lerp(last?.x ?? 0, spot.x, ease), y: lerp(last?.y ?? 0, spot.y, ease) };
      allyAt.set(p.id, at);
      if (p.isDead) continue;
      marks.push({ ...at, color: p.color });
      const way = local && wayTo(local.pose, at);
      if (way) pointers.push({ id: p.id, name: p.name, color: p.color, ...way });
    }
    minimap.allies = marks;
    if (pointers.length > 0 || hud.allyPointers.length > 0) hud.allyPointers = pointers;
  }

  /** Direction and distance to a point off the screen; null when it's on it. */
  function wayTo(from: { x: number; y: number }, { x, y }: { x: number; y: number }) {
    const { camera } = renderer;
    const { width, height } = renderer.app.screen;
    const onScreen =
      Math.abs(x - camera.x) * camera.zoom < width / 2 - 40 && Math.abs(y - camera.y) * camera.zoom < height / 2 - 40;
    if (onScreen) return null;
    return {
      angle: Math.atan2(y - from.y, x - from.x),
      distance: Math.round(Math.hypot(x - from.x, y - from.y) / 10) * 10,
    };
  }

  /** The bounty: say when it starts and ends, and keep the map up to date. */
  function hearWanted(event: WantedEvent) {
    const { phase, id, name, color, reward, by } = event;
    const own = id === net.sessionId;
    const standing = phase === "on" || phase === "here";
    minimap.wanted = standing ? { x: event.x, y: event.y, own, at: performance.now() } : null;
    const known = hud.wanted?.id === id;
    if (!standing) hud.wanted = null;
    else if (!known || hud.wanted?.reward !== reward) hud.wanted = { id, reward };
    if (phase === "here") return;
    hud.pushFeedEntry({ kind: "wanted", phase, own, name, color, reward, by: by && { name: by.id === net.sessionId ? "You" : by.name, color: by.color } });
    if (phase === "on") sfx.play("alarm");
    if (phase === "claimed" && by?.id === net.sessionId) effects.add(createCreditPopup(event.x, event.y, reward));
  }

  /** Say when the derelict comes and goes, and pass the report on. */
  function hearDerelict(event: DerelictEvent) {
    derelictSign.hear(event);
    const say = (text: string) => hud.pushFeedEntry({ kind: "notice", text });
    if (event.fresh) {
      toldToShoot = false;
      say("A derelict ship has drifted in, full of minerals. It's marked on your map");
      sfx.play("derelict");
    } else if (event.phase === "over") {
      say("The derelict is broken up. Its core is adrift for whoever gets there first");
    }
  }

  /** Reconcile the active crosshair to the server's focusTargetId.
   *  Called from each `onLocalUpdate` snapshot. Spawns a new crosshair
   *  on focus change, requests fadeout on the prior one, and no-ops
   *  when the id is unchanged. */
  function syncFocusCrosshair(focusId: string, localColor: string) {
    if (focusId === lastFocusId) return;
    if (focusCrosshair) {
      focusCrosshair.requestFadeOut();
      focusCrosshair = null;
    }
    lastFocusId = focusId;
    if (!focusId) return;
    const radius = focusTargetRadius(focusId) * 1.5;
    const color = parseHexColor(localColor);
    const anchor = () => {
      const a = asteroids.get(focusId);
      if (a) return { x: a.view.container.x, y: a.view.container.y };
      return resolveRenderedPosition(focusId, local, net.sessionId, remotes, units, modules);
    };
    focusCrosshair = createTargetCrosshair(anchor, radius, color);
    effects.add(focusCrosshair);
  }

  /** Visual half-extent of the focused entity. Falls back to a default
   *  when the entity isn't currently visible (target outside AOI), so
   *  the ring still has a sensible size while we wait for the entity
   *  stream to bring it back. */
  function focusTargetRadius(id: string): number {
    const u = units.get(id);
    if (u) return UNIT_KIND_META[u.kind]?.contactRadius ?? 9;
    const s = modules.get(id);
    if (s) return MODULE_RADIUS;
    // Around the whole ship. The derelict is too big for that: just its core.
    if (remotes.has(id)) return isDerelict(id) ? PLAYER_CONTACT_RADIUS : hullRadius(hulls.of(id)) * 0.6;
    const a = asteroids.get(id);
    if (a) return a.radius;
    return FOCUS_FALLBACK_RADIUS;
  }

  input.onClick((sx, sy) => {
    const world = renderer.camera.screenToWorld(sx, sy);
    if (recycling) {
      if (!local) return;
      const cell = worldToCell(local.pose, world.x, world.y);
      // Leaves out what is already on its way off, so a branch can be taken
      // apart faster than the server answers.
      const own = hulls.of(net.sessionId).filter((m) => !recycled.has(m.id));
      const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy);
      if (!target) return;
      // The server refuses this too; say why instead of doing nothing.
      if (holdsOthers(target, own)) {
        hud.pushFeedEntry({ kind: "notice", text: "Other modules hang from that one. Recycle those first." });
        placementGhost.reject();
        sfx.play("deny");
        return;
      }
      // Stays in recycle mode, so taking a branch apart is a run of clicks.
      net.recycleModule(target.id);
      recycled.set(target.id, performance.now() + RECYCLE_WAIT_MS);
      return;
    }
    if (upgrading) {
      if (!local) return;
      const cell = worldToCell(local.pose, world.x, world.y);
      const target = hulls.of(net.sessionId).find((m) => m.gx === cell.gx && m.gy === cell.gy);
      if (!target || !canUpgrade(target)) return refuse(target?.level === MAX_CORE_LEVEL ? "That core is at its highest level." : "Pick one of your finished cores.");
      net.upgradeCore(target.id);
      cancelModes();
      return;
    }
    if (turning) {
      if (!local) return;
      const cell = worldToCell(local.pose, world.x, world.y);
      const target = hulls.of(net.sessionId).find((m) => m.gx === cell.gx && m.gy === cell.gy && isFixedGun(m.kind));
      if (!target) return refuse("Pick one of your cannons or saws.");
      const next = (target.facing + 1) % FACINGS;
      net.turnGun(target.id, next);
      // At once, so quick clicks add up.
      target.face(next);
      sfx.play("place");
      return;
    }
    if (placing) return; // see onPress
    // Default click: designate a focus target. Picks the topmost enemy
    // entity (unit > module > remote player) under the cursor, then
    // falls through to asteroids. Empty pick clears the focus.
    const picked = pickTarget(world.x, world.y, units, modules, remotes, asteroids, net.sessionId);
    const owner = picked && (units.get(picked.id)?.ownerId ?? modules.get(picked.id)?.ownerId ?? picked.id);
    if (owner && remotes.get(owner)?.ally) return refuse(`${remotes.get(owner)!.name} is your ally.`);
    if (owner && (truces.get(owner) ?? 0) > performance.now()) return refuse("You have a truce for a few more seconds.");
    net.designateTarget(picked?.id ?? "");
  });

  const blockAt = (kind: ModuleKindName, cell: HullCell, run: readonly HullCell[]): PlaceBlock | null => {
    if (!local) return "blocked";
    const own = withBuilt<HullPart, HullPart>(hulls.of(net.sessionId), [...ordered, ...run.map((c) => ({ ...c, kind }))]);
    // A drag either replaces hull or adds to the ship, as it began.
    if (run[0] && isHullAt(kind, run[0]) !== isHullAt(kind, cell)) return "occupied";
    // One core aboard at most, so one sub core at a time.
    if (kind === "subcore" && (!local.hasCore || run.length > 0 || ordered.some((o) => o.kind === kind))) return "core";
    let spent = run.length * costOf(kind);
    for (const o of ordered) spent += costOf(o.kind);
    return placeBlock(kind, cell, own, local.credits - spent, local, remotes.values(), hulls, asteroids.values());
  };
  const isHullAt = (kind: string, c: HullCell) => hullUnder(hulls.of(net.sessionId), kind, c.gx, c.gy) !== undefined;
  /** The module a click with `kind` in hand would upgrade: one of the same. */
  const upgradeTarget = (kind: string, c: HullCell) =>
    MODULE_KIND_META[kind]?.upgradable
      ? hulls.of(net.sessionId).find((m) => m.kind === kind && m.gx === c.gx && m.gy === c.gy)
      : undefined;
  /** Whether the drag under way began on one of those. It then upgrades every
   *  one of that kind it crosses, as far as the minerals go, and builds nothing. */
  let raising = false;
  const raiseFits = (kind: string) => (c: HullCell, run: readonly HullCell[]) => {
    const m = upgradeTarget(kind, c);
    if (!m) return false;
    let spent = 0;
    for (const o of ordered) spent += costOf(o.kind);
    for (const r of run) spent += upgradeCost(upgradeTarget(kind, r) ?? m) ?? 0;
    return upgradeOffer(m, (local?.credits ?? 0) - spent).ok;
  };
  const cellAt = (sx: number, sy: number): HullCell => {
    const world = renderer.camera.screenToWorld(sx, sy);
    return worldToCell(local?.pose ?? { x: 0, y: 0, rotation: 0 }, world.x, world.y);
  };
  input.onPress((sx, sy, touch) => {
    const kind = placing;
    if (!kind || !local || local.hp <= 0) return;
    const cell = cellAt(sx, sy);
    const onShip = (cell.gx === 0 && cell.gy === 0) || hulls.of(net.sessionId).some((m) => m.gx === cell.gx && m.gy === cell.gy);
    raising = upgradeTarget(kind, cell) !== undefined;
    if (raising) {
      drag = createBuildDrag(cell, false, raiseFits(kind));
      return;
    }
    const aim = touch && !onShip && blockAt(kind, cell, []) !== null;
    // One that starts on some other part of the ship runs outward, over the hull.
    const outward = onShip && !isHullAt(kind, cell);
    drag = createBuildDrag(cell, aim, (c, run) => !(outward && isHullAt(kind, c)) && blockAt(kind, c, run) === null);
  });
  input.onRelease((sx, sy, canceled) => {
    const done = drag;
    drag = null;
    if (!done || !placing || canceled) return;
    done.moveTo(cellAt(sx, sy));
    if (done.cells.length === 0) {
      placementGhost.reject();
      sfx.play("deny");
      return;
    }
    if (raising) {
      for (const c of done.cells) {
        const m = upgradeTarget(placing, c);
        if (m) net.upgradeModule(m.id);
      }
      sfx.play("place");
      return;
    }
    // Stays in placement mode, for the next click or drag.
    for (const { gx, gy } of done.cells) {
      net.buildModule(placing, gx, gy, placing === "subcore" ? coreType : undefined, isFixedGun(placing) ? facing : undefined);
      ordered.push({ kind: placing, gx, gy, facing, until: performance.now() + ORDER_WAIT_MS });
    }
    if (placing === "subcore") cancelModes(); // that was the only one
  });

  net.setHandlers({
    onLocalSpawn(snap) {
      updateOffset(snap.serverTime);
      // Prediction moves the hull out of rocks exactly as the server does;
      // without them, every contact would end in a correction.
      local = new LocalPlayer(snap, renderer, hulls, () => rockObstacles(asteroids.values()), solidShips);
      renderer.camera.setTarget(snap.x, snap.y);
    },
    onLocalUpdate(snap) {
      updateOffset(snap.serverTime);
      if (!local) return;
      // Split the death and respawn moments. Death fires the moment HP
      // hits zero (so the ship blows up immediately, not later when the
      // player chooses to respawn); the ship view hides for the duration
      // of the dead state. Respawn fires when deathCount increments.
      const justDied = local.hp > 0 && snap.hp <= 0;
      const justRespawned = snap.deathCount > local.deathCount;
      if (snap.hp < local.hp && local.maxHp > 0 && !justRespawned) {
        // Red edge flash scaled by how big the hit was.
        const frac = (local.hp - snap.hp) / local.maxHp;
        renderer.vignette.hit(0.3 + frac * 2);
        renderer.camera.shake(3 + frac * 40);
        sfx.play("hurt", { volume: 0.6 + frac * 3 });
      }
      if (justDied) {
        // Its core goes up a moment later: see "core-blast".
        effects.add(createExplosion(fx, local.prediction.position.x, local.prediction.position.y, SHIP_POP, local.color));
        sfx.play("explode", { volume: 1.6 });
        renderer.camera.shake(14);
        local.ship.container.visible = false;
        jumpMarker.hide();
        minimap.jump = null;
        hud.jumpCooldown = 0;
        jumpWasCooling = false;
        // Placing holds the ship still; don't carry that into the next one.
        sfx.charge(null);
        cancelModes();
        // The kill event follows this patch and fills in killedBy.
        hud.killedBy = null;
        hud.lastRun = run.end(performance.now());
        hud.wreckDrones = fleet;
        hud.wreckCredits = local.credits + salvageValue(hulls.of(net.sessionId));
        hud.diedAt = performance.now();
      }
      if (snap.hasCore && !local.hasCore && !justRespawned) {
        hud.pushFeedEntry({ kind: "notice", text: "You picked up a broken core. Repair it, upgrade with it, or use it to heal" });
        sfx.play("core");
      }
      if (justRespawned) {
        cancelModes(); // a build key pressed while dead
        run.start(performance.now());
        effects.add(createRespawnPulse(fx, snap.x, snap.y, snap.color));
        local.ship.container.visible = true;
        sfx.play("respawn");
      }
      if (snap.crashCount !== local.crashCount && !justRespawned) showCrash(snap, true);
      local.applyServerUpdate(snap);
      syncFocusCrosshair(snap.focusTargetId, snap.color);
    },
    onRemoteAdd(snap) {
      updateOffset(snap.serverTime);
      remotes.set(snap.id, new RemotePlayer(snap, renderer, hulls, net.sessionId));
    },
    onRemoteUpdate(snap) {
      updateOffset(snap.serverTime);
      const r = remotes.get(snap.id);
      if (!r) return;
      const justDied = r.hp > 0 && snap.hp <= 0;
      const justRespawned = snap.deathCount > r.deathCount;
      if (snap.hp < r.hp && !justDied) hitFeedback(r.renderedX, r.renderedY, r.color);
      if (justDied) {
        effects.add(createExplosion(fx, r.renderedX, r.renderedY, SHIP_POP, r.color));
        rumble(r.renderedX, r.renderedY, 6);
        sfx.play("explode", { x: r.renderedX, y: r.renderedY, volume: 1.6 });
        r.ship.container.visible = false;
      }
      if (snap.jumpCount !== r.jumpCount && !justRespawned) {
        showJump({ x: r.renderedX, y: r.renderedY }, snap, hulls.of(r.id), r.color);
      }
      if (justRespawned) {
        effects.add(createRespawnPulse(fx, snap.x, snap.y, snap.color));
        r.ship.container.visible = true;
      }
      if (snap.crashCount !== r.crashCount && !justRespawned) showCrash(snap, false);
      r.applyServerUpdate(snap);
    },
    onRemoteRemove(sessionId) {
      const r = remotes.get(sessionId);
      if (!r) return;
      // The player left the game: fire one death burst at last seen pos.
      if (r.hp > 0) {
        onRemoved(r.renderedX, r.renderedY, () =>
          effects.add(createCoreBlast(fx, r.renderedX, r.renderedY, r.color, 210)),
        );
      }
      r.destroy(renderer);
      remotes.delete(sessionId);
    },
    onSnapshot(serverTime) {
      // Advances the snapshot clock even when nothing in view changed, so
      // interpolators can tell a still entity from a late stream.
      updateOffset(serverTime);
      local?.reconcile();
    },
    onUnitAdd(snap) {
      updateOffset(snap.serverTime);
      units.set(snap.id, new Unit(snap, renderer));
      if (snap.ownerId === net.sessionId) {
        sfx.play("spawn", { volume: 0.7 });
        if (snap.docked && !boarding?.bump(snap.kind)) {
          boarding = createBoardingTally(snap.kind, () => {
            const at = local?.pose ?? { x: snap.x, y: snap.y };
            // Open cells are outlined around the hull while placing.
            const clear = hullRadius(hulls.of(net.sessionId)) + (placing ? MODULE_CELL : 0) + 14;
            return { x: at.x, y: at.y - clear };
          });
          effects.add(boarding);
        }
      }
    },
    onUnitUpdate(snap) {
      updateOffset(snap.serverTime);
      let u = units.get(snap.id);
      if (!u) return;
      if (u.ownerId !== snap.ownerId) {
        // Claimed from a wreck: it flies for someone else now, in their color.
        u.destroy(renderer);
        u = new Unit(snap, renderer);
        units.set(snap.id, u);
        return;
      }
      if (u.view.bubble && !snap.docked && snap.shield !== u.shield) {
        // A shielder's bubble: it rings when it takes a hit, and breaks like glass.
        const at = { x: u.view.container.x, y: u.view.container.y };
        if (snap.shield <= 0 && u.shield > 0) sfx.play("bubbleBurst", at);
        else if (snap.shield < u.shield - 0.5) sfx.play("shield", at);
      }
      if (snap.docked !== u.docked && snap.ownerId === net.sessionId) {
        sfx.play(snap.docked ? "dock" : "launch", { x: u.view.container.x, y: u.view.container.y });
        if (snap.docked && u.cargo > snap.cargo) {
          const landed = u.cargo * (1 + coreBonus(hulls.of(net.sessionId), "harvest"));
          effects.add(createCreditPopup(u.view.container.x, u.view.container.y, Math.round(landed), 0.6));
          effects.add(createHaul(fx, u.view.container.x, u.view.container.y, 5, 12, () => local?.pose ?? snap));
        }
      }
      // fireCount increase = the server just fired this unit's ability.
      // For hitscan kinds (laser) we render a beam; projectile kinds (gunner)
      // already get their visual via the projectile snapshot stream, so we
      // skip the beam to avoid drawing both.
      const meta = UNIT_KIND_META[u.kind];
      const isHitscan = !!meta && meta.abilityRange !== undefined && !meta.projectileSpeed;
      if (isHitscan && snap.fireCount !== u.lastFireCount && snap.targetId) {
        fireBeam(u.view.container, snap.targetId, meta.abilityRange ?? 0, u.color, 1);
      }
      if (snap.hp < u.hp) hitFeedback(u.view.container.x, u.view.container.y, u.color);
      u.applyServerUpdate(snap);
      u.lastFireCount = snap.fireCount;
    },
    onUnitRemove(id) {
      const u = units.get(id);
      if (!u) return;
      // Visual explosion sized to the kind's actual AOE radius — players can
      // see exactly how much area each death threatens.
      const radius = UNIT_KIND_META[u.kind]?.explodeRadius ?? 0;
      const { x, y } = u.view.container;
      if (!u.docked) {
        onRemoved(x, y, () => {
          effects.add(createExplosion(fx, x, y, radius, u.color));
          sfx.play("explode", { x, y, volume: radius > 0 ? 1 : 0.5 });
        });
      }
      u.destroy(renderer);
      units.delete(id);
    },
    onAsteroidAdd(snap) {
      updateOffset(snap.serverTime);
      asteroids.set(snap.id, new Asteroid(snap, renderer));
    },
    onAsteroidUpdate(snap) {
      updateOffset(snap.serverTime);
      asteroids.get(snap.id)?.applyServerUpdate(snap);
    },
    onAsteroidRemove(id) {
      const a = asteroids.get(id);
      if (!a) return;
      // Asteroid colour palette differs from player colours; pick a warm
      // earthy hex so the burst looks like dust+rock, not team paint.
      const { x, y } = a.view.container;
      const r = a.fullRadius;
      onRemoved(x, y, () => rockCrumbles(x, y, r));
      a.destroy(renderer);
      asteroids.delete(id);
    },
    onProjectileAdd(snap) {
      updateOffset(snap.serverTime);
      const shot = new Projectile(snap);
      projectiles.set(snap.id, shot);
      sfx.play(shot.heavy ? "cannon" : "gun", { x: snap.x, y: snap.y });
      fx.muzzle(snap.x, snap.y, shot.angle, shot.heavy ? 15 : 6, parseHexColor(snap.color));
      if (shot.heavy) fx.smoke(snap.x, snap.y, 3, 9, 30);
    },
    onProjectileUpdate(snap) {
      updateOffset(snap.serverTime);
      projectiles.get(snap.id)?.applyServerUpdate(snap);
    },
    onProjectileRemove(id) {
      const p = projectiles.get(id);
      if (!p) return;
      // Compute position at the current server time so the pop lands where
      // the server actually killed the projectile (the view's x/y is from
      // the previous render frame and could be a tick behind).
      const serverNow = serverOffset !== null ? performance.now() - serverOffset : performance.now();
      const pos = p.positionAt(serverNow);
      if (p.heavy) {
        fx.blast(pos.x, pos.y, 34, VAGUE.amber);
        rumble(pos.x, pos.y, 3);
        sfx.play("explode", { x: pos.x, y: pos.y, volume: 0.7 });
      } else {
        fx.emit({ x: pos.x, y: pos.y, life: 0.12, size: 11, endSize: 5, color: VAGUE.amber });
        fx.sparks(pos.x, pos.y, 4, VAGUE.amber, 160, p.angle + Math.PI, 1.2);
        sfx.play("hit", { x: pos.x, y: pos.y, volume: 0.6 });
      }
      projectiles.delete(id);
    },
    onModuleAdd(snap) {
      const added = new Module(snap);
      modules.set(snap.id, added);
      hulls.add(added);
      if (added.busy) unfinished.add(added);
      if (!added.finished) added.view.land();
      if (snap.ownerId === net.sessionId) {
        sfx.play("place");
        localModuleCounts[snap.kind] = (localModuleCounts[snap.kind] ?? 0) + 1;
      }
    },
    onModuleUpdate(snap) {
      const s = modules.get(snap.id);
      if (!s) return;
      if (snap.level > s.level && (s.level > 0 || snap.level > 1)) {
        effects.add(createRespawnPulse(fx, s.worldX, s.worldY, s.color));
        sfx.play("claim", { x: s.worldX, y: s.worldY });
        if (s.ownerId === net.sessionId && isCoreType(s.core)) {
          hud.pushFeedEntry({ kind: "notice", text: `${CORE_TYPE_META[s.core].name} core upgraded to level ${snap.level}` });
        } else if (s.ownerId === net.sessionId) {
          const name = moduleName(s.kind);
          hud.pushFeedEntry({ kind: "notice", text: `${name.charAt(0).toUpperCase()}${name.slice(1)} upgraded to level ${snap.level}` });
        }
      }
      if (snap.completesAt > 0 || snap.upgradesAt > 0) unfinished.add(s);
      else if (unfinished.delete(s)) {
        s.view.setConstruction(1);
        if (s.ownerId === net.sessionId) sfx.play("build");
      }
      // fireCount increase = the server just fired this turret. Same mechanic
      // as the laser unit (see onUnitUpdate); spawn the beam at the
      // module's current position to the target's rendered spot.
      if (snap.fireCount !== s.lastFireCount) {
        s.view.recoil();
        if (isSaw(s.kind)) {
          const owner = s.ownerId === net.sessionId ? local : remotes.get(s.ownerId);
          const out = (owner?.pose.rotation ?? 0) + gunHeading(s);
          const at = { x: s.worldX + Math.cos(out) * (SAW_OFFSET + 10), y: s.worldY + Math.sin(out) * (SAW_OFFSET + 10) };
          fx.sparks(at.x, at.y, 5, VAGUE.amber, 210, out + Math.PI / 2, 0.9);
          sfx.play("saw", at);
        }
        if (s.kind === "cannon" && s.ownerId === net.sessionId) renderer.camera.shake(1.6 + 0.8 * modulePower(s));
      }
      if (snap.fireCount !== s.lastFireCount && snap.targetId) {
        const meta = MODULE_KIND_META[s.kind];
        const end = fireBeam({ x: s.worldX, y: s.worldY }, snap.targetId, meta?.abilityRange ?? 0, s.color, 1.3 * modulePower(s), modulePower(s));
        // Among drones the shot bursts: show how far it reaches.
        if (end && meta?.burstRadius && units.has(snap.targetId)) {
          effects.add(createBulletPop(end.x, end.y, s.color, meta.burstRadius));
        }
      }
      if (snap.shield < s.shield - 0.5) {
        // Taken by its shield: a flare over the part, and no sparks.
        const glare = shieldTint(parseHexColor(s.color));
        fx.emit({ x: s.worldX, y: s.worldY, life: 0.28, size: 30, endSize: 20, color: glare, alpha: 0.65 });
        sfx.play("shield", { x: s.worldX, y: s.worldY });
      }
      if (snap.hp < s.hp) hitFeedback(s.worldX, s.worldY, s.color);
      s.applyServerUpdate(snap);
      s.lastFireCount = snap.fireCount;
    },
    onModuleRemove(id) {
      const s = modules.get(id);
      if (!s) return;
      removedModules.push(s);
      if (s.ownerId === net.sessionId) {
        const next = (localModuleCounts[s.kind] ?? 0) - 1;
        if (next > 0) localModuleCounts[s.kind] = next;
        else delete localModuleCounts[s.kind];
      }
      unfinished.delete(s);
      hulls.remove(s);
      modules.delete(id);
    },
    onWreckageAdd(snap) {
      wreckages.set(snap.id, new Wreckage(snap, renderer));
    },
    onWreckageUpdate(snap) {
      wreckages.get(snap.id)?.applyServerUpdate(snap);
    },
    onWreckageRemove(id) {
      const w = wreckages.get(id);
      if (!w) return;
      // Small pop on claim/expiry — clear visual feedback that it's gone.
      effects.add(createBulletPop(w.view.container.x, w.view.container.y, "#e8b589"));
      const { x, y } = w.view.container;
      if (!w.core) {
        // Whoever claimed it is right there; one that ran out just scatters.
        const claimer = [local, ...remotes.values()].find((s) => s && s.hp > 0 && Math.hypot(s.pose.x - x, s.pose.y - y) < hullRadius(hulls.of(s.id)) + CLAIM_REACH);
        if (claimer) effects.add(createHaul(fx, x, y, 14, 34, () => claimer.pose));
        else fx.chips(x, y, 12, INK.mineral, 170, 5);
      }
      w.destroy(renderer);
      wreckages.delete(id);
    },
    onDisconnect(code) {
      // Don't reuse the bottom-status text — the reconnect overlay
      // owns the visual now. Keep `code` in the console for diagnostics.
      console.warn("[client] disconnected", code);
      // Hide the (now-stale) world canvas so the dimmed overlay sits
      // over a clean background.
      const host = renderer.app.canvas.parentElement as HTMLElement | null;
      if (host) host.style.visibility = "hidden";
      hud.connectionState = "reconnecting";
      pollBuildInfo((info) => {
        if (info.sha === BUILD_INFO.sha) {
          // Server is back on the same build — reload to drop into a
          // fresh game (the old room is gone either way).
          location.reload();
          return;
        }
        // Server is on a NEW build — show release notes and let the
        // overlay's countdown handle the eventual refresh.
        hud.serverBuildInfo = info;
        hud.connectionState = "update-available";
      });
    },
    onError(code, message) {
      console.error("[room error]", code, message);
    },
    onEvent(event) {
      // Translate the wire event into a feed entry. The local-player
      // highlight is computed here (NetClient handler is the only place
      // we both have the event AND know the local sessionId).
      if (event.kind === "kill") {
        if (event.killerId === net.sessionId) run.kills++;
        hud.pushFeedEntry({
          kind: "kill",
          killerName: event.killerName,
          killerColor: event.killerColor,
          victimName: event.victimName,
          victimColor: event.victimColor,
          involvesLocal:
            event.killerId === net.sessionId ||
            event.victimId === net.sessionId,
        });
        if (event.victimId === net.sessionId && event.killerName) {
          hud.killedBy = { name: event.killerName, color: event.killerColor };
        }
      } else if (event.kind === "core-blast") {
        hearCoreBlast(event);
      } else if (event.kind === "emote") {
        hud.pushFeedEntry({
          kind: "emote",
          senderName: event.senderName,
          senderColor: event.senderColor,
          emote: event.emote,
        });
        // World-space bubble above the sender's ship — only renders if
        // the sender is in our AOI (we have their ship position). When
        // they're not, the toast in the feed is the universal cue.
        const glyph = EMOTE_GLYPHS[event.emote];
        if (glyph) {
          const senderId = event.senderId;
          const anchor = () => {
            if (senderId === net.sessionId && local) {
              return { x: local.ship.container.x, y: local.ship.container.y };
            }
            const r = remotes.get(senderId);
            if (r) return { x: r.renderedX, y: r.renderedY };
            return null;
          };
          const at = anchor();
          if (at) {
            effects.add(createEmoteBubble(glyph, anchor));
            sfx.play("emote", at);
          }
        }
      } else if (event.kind === "module-kill") {
        hud.pushFeedEntry({
          kind: "bounty",
          moduleLabel: moduleName(event.moduleKind),
          victimName: event.victimName,
          victimColor: event.victimColor,
          reward: event.reward,
        });
        effects.add(createCreditPopup(event.x, event.y, event.reward));
      } else if (event.kind === "core-used") {
        const own = event.playerId === net.sessionId;
        const r = remotes.get(event.playerId);
        const at = own && local ? local.pose : r && { x: r.renderedX, y: r.renderedY };
        if (at) {
          effects.add(createRespawnPulse(fx, at.x, at.y, own && local ? local.color : r!.color));
          sfx.play("respawn", at);
        }
      } else if (event.kind === "hunted") {
        hud.pushFeedEntry({ kind: "hunted", name: event.name, color: event.color, ramming: event.ramming, bounty: event.bounty });
        sfx.play("alarm");
      } else if (event.kind === "scrapped") {
        const name = `${capitalized(event.unitKind)} drone`;
        hud.pushFeedEntry({ kind: "notice", good: true, text: event.refund > 0 ? `${name} scrapped, +${event.refund} mineral${event.refund === 1 ? "" : "s"}` : `${name} scrapped` });
      } else if (event.kind === "wanted") {
        hearWanted(event);
      } else if (event.kind === "boss") {
        minimap.markBoss(event.x, event.y, event.cores);
        if (event.arrived) {
          hud.pushFeedEntry({ kind: "boss", name: event.name, color: event.color, cores: event.cores });
          sfx.play("alarm");
        }
      } else if (event.kind === "derelict") {
        hearDerelict(event);
      } else if (event.kind === "ally-invited") {
        const until = performance.now() + INVITE_MS;
        met.delete(event.id);
        hud.invites = [...hud.invites.filter((i) => i.id !== event.id), { id: event.id, name: event.name, color: event.color, until }];
        sfx.play("claim");
      } else if (event.kind === "ally-news") {
        hearAllyNews(event);
      } else if (event.kind === "ally-where") {
        allySpots = event.allies;
      }
    },
  });

  let lastFrame = performance.now();
  let lastCredits = -1;
  const tips = new Tips(isTouch, browserStorage());
  hud.skipTip = () => tips.skip(performance.now());
  let lastDebugPush = 0;
  renderer.app.ticker.add(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    sparksThisFrame = 0;
    lastFrame = now;
    const serverNow = serverOffset !== null ? now - serverOffset : now;

    // Held-key spawn: tap fires immediately (lastSent at 0); holding repeats
    // at server cooldown cadence so we don't flood with messages the server
    // would just drop.
    for (const [key, kind] of SPAWN_BINDINGS) {
      if (!input.isKeyDown(key)) {
        spawnNoticed.delete(key);
        continue;
      }
      if (scrapKeys.has(key)) continue;
      const last = lastSpawnSentAt.get(key) ?? 0;
      if (now - last < UNIT_SPAWN_COOLDOWN_MS) continue;
      const refusal = spawnRefusal(kind, hud.blocked[kind]);
      if (refusal) {
        // The card only dims for these; say why once per press, and not
        // again for a moment if the player keeps tapping.
        if (!spawnNoticed.has(key) && now - lastSpawnNoticeAt > SPAWN_NOTICE_COOLDOWN_MS) {
          hud.pushFeedEntry({ kind: "notice", text: refusal });
          sfx.play("deny");
          lastSpawnNoticeAt = now;
        }
        spawnNoticed.add(key);
        lastSpawnSentAt.set(key, now);
        continue;
      }
      net.spawnUnit(kind);
      lastSpawnSentAt.set(key, now);
    }

    if (local) {
      if (local.hp > 0) {
        // While in placement or recycle mode the cursor is the targeting
        // reticle, not a steering input; freeze the ship by pointing input
        // at its own current location (inside the input deadzone → zero
        // desired velocity).
        const target = placing || recycling || upgrading || turning
          ? local.prediction.position
          : steerTarget(local, input, renderer);
        const stepped = local.step(dt, target, serverNow);
        for (const i of stepped.inputs) net.send(i);
        const jumped = local.prediction.takeJump();
        if (jumped) {
          renderer.camera.glide(jumped.to.x - jumped.from.x, jumped.to.y - jumped.from.y);
          renderer.camera.shake(5);
          showJump(jumped.from, jumped.to, hulls.of(local.id), local.color);
        }
        showCharge(local, target);
        renderer.camera.setTarget(stepped.x, stepped.y);
      } else {
        // Dead: keep the camera anchored on the wreckage so the player can
        // see what happened (and where to come back to claim it themselves).
        local.ship.updateMotion(dt);
        renderer.camera.setTarget(local.prediction.position.x, local.prediction.position.y);
      }
    }
    renderer.camera.setCloseUp(isTouch && (placing !== null || recycling || upgrading || turning));
    renderer.camera.apply();
    sfx.setListener(renderer.camera.x, renderer.camera.y, renderer.app.screen.width);

    renderer.vignette.tick(dt, local && local.hp > 0 ? (local.hp / local.maxHp < LOW_CORE ? 1 - 0.6 * (local.hp / local.maxHp / LOW_CORE) : 0) : 0);
    interpDelay.advance(dt);
    const renderTime = serverNow - interpDelay.delayMs;
    for (const r of remotes.values()) r.render(renderTime, serverNow, dt, lastSeenServerTime);
    if (local) {
      hulls.setPose(local.id, local.pose, spawnInvulnAlpha(local.invulnerableUntil, serverNow), local.hp > 0);
    }
    for (const r of remotes.values()) {
      if (local && local.hp > 0 && r.hp > 0) r.keepClearOf(local.pose, hulls.of(local.id));
      hulls.setPose(r.id, r.pose, spawnInvulnAlpha(r.invulnerableUntil, serverNow), r.hp > 0);
    }
    showRemovals();
    showRemovedModules();
    for (let i = ordered.length - 1; i >= 0; i--) {
      const o = ordered[i]!;
      const built = hulls.of(net.sessionId).some((m) => m.kind === o.kind && m.gx === o.gx && m.gy === o.gy);
      if (built || now > o.until || !local || local.hp <= 0) ordered.splice(i, 1);
    }
    if (!local || local.hp <= 0) drag = null;
    renderer.camera.setHull(hullRadius(hulls.of(net.sessionId)));
    for (const [id, giveUpAt] of recycled) if (now > giveUpAt) recycled.delete(id);
    renderUnits(units, renderTime, lastSeenServerTime, dt, fx);
    renderProjectiles(projectiles, serverNow, fx);
    hulls.tick(dt, fx);
    tickAsteroids(asteroids, dt, fx);
    tickWreckages(wreckages, dt, serverNow, fx);
    healTethers.render(units, modules, local, remotes, net.sessionId, now / 1000);
    miningParticles.render(asteroids, units, local, remotes.values(), hulls, dt);
    sfx.loop("mine", miningParticles.work.strength, miningParticles.work.x, miningParticles.work.y);
    sfx.loop("repair", healTethers.work.strength, healTethers.work.x, healTethers.work.y);
    sfx.loop("engine", local && local.hp > 0 ? local.ship.burn : 0);
    const wreck = derelictSign.current;
    if (wreck && !toldToShoot && local && local.hp > 0 && Math.hypot(wreck.x - local.pose.x, wreck.y - local.pose.y) < DERELICT_REACH + NEAR_DERELICT) {
      toldToShoot = true;
      hud.pushFeedEntry({ kind: "notice", text: "Click the derelict to open fire. Your miners fetch what breaks off" });
    }
    derelictSign.render(isDerelict(modules.get(lastFocusId)?.ownerId ?? lastFocusId));
    minimap.derelict = wreck;
    trackAllies(now, dt);
    threats.render(remotes.values(), renderer.camera, local !== null && local.hp > 0);
    minimap.render(
      asteroids.values(),
      units.values(),
      wreckages.values(),
      local,
      net.sessionId,
      remotes.values(),
      renderer.camera,
    );
    effects.update(dt);
    fx.update(dt);
    debug.render(local, remotes, units, asteroids, modules, net.sessionId);

    // F1 debug metrics: only refresh the panel when the overlay is on, and
    // throttle to 4Hz so the numbers are readable instead of vibrating.
    pushBounded(frameDtSamples, dt * 1000, 60);
    if (debug.isEnabled()) {
      if (now - lastDebugPush > 250) {
        lastDebugPush = now;
        hud.debug = collectDebugMetrics({
          frameDtSamples,
          snapshotIntervals,
          snapshotArrivalTimes: snapshotArrivalTimes.slice(),
          offsetSamples,
          serverOffset,
          interpDelayMs: interpDelay.delayMs,
          local,
          unitsCount: units.size,
          asteroidsCount: asteroids.size,
          projectilesCount: projectiles.size,
          playersCount: remotes.size + (local ? 1 : 0),
          now,
        });
      }
    } else if (hud.debug !== null) {
      hud.debug = null;
    }

    if (local && local.credits !== lastCredits) {
      if (lastCredits >= 0 && local.credits > lastCredits) sfx.play("mineral");
      if (local.credits === 0 && lastCredits > 0 && hulls.of(net.sessionId).some((m) => m.finished && m.hp < m.maxHp)) {
        hud.pushFeedEntry({ kind: "notice", text: "Out of minerals, so repairs have stopped." });
      }
      hud.setMinerals(local.credits);
      lastCredits = local.credits;
    }

    placementGhost.showCore(null);
    let coreField: Parameters<typeof placementGhost.showCore>[0] = null;
    if (placing && local) {
      const cursor = cursorTarget(local, input, renderer);
      const under = worldToCell(local.pose, cursor.x, cursor.y);
      const own = hulls.of(net.sessionId);
      if (input.active) drag?.moveTo(under);
      const kind = placing;
      const raised = raising && drag ? drag.cells : [];
      // A run of upgrades ends where the last one is, wherever the cursor went.
      const cell = raised.at(-1) ?? under;
      placementGhost.update(local.pose, own, cell);
      const target = upgradeTarget(kind, cell);
      const run = raising ? [] : (drag?.cells ?? []);
      const planned = run.map((c) => ({ ...c, kind, facing }));
      const inRun = run.some((c) => c.gx === cell.gx && c.gy === cell.gy);
      const block = inRun ? null : blockAt(kind, cell, run);
      const next = inRun || block !== null ? planned : [...planned, { ...cell, kind, facing }];
      placementGhost.showOpenCells(true);
      placementGhost.showPlan(raised.length > 0 ? raised : planned, liveCores(withBuilt(own, next)), dependents(own, cell));
      placementGhost.showFields(gunFields(own, next));
      const blind = isGun(MODULE_KIND_META[kind]) && openShare({ ...cell, kind, facing }, withBuilt(own, next)) < BLIND_BELOW;
      placementGhost.showFacing(isFixedGun(kind) && !target ? facing : null);
      const count = run.length > 1 ? `${run.length} for ${run.length * costOf(kind)}` : "";
      const swaps = next.filter((c) => isHullAt(kind, c)).length;
      const swapNote = swaps ? `Replaces hull, −${swaps * MODULE_KIND_META.hull!.supplyContribution} supply` : "";
      const total = [count, swapNote, block ? "" : coverNote(own, next), block ? "" : speedNote(own, next)].filter(Boolean).join(" · ");
      placementGhost.setNote(
        block === null || run.length > 1,
        block && run.length <= 1 ? PLACE_BLOCK_TEXT[block] : blind ? (isFixedGun(kind) ? `${blockedNote(kind)}${isTouch ? "" : ", V turns it"}` : "Armor or guns block its shots") : total,
      );
      if (raised.length > 1) {
        let price = 0;
        for (const c of raised) price += upgradeCost(upgradeTarget(kind, c) ?? { kind }) ?? 0;
        placementGhost.setNote(true, `${raised.length} upgrades for ${price}`);
      } else if (target && run.length === 0) {
        const offer = upgradeOffer(target, local.credits);
        placementGhost.setNote(offer.ok || offer.busy === true, offer.text);
      } else if (raised.length === 1) {
        const first = upgradeTarget(kind, raised[0]!);
        if (first) placementGhost.setNote(true, upgradeOffer(first, local.credits).text);
      }
      if (kind === "subcore" && block === null) {
        const added = { ...cell, kind, core: coreType, level: 1 };
        const after = withBuilt<NotePart, NotePart>(own, [added]);
        const note = coreNote(coreType, 1, own, after);
        placementGhost.setNote(note.ok, note.text, true);
        coreField = { ...cell, reach: subCoreReach(1), color: CORE_COLOR[coreType], covers: coreCovers(coreType, own, after) };
      }
    }
    if (recycling && local) {
      const own = hulls.of(net.sessionId);
      const cursor = cursorTarget(local, input, renderer);
      const cell = worldToCell(local.pose, cursor.x, cursor.y);
      const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy);
      placementGhost.container.visible = target !== undefined;
      if (target) {
        const holds = holdsOthers(target, own);
        placementGhost.update(local.pose, own, cell);
        placementGhost.showOpenCells(false);
        placementGhost.showFields([]);
        placementGhost.showPlan([], liveCores(own), dependents(own, cell));
        placementGhost.setNote(!holds, holds ? "Holds others" : recycleNote(target, local.hasCore));
      }
    }
    if (upgrading && local) {
      // How much farther the core under the cursor would reach.
      const own = hulls.of(net.sessionId);
      const cursor = cursorTarget(local, input, renderer);
      const cell = worldToCell(local.pose, cursor.x, cursor.y);
      const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy && canUpgrade(m));
      placementGhost.container.visible = target !== undefined;
      if (target) {
        const level = target.level + 1;
        const raised = own.map((m): NotePart => ({ kind: m.kind, gx: m.gx, gy: m.gy, hp: m.hp, maxHp: m.maxHp, completesAt: m.completesAt, core: m.core, level: m === target ? level : m.level }));
        placementGhost.update(local.pose, raised, cell);
        placementGhost.showOpenCells(true);
        placementGhost.showFields([]);
        placementGhost.showPlan([], liveCores(raised), []);
        if (isCoreType(target.core)) {
          const note = coreNote(target.core, level, own, raised);
          placementGhost.setNote(true, `Level ${level} · ${note.ok ? note.text : coreEffect(target.core, level)}`);
          coreField = { ...cell, reach: subCoreReach(level), color: CORE_COLOR[target.core], covers: coreCovers(target.core, own, raised) };
        }
      }
    }
    if (turning && local) {
      const own = hulls.of(net.sessionId);
      const cursor = cursorTarget(local, input, renderer);
      const cell = worldToCell(local.pose, cursor.x, cursor.y);
      const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy && isFixedGun(m.kind));
      placementGhost.container.visible = target !== undefined;
      if (target) {
        placementGhost.update(local.pose, own, cell);
        placementGhost.showOpenCells(false);
        placementGhost.showPlan([], [], []);
        placementGhost.showFields(gunFields(own, [], target));
        const blind = openShare(target, own) < BLIND_BELOW;
        placementGhost.setNote(!blind, blind ? blockedNote(target.kind) : `${isSaw(target.kind) ? "Cuts" : "Fires"} ${FACING_NAMES[target.facing] ?? "ahead"}`, true);
      }
    }
    if (!(placing && isFixedGun(placing))) placementGhost.showFacing(null);
    placementGhost.showCore(coreField);
    placementGhost.tick(dt);
    if (upgrading && !local?.hasCore) upgrading = false;
    input.releaseClicks = placing !== null || recycling || upgrading || turning;
    hud.inMode = placing !== null || recycling || upgrading || turning;
    hud.canTurn = turning || (placing !== null && isFixedGun(placing)) || hulls.of(net.sessionId).some((m) => isFixedGun(m.kind));
    hud.coreMode = upgrading ? "upgrade" : placing === "subcore" ? coreType : null;

    for (const s of unfinished) s.tickConstruction(serverNow);

    // Recycle-mode visuals: pulse owned modules to make them obvious targets.
    // Pulse uses a sin wave so it's a soft strobe rather than a hard flash.
    if (recycling || upgrading || turning) {
      // The few cores to pick from have to stand out from the rest of the ship.
      const pulse = upgrading || turning ? 0.88 + 0.12 * Math.sin(now / 140) : 0.55 + 0.35 * Math.sin(now / 140);
      const own = hulls.of(net.sessionId);
      for (const s of modules.values()) {
        const able = s.ownerId === net.sessionId && (upgrading ? canUpgrade(s) : turning ? isFixedGun(s.kind) : !holdsOthers(s, own));
        s.view.container.alpha = able ? pulse : 0.35;
      }
    } else {
      // Restore default alpha on exit. Cheap to set every frame; only matters
      // for one frame after the mode flips off.
      for (const s of modules.values()) s.view.container.alpha = 1;
    }
    const raises = hulls.of(net.sessionId).some((m) => m.kind === placing && m.finished && m.upgradesAt <= 0 && upgradeCost(m) !== null);
    hud.modeHint = recycling
      ? isTouch
        ? "Recycle · tap a part or a drone card"
        : "Recycle · [Click] a part or press a drone's key · [Esc] done"
      : turning
        ? isTouch
          ? "Turn · tap a cannon or saw"
          : "Turn · [Click] a cannon or saw · [Esc] done"
      : placing === "subcore"
        ? `${CORE_TYPE_META[coreType].name} core · ${isTouch ? "tap a cell" : "[Click] a cell · [Esc] keep it for later"}`
        : upgrading
        ? `Upgrade · ${isTouch ? "tap" : "[Click]"} a core${isTouch ? "" : " · [Esc] keep it for later"}`
        : placing
        ? isTouch
          ? `${capitalized(moduleName(placing))} · ${raises ? "tap a cell to build, tap or drag yours to upgrade" : "tap or drag to build"}`
          : `${capitalized(moduleName(placing))} · [Click] or drag to build${raises ? ", click or drag yours to upgrade" : ""}${isFixedGun(placing) ? " · [V] turn" : ""} · [Esc] done`
        : "";

    const owned: Record<string, number> = {};
    const launched: Record<string, number> = {};
    fleet = 0;
    for (const u of units.values()) {
      if (u.ownerId !== net.sessionId || u.orphaned) continue;
      fleet++;
      owned[u.kind] = (owned[u.kind] ?? 0) + 1;
      if (!u.docked) launched[u.kind] = (launched[u.kind] ?? 0) + 1;
    }
    if (!sameRecord(hud.launchedCounts, launched)) hud.launchedCounts = launched;
    pushHudUpdates(owned, localModuleCounts, fleet, local, placing);
    const core = local && local.hp > 0 && local.hasCore ? coreUses(local, hulls.of(net.sessionId)) : null;
    const coreKey = JSON.stringify(core);
    if (coreKey !== lastCoreKey) {
      lastCoreKey = coreKey;
      hud.core = core;
    }
    hud.wreckPointer = local && local.hp > 0 ? pointToWreck(local.pose, serverNow) : null;
    hud.derelictPointer = local && local.hp > 0 ? pointToDerelict(local.pose) : null;
    const busy = placing !== null || recycling || upgrading || turning;
    showTip(tips.next(local && local.hp > 0 && !busy ? pilotState(local, hulls.of(net.sessionId), owned, launched) : null, now));
    if (local && local.hp > 0) run.track(shipValue(hulls.of(net.sessionId), owned));
    pushLeaderboard(net);
    hud.isDead = local !== null && local.hp <= 0;
    hud.pruneFeed(now);
  });
}

/** How long a recycled module may take to come off before it is treated as
 *  refused. Well past a slow round trip. */
const RECYCLE_WAIT_MS = 2000;
/** The same for a module that was asked for and hasn't shown up. */
const ORDER_WAIT_MS = 1500;

/** Minimum gap between spawn-refused notices across repeated presses. */
const SPAWN_NOTICE_COOLDOWN_MS = 1500;

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The on-screen explanation for a unit spawn the server would refuse for
 *  lack of supply or minerals, or "" when the spawn should just be sent. */
function spawnRefusal(kind: string, reason: BlockReason | undefined): string {
  if (reason === "supply") {
    return isTouch
      ? "Out of supply. Build Hull for more drones."
      : "Out of supply. Build Hull (Q) for more drones.";
  }
  if (reason === "credits") {
    const cost = UNIT_KIND_META[kind]?.cost ?? 0;
    const name = capitalized(kind);
    return `Not enough minerals. ${name} costs ${cost}.`;
  }
  return "";
}

/** What the ship and its drones cost, in minerals. */
function shipValue(hull: readonly Module[], drones: Record<string, number>): number {
  let value = 0;
  for (const m of hull) value += moduleWorth(m);
  for (const [kind, n] of Object.entries(drones)) value += n * (UNIT_KIND_META[kind]?.cost ?? 0);
  return value;
}

const BEST_SHIP_KEY = "openspace.bestShip";

/** Keeps score of one life for the death screen: how long it lasted, the
 *  ships it destroyed, and the most its own ship was ever worth, next to
 *  this browser's best. */
function createRun() {
  let startedAt = performance.now();
  let peak = 0;
  let best = 0;
  try {
    best = Number(localStorage.getItem(BEST_SHIP_KEY)) || 0;
  } catch {
    // Storage blocked: the best only lasts for this visit.
  }
  return {
    kills: 0,
    start(now: number) {
      startedAt = now;
      peak = 0;
      this.kills = 0;
    },
    track(value: number) {
      if (value > peak) peak = value;
    },
    end(now: number): RunSummary {
      const record = peak > best;
      if (record) {
        best = peak;
        try {
          localStorage.setItem(BEST_SHIP_KEY, String(best));
        } catch {
          // Ignore, as above.
        }
      }
      return { seconds: Math.round((now - startedAt) / 1000), kills: this.kills, peak, best, record };
    },
  };
}

/** A wreck worth no more than this is one lost miner's cargo. */
const MINER_LOAD = UNIT_KIND_META.miner?.cargo ?? 0;


/** Whether losing `m` would cut other modules off from the core. */
function holdsOthers(m: Module, hull: readonly Module[]): boolean {
  return looseModules(hull.filter((other) => other !== m)).length > 0;
}

/** Whether the broken core aboard could go onto this one. */
function canUpgrade(m: Module): boolean {
  return m.kind === "subcore" && m.level > 0 && m.level < MAX_CORE_LEVEL;
}

/** What the core aboard could be used for right now. */
function coreUses(ship: LocalPlayer, hull: readonly Module[]): CoreUses {
  const cores = hull.filter((m) => m.kind === "subcore");
  const full = cores.length >= MAX_SUB_CORES;
  const raisable = cores.filter(canUpgrade);
  const only = raisable.length === 1 ? raisable[0] : undefined;
  let missing = ship.maxHp - ship.hp;
  for (const m of hull) if (m.finished) missing += Math.max(0, m.maxHp - m.hp);
  return {
    place: full ? "limit" : ship.credits < costOf("subcore") ? "credits" : "ok",
    short: Math.max(0, costOf("subcore") - Math.floor(ship.credits)),
    placed: cores.length,
    upgradable: raisable.length,
    upgrade: only && isCoreType(only.core) ? `${CORE_TYPE_META[only.core].name}: ${coreEffect(only.core, only.level + 1)}` : "",
    spare: CORE_TYPES.filter((type) => CORE_TYPE_META[type].scope === "ship" && cores.some((m) => m.core === type)),
    // In tens, so it doesn't flicker as repairs go on.
    mends: Math.min(CORE_HEAL, Math.ceil(missing / 10) * 10),
  };
}

/** What would come off with the sub core on this cell, if there is one. */
function dependents(hull: readonly Module[], cell: HullCell): Module[] {
  const core = hull.find((m) => m.kind === "subcore" && m.gx === cell.gx && m.gy === cell.gy);
  return core ? looseModules(hull.filter((m) => m !== core)) : [];
}

function costOf(kind: string): number {
  return MODULE_KIND_META[kind]?.cost ?? 0;
}

/** Top speed of a ship like this, in percent of a bare core's. */
function speedPercent(hull: readonly MassPart[]): number {
  return Math.round(hullDragFactor(hullWeight(hull)) * 100);
}

/** How building these changes the ship's top speed, once they are done. */
function speedNote(own: readonly Module[], next: readonly HullPart[]): string {
  const now = speedPercent(own);
  const then = speedPercent(withBuilt(own, next));
  return now === then ? "" : `Speed ${now}% → ${then}%`;
}

/** What a click on `m` with its own kind in hand would do, for the cursor.
 *  `busy`: nothing for now, and nothing is wrong. */
function upgradeOffer(m: Module, credits: number): { ok: boolean; busy?: boolean; text: string } {
  if (!m.finished) return { ok: false, busy: true, text: "Building" };
  const next = moduleLevel(m) + 1;
  if (m.upgradesAt > 0) return { ok: false, busy: true, text: `Upgrading to level ${next}` };
  const price = upgradeCost(m);
  if (price === null) return { ok: false, text: "Highest level" };
  if (credits < price) return { ok: false, text: `Level ${next} costs ${price} minerals` };
  const gain = modulePower({ kind: m.kind, level: next }) / modulePower(m);
  const what = { turret: "damage", cannon: "damage", saw: "damage", engine: "thrust", bay: "launches", medbay: "healing", shield: "shield", armor: "HP" }[m.kind] ?? "output";
  return { ok: true, text: `Level ${next} for ${price} · +${Math.round((gain - 1) * 100)}% ${what}` };
}

/** How many parts the shield generator being placed would cover, the core
 *  included and the generator not. */
function coverNote(own: readonly Module[], next: readonly HullPart[]): string {
  const s = next.at(-1);
  if (!s || !MODULE_KIND_META[s.kind]?.shieldCapacity) return "";
  const covered = [{ gx: 0, gy: 0 }, ...withBuilt(own, next)].filter(
    (m) => (m.gx !== s.gx || m.gy !== s.gy) && Math.hypot(m.gx - s.gx, m.gy - s.gy) <= SHIELD_REACH,
  );
  return `Shields ${covered.length} ${covered.length === 1 ? "part" : "parts"}`;
}

/** What recycling `m` would give back. A core just placed comes back as one. */
function recycleNote(m: Module, hasCore: boolean): string {
  const pays = `+${recycleValue(m)}`;
  if (m.kind !== "subcore" || m.finished) return pays;
  return hasCore ? `${pays}, core lost` : `${pays}, core back`;
}

/** What recycling `m` pays, as the server works it out. */
function recycleValue(m: Module): number {
  const cost = moduleWorth(m);
  return m.finished ? moduleRecycleRefund(cost, m.hp / m.maxHp) : cost;
}

function browserStorage(): TipStorage | null {
  try {
    return localStorage;
  } catch {
    return null; // Blocked: just coach every session.
  }
}

/** Below this speed (percent of full) a tip suggests another engine, */
const SLOW_PERCENT = 70;
/** if one would add this much. It does little for a ship slowed by its mass. */
const WORTH_AN_ENGINE = 4;
/** A part this hurt is worth a word about repairs. */
const HURT_BELOW = 0.6;
/** This many times an upgrade's price is minerals to spare. */
const RICH_TIMES = 3;

function pilotState(
  local: LocalPlayer,
  hull: readonly Module[],
  owned: Record<string, number>,
  launched: Record<string, number>,
): PilotState {
  let parts = 0;
  let arms = 0;
  let hurt = false;
  let mends = (owned.repair ?? 0) > 0;
  let upgraded = false;
  let cheapest = Infinity;
  for (const m of hull) {
    if (m.kind !== "engine") parts++;
    if (isGun(MODULE_KIND_META[m.kind])) arms++;
    if (m.kind === "medbay") mends = true;
    if (m.finished && m.hp < m.maxHp * HURT_BELOW) hurt = true;
    if (moduleLevel(m) > 1) upgraded = true;
    cheapest = Math.min(cheapest, upgradeCost(m) ?? Infinity);
  }
  for (const [kind, n] of Object.entries(owned)) {
    const meta = UNIT_KIND_META[kind];
    if (kind === "rammer" || meta?.abilityDamage) arms += n;
  }
  return {
    miners: owned.miner ?? 0,
    minersOut: launched.miner ?? 0,
    parts,
    arms,
    jumped: hud.jumpCooldown > 0,
    slow: hud.speed.percent < SLOW_PERCENT && speedPercent([...hull, { kind: "engine" }]) >= hud.speed.percent + WORTH_AN_ENGINE,
    hurt: hurt && !mends,
    rich: !upgraded && local.credits >= cheapest * RICH_TIMES,
  };
}

/** Wire emote enums to their world-space glyph. The HUD feed uses its
 *  own copy with labels; this one is just the glyph-by-kind lookup
 *  used to spawn the floating bubble effect. */
const EMOTE_GLYPHS: Record<EmoteKind, string> = {
  greet: "👋",
  help: "⚠️",
  attack: "⚔️",
  truce: "🤝",
  thanks: "👍",
  love: "❤️",
  laugh: "😂",
  cry: "😢",
  rip: "💀",
};

/**
 * Build the rank list from the server-broadcast leaderboard map. Counts are
 * authoritative on the server and survive AOI filtering — without that we'd
 * miss every unit a far-away player owns. Walk is O(players) per frame
 * (≤ MAX_PLAYERS_PER_ROOM), so re-allocating each frame is fine.
 */
function pushLeaderboard(net: NetClient) {
  const board = net.getLeaderboard();
  const entries: LeaderboardEntry[] = board.filter((e) => !isPirate(e.id)).map((e) => ({
    id: e.id,
    name: e.name,
    color: e.color,
    fleet: e.unitCount,
    kills: e.kills,
    score: e.kills * SCORE_PER_KILL + e.unitCount,
    isLocal: e.id === net.sessionId,
    isDead: e.isDead,
    alliance: e.alliance,
  }));
  entries.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  // Replacing the array re-renders the list, so only do it on a change.
  const prev = hud.players;
  const same =
    prev.length === entries.length &&
    entries.every((e, i) => {
      const p = prev[i]!;
      return (
        p.id === e.id &&
        p.fleet === e.fleet &&
        p.kills === e.kills &&
        p.isDead === e.isDead &&
        p.alliance === e.alliance &&
        p.name === e.name &&
        p.color === e.color
      );
    });
  if (!same) hud.players = entries;
}

function sameRecord<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  for (const k of ak) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Per-frame: push owned counts, affordability and stats into the HUD.
 */
function pushHudUpdates(
  unitCounts: Record<string, number>,
  moduleCounts: Record<string, number>,
  totalUnits: number,
  local: LocalPlayer | null,
  placing: ModuleKindName | null,
) {
  const ownedByKind: Record<string, number> = { ...unitCounts, ...moduleCounts };

  const credits = local?.credits ?? 0;
  const supplyUsed = local?.supplyUsed ?? 0;
  const supplyCap = local?.supplyCap ?? 0;
  const blocked: Record<string, BlockReason> = {};
  for (const [kind, meta] of Object.entries(UNIT_KIND_META)) {
    if (supplyUsed + meta.supplyCost > supplyCap) blocked[kind] = "supply";
    else if (credits < meta.cost) blocked[kind] = "credits";
  }
  for (const [kind, meta] of Object.entries(MODULE_KIND_META)) {
    if (meta.maxPerPlayer !== undefined && (moduleCounts[kind] ?? 0) >= meta.maxPerPlayer) {
      blocked[kind] = "limit";
    } else if (credits < meta.cost) {
      blocked[kind] = "credits";
    }
  }

  if (!sameRecord(hud.unitCounts, ownedByKind)) hud.unitCounts = ownedByKind;
  if (!sameRecord(hud.blocked, blocked)) hud.blocked = blocked;
  hud.placing = placing;
  hud.fleetSize = totalUnits;
  if (local) {
    hud.hp = local.hp;
    hud.maxHp = local.maxHp;
    hud.shield = local.shield;
    hud.maxShield = local.maxShield;
    hud.supplyUsed = local.supplyUsed;
    hud.supplyCap = local.supplyCap;
  }
}

/** The cursor in the world, or for a thumb on the Jump button with no finger
 *  steering, a point off the bow. */
function steerTarget(local: LocalPlayer, input: InputState, renderer: Renderer): { x: number; y: number } {
  if (isTouch && !input.active && local.prediction.jumping) {
    const { x, y, rotation } = local.pose;
    return { x: x + Math.cos(rotation) * 400, y: y + Math.sin(rotation) * 400 };
  }
  return cursorTarget(local, input, renderer);
}

function cursorTarget(
  local: LocalPlayer,
  input: InputState,
  renderer: Renderer,
): { x: number; y: number } {
  if (!input.active) return local.prediction.position;
  return renderer.camera.screenToWorld(input.screenX, input.screenY);
}

/** Why the server would refuse a module here (see `build-module` in
 *  ArenaRoom); checking first lets the ghost show the reason. */
type PlaceBlock = CellProblem | "credits" | "core" | "limit" | "blocked";

/** An ally who moved further than this between reports jumped. */
const ALLY_LEAP = 500;
const NO_CORE_TEXT = "No core aboard. Kill a pilot with a real ship, or the Dreadnought, or break the derelict.";

const PLACE_BLOCK_TEXT: Record<PlaceBlock, string> = {
  credits: "Not enough minerals",
  core: "One core at a time",
  limit: "Limit reached",
  range: "Out of reach of a core",
  occupied: "Occupied",
  detached: "Must touch your ship",
  blocked: "Something in the way",
};

function placeBlock(
  kind: ModuleKindName,
  cell: HullCell,
  /** The ship as it will be by then, and what is left to spend. */
  own: readonly HullPart[],
  credits: number,
  local: LocalPlayer,
  remotes: Iterable<RemotePlayer>,
  hulls: Hulls,
  asteroids: Iterable<Asteroid>,
): PlaceBlock | null {
  const meta = MODULE_KIND_META[kind];
  if (!meta) return "limit";
  const replaced = hullUnder(own, kind, cell.gx, cell.gy);
  const problem = cellProblem(replaced ? own.filter((m) => m !== replaced) : own, cell.gx, cell.gy);
  if (problem) return problem;
  if (credits + (replaced instanceof Module ? recycleValue(replaced) : 0) < meta.cost) return "credits";
  if (meta.maxPerPlayer !== undefined && own.filter((m) => m.kind === kind).length >= meta.maxPerPlayer) {
    return "limit";
  }
  const at = cellToWorld(local.pose, cell.gx, cell.gy);
  const hits = (x: number, y: number, r: number) => Math.hypot(x - at.x, y - at.y) < r + MODULE_RADIUS;
  for (const a of rockObstacles(asteroids)) if (hits(a.x, a.y, a.radius)) return "blocked";
  for (const r of remotes) {
    if (r.hp <= 0) continue;
    if (hits(r.renderedX, r.renderedY, PLAYER_CONTACT_RADIUS)) return "blocked";
    for (const m of hulls.of(r.id)) if (hits(m.worldX, m.worldY, MODULE_RADIUS)) return "blocked";
  }
  return null;
}

/** Rocks at their current, mined-down size. */
function* rockObstacles(asteroids: Iterable<Asteroid>): Iterable<CircleObstacle> {
  for (const a of asteroids) {
    if (a.salvage) continue; // ships fly over it
    yield { x: a.view.container.x, y: a.view.container.y, radius: a.radius };
  }
}

/** How much farther than touching a ship can be and still matter to the next
 *  few predicted steps. */
const CRASH_LOOKOUT = 250;
/** Closing speed of the hardest crash there is to show. */
const CRASH_HARDEST = 500;
/** A gun that can use less of its field than this is as good as walled in. */
const BLIND_BELOW = 0.08;

/** What each gun on the ship can hit, with `added` in place. */
function gunFields(modules: readonly HullPart[], added: readonly HullPart[], picked?: HullPart) {
  const hull = withBuilt(modules, added);
  return hull
    .filter((m) => isGun(MODULE_KIND_META[m.kind]))
    .map((m) => {
      const reach = MODULE_KIND_META[m.kind]?.bladeReach;
      const blade = reach ? { heading: gunHeading(m), reach } : undefined;
      return { gx: m.gx, gy: m.gy, open: openField(m, hull), bright: added.includes(m) || m === picked, blade };
    });
}

/** Where a shot from `from` at `end` meets the first bubble of `side` that is
 *  over `end`, the way out of the dome there, and whose it is. Null when
 *  nothing covers it, or the shot starts under the same dome. */
function bubbleStop(
  units: Iterable<Unit>,
  side: string,
  from: { x: number; y: number },
  end: { x: number; y: number },
): { x: number; y: number; out: number; color: string } | null {
  const dx = end.x - from.x;
  const dy = end.y - from.y;
  const length2 = dx * dx + dy * dy;
  if (length2 < 1) return null;
  let first = Infinity;
  let hit: { x: number; y: number; out: number; color: string } | null = null;
  for (const u of units) {
    if (!u.bubbleUp || u.ownerId !== side) continue;
    const { x, y } = u.view.container;
    if ((end.x - x) ** 2 + (end.y - y) ** 2 > u.reach ** 2) continue;
    // Where the line from -> end enters the circle: the smaller root.
    const fx = from.x - x;
    const fy = from.y - y;
    const c = fx * fx + fy * fy - u.reach ** 2;
    if (c <= 0) continue;
    const b = fx * dx + fy * dy;
    const root = b * b - length2 * c;
    if (root < 0) continue;
    const t = (-b - Math.sqrt(root)) / length2;
    if (t <= 0 || t >= first) continue;
    first = t;
    const px = from.x + dx * t;
    const py = from.y + dy * t;
    hit = { x: px, y: py, out: Math.atan2(py - y, px - x), color: u.color };
  }
  return hit;
}

/** What to say of a cannon or saw with its own ship in the way. */
function blockedNote(kind: string): string {
  return isSaw(kind) ? "Your ship is in its blade's way" : "Your ship blocks its shots";
}

/** Where a cannon points, by its facing. */
const FACING_NAMES = ["ahead", "to the right", "behind you", "to the left"];

/** Told how to take the derelict apart this far from its ends. */
const NEAR_DERELICT = 350;
const MODULE_BLAST_RADIUS = MODULE_RADIUS * 1.75;
/** Removals this close to the streaming range count as leaving view. It is
 *  more than anything moves between two patches, and well off screen. */
const VIEW_EDGE_MARGIN = 80;

/** Slack on click radii — small units (~9u) are hard to nail at zoom-out,
 *  so each candidate's hit radius is multiplied by this. */
const PICK_PADDING = 1.4;

/**
 * Pick a click target for designation. Iterates enemy units → enemy
 * modules → remote players → asteroids and returns the first hit.
 * Friendly entities (own units / modules / self) are skipped — server
 * would reject them anyway, so we don't bother sending. Returns null
 * when the click hit nothing pickable.
 */
function pickTarget(
  x: number,
  y: number,
  units: Map<string, Unit>,
  modules: Map<string, Module>,
  remotes: Map<string, RemotePlayer>,
  asteroids: Map<string, Asteroid>,
  ownerId: string,
): { id: string } | null {
  // Enemy units first — small + numerous, want them most pickable.
  for (const u of units.values()) {
    if (u.ownerId === ownerId || u.docked) continue;
    const meta = UNIT_KIND_META[u.kind];
    if (!meta) continue;
    const r = meta.contactRadius * PICK_PADDING;
    const dx = u.view.container.x - x;
    const dy = u.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: u.id };
  }
  for (const s of modules.values()) {
    if (s.ownerId === ownerId) continue;
    // No padding: neighbors touch, so slack would pick the wrong one.
    const r = MODULE_RADIUS;
    const dx = s.worldX - x;
    const dy = s.worldY - y;
    if (dx * dx + dy * dy <= r * r) return { id: s.id };
  }
  // Remote player ships (any non-self).
  for (const r of remotes.values()) {
    const rad = PLAYER_CONTACT_RADIUS * PICK_PADDING;
    const dx = r.renderedX - x;
    const dy = r.renderedY - y;
    if (r.hp > 0 && dx * dx + dy * dy <= rad * rad) return { id: r.id };
  }
  // Asteroids last — large rocks otherwise eat clicks meant for the
  // turret sitting on them.
  for (const a of asteroids.values()) {
    const r = a.radius * PICK_PADDING;
    const dx = a.view.container.x - x;
    const dy = a.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: a.id };
  }
  return null;
}

function pushBounded(arr: number[], v: number, max: number) {
  arr.push(v);
  if (arr.length > max) arr.splice(0, arr.length - max);
}

function meanOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

function p99Of(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!;
}

interface DebugInputs {
  frameDtSamples: number[];
  snapshotIntervals: number[];
  snapshotArrivalTimes: number[];
  offsetSamples: number[];
  serverOffset: number | null;
  interpDelayMs: number;
  local: LocalPlayer | null;
  unitsCount: number;
  asteroidsCount: number;
  projectilesCount: number;
  playersCount: number;
  now: number;
}

function collectDebugMetrics(d: DebugInputs): DebugMetrics {
  const frameMean = meanOf(d.frameDtSamples);
  // Snapshots/sec: count arrivals in the last 1000ms window.
  const cutoff = d.now - 1000;
  let snapshotsLastSec = 0;
  for (const t of d.snapshotArrivalTimes) {
    if (t >= cutoff) snapshotsLastSec++;
  }
  const offsetMin = d.offsetSamples.length === 0 ? 0 : Math.min(...d.offsetSamples);
  const offsetMax = d.offsetSamples.length === 0 ? 0 : Math.max(...d.offsetSamples);
  return {
    fps: frameMean > 0 ? 1000 / frameMean : 0,
    frameDtMeanMs: frameMean,
    frameDtP99Ms: p99Of(d.frameDtSamples),
    snapshotIntervalMeanMs: meanOf(d.snapshotIntervals),
    snapshotIntervalP99Ms: p99Of(d.snapshotIntervals),
    snapshotsPerSec: snapshotsLastSec,
    serverOffsetMs: d.serverOffset ?? 0,
    rttSpreadMs: offsetMax - offsetMin,
    interpDelayMs: d.interpDelayMs,
    reconcileDriftU: d.local?.prediction.lastReconcileDrift ?? 0,
    predictionErrorU: d.local?.prediction.errorMagnitude ?? 0,
    pendingInputs: d.local?.prediction.pendingInputCount ?? 0,
    units: d.unitsCount,
    asteroids: d.asteroidsCount,
    projectiles: d.projectilesCount,
    players: d.playersCount,
  };
}
