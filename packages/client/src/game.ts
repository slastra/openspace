import {
  BUILD_INFO,
  MODULE_CELL,
  MODULE_RADIUS,
  ROCK_CELL,
  PLAYER_CONTACT_RADIUS,
  coreBonus,
  modulePower,
  moduleName,
  CORE_TYPE_META,
  isCoreType,
  salvageValue,
  MODULE_KIND_META,
  UNIT_KIND_META,
  hullRadius,
  isSaw,
  gunHeading,
  SAW_OFFSET,
  isDerelict,
  FINE_ORES,
  ORES,
  salvageOres,
  FOCUS_SHOTS,
} from "@openspace/shared";
import { createArenaEvents } from "./arena-events.js";
import { createBuilding } from "./building.js";
import { createImpacts } from "./impacts.js";
import { createScrapes } from "./scrapes.js";
import { createJumps } from "./jumps.js";
import { refuse } from "./notices.js";
import { oreMark } from "./price-marks.js";
import { createPointers } from "./pointers.js";
import { ServerClock } from "./server-clock.js";
import { createSpawnKeys } from "./spawn-keys.js";
import { steerTarget } from "./steering.js";
import type { World } from "./world.js";
import { Renderer } from "./render/renderer.js";
import { InputState } from "./input.js";
import { createAllies } from "./allies.js";
import { createModuleRemovals } from "./module-removals.js";
import { shipValue, coreUses } from "./ship-facts.js";
import { pilotState, pushLeaderboard, sameRecord, pushHudUpdates } from "./hud-sync.js";
import { pickTarget } from "./picking.js";
import { collectDebugMetrics, pushBounded } from "./debug-metrics.js";
import { NetClient } from "./net/client.js";
import { LocalPlayer, RemotePlayer, spawnInvulnAlpha } from "./entities/players.js";
import { Unit, renderUnits } from "./entities/units.js";
import { Rocks } from "./entities/rocks.js";
import { Asteroid, tickAsteroids } from "./entities/asteroids.js";
import { Projectile, renderProjectiles } from "./entities/projectiles.js";
import { Hulls, Module } from "./entities/modules.js";
import { Wreckage, tickWreckages } from "./entities/wreckages.js";
import { resolveRenderedPosition } from "./entities/lookup.js";
import { EffectManager } from "./effects/manager.js";
import { createRespawnPulse } from "./effects/respawn.js";
import { createHaul } from "./effects/haul.js";
import { type Tip, type TipStorage, Tips } from "./onboarding.js";
import type { MovingShip } from "./prediction.js";
import { createBulletPop } from "./effects/bullet-pop.js";
import { createEdgeWatch } from "./arena-edge.js";
import { createRun } from "./run-score.js";
import { bestThreat, saveBestThreat } from "./threat-notes.js";
import { renderWards } from "./render/wards.js";
import { createCoreBlast, createExplosion } from "./effects/explosion.js";
import { createBoardingTally, type BoardingTally } from "./effects/boarding-tally.js";
import { createCreditPopup, createLootPopups } from "./effects/credit-popup.js";
import { createTargetCrosshair, type TargetCrosshair } from "./effects/target-crosshair.js";
import { type BlockHint, createBlockHint } from "./effects/block-hint.js";
import { parseHexColor, shieldTint } from "./render/colors.js";
import { VAGUE, oreInk } from "./render/palette.js";
import { pollBuildInfo } from "./net/build-info-poll.js";
import { isTouch } from "./hud/device.js";
import { Reporter } from "./telemetry.js";
import { sfx } from "./audio.js";
import { DebugOverlay } from "./debug/overlay.js";
import { HealTetherLayer } from "./render/heal-tether.js";
import { MiningParticleLayer } from "./render/mining-particles.js";
import { warmSalvage } from "./render/asteroids.js";
import { Minimap } from "./render/minimap.js";
import { DerelictSign } from "./render/derelict.js";
import { Threats } from "./render/threats.js";
import { WorkSpot } from "./render/work-spot.js";
import { mostOre, pickOre } from "./render/loot.js";
import { hud } from "./hud/hudState.svelte.js";

export interface GameDeps {
  renderer: Renderer;
  input: InputState;
  net: NetClient;
}

/** Size of the pop as a ship breaks up, before its core goes. */
const SHIP_POP = 70;
/** A ship this near to a wreck that goes (from its hull) is who took it. */
const CLAIM_REACH = 90;

/** How much higher or lower than gold each ore ticks as it comes aboard, in
 *  the order of FINE_ORES. */
const ORE_PITCH = [1.12, 1.26, 1.41, 0.84];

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
  const rocks = new Rocks(renderer);
  /** Chunks of the derelict. */
  const asteroids = new Map<string, Asteroid>();
  const projectiles = new Map<string, Projectile>();
  const modules = new Map<string, Module>();
  /** The same modules, grouped into ships. */
  const hulls = new Hulls(renderer);
  /** Modules still under construction; ticked each frame for their bar. */
  const unfinished = new Set<Module>();
  const wreckages = new Map<string, Wreckage>();
  let local: LocalPlayer | null = null;
  /** What the core panel was last told. */
  let lastCoreKey = "null";

  // Modules owned by kind, kept up to date as they come and go.
  const localModuleCounts: Record<string, number> = {};

  // Local crosshair state: the most-recent focusTargetId we've rendered
  // for, and the active crosshair effect tracking it. Updated only when
  // server snapshots report a new focusTargetId, so we don't churn one
  // effect per frame.
  let lastFocusId = "";
  let focusCrosshair: TargetCrosshair | null = null;
  // The ore a click would send the miners at, marked while the cursor is near it.
  let hintId: string | null = null;
  let blockHint: BlockHint | null = null;
  let boarding: BoardingTally | null = null;
  /** Crosshair half-extent when the focused entity isn't currently
   *  visible (out of AOI). Sized for "small ship" so the ring still
   *  reads as a target marker until the real radius comes back. */
  const FOCUS_FALLBACK_RADIUS = 24;

  // Effects layer lives in world space (above the entities) so explosions
  // and spawn pulses pan with the camera.
  const effects = new EffectManager(renderer.world);
  const { fx } = renderer;
  const healTethers = new HealTetherLayer(fx);
  hud.bestThreat = bestThreat();
  const miningParticles = new MiningParticleLayer(fx);
  const run = createRun(browserStorage(), performance.now());
  const edge = createEdgeWatch();
  const threats = new Threats(renderer.app);
  const derelictSign = new DerelictSign(renderer.entities);
  const minimap = new Minimap(renderer.app);
  warmSalvage();
  const world: World = {
    renderer, input, net, effects, minimap, remotes, units, rocks, asteroids, modules, hulls, wreckages,
    get local() {
      return local;
    },
  };
  const impacts = createImpacts(world);
  const frameDtSamples: number[] = [];
  // The record of play the server keeps (telemetry.ts): how it runs here,
  // what throws, and F2 for "that looked wrong".
  const reporter = new Reporter((msg) => net.telemetry(msg));
  reporter.hello({
    agent: navigator.userAgent,
    width: window.innerWidth,
    height: window.innerHeight,
    pixelRatio: window.devicePixelRatio,
    touch: isTouch,
    build: BUILD_INFO.sha,
  });
  window.addEventListener("error", (e) => reporter.failed(e.message, `${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener("unhandledrejection", (e) => reporter.failed(String(e.reason?.message ?? e.reason), String(e.reason?.stack ?? "")));
  document.addEventListener("visibilitychange", () => reporter.pause());
  const playFacts = () => ({
    units: units.size,
    pilots: remotes.size + (local ? 1 : 0),
    parts: hulls.of(net.sessionId).length,
    interpDelayMs: clock.delay.delayMs,
    pending: local?.prediction.pendingInputCount ?? 0,
  });
  const clock = new ServerClock((gapMs) => reporter.snapshot(gapMs));

  const spawnKeys = createSpawnKeys(world, {
    get recycling() {
      return build.recycling;
    },
  });
  input.onKeyTap("F1", () => debug.toggle());
  input.onKeyTap("F2", () => {
    reporter.mark(playFacts());
    hud.pushFeedEntry({ kind: "notice", text: "Marked. The last few seconds are saved for a look", good: true });
  });
  const leaving = createModuleRemovals({
    net,
    renderer,
    effects,
    hulls,
    shipOf: (id) => (id === net.sessionId ? local : remotes.get(id)),
  });
  const build = createBuilding(world, leaving);
  // On top of all that is in the world; F1 toggles it.
  const debug = new DebugOverlay(renderer.world);

  // Hold Space to charge a jump, let go to make it (see shared/jump.ts).
  // Charging also calls the drones in.
  input.onKeyTap("Space", () => {
    if (!local || local.hp <= 0) return;
    build.cancel();
    if (hud.speed.limping) return refuse("No engine to jump with. Build one.");
    local.prediction.pressJump();
  });
  input.onKeyUp("Space", () => local?.prediction.releaseJump());
  // Losing focus lets go of every key, and shouldn't fling the ship. Added
  // after the listener in input.ts, so it has the last word.
  window.addEventListener("blur", () => local?.prediction.cancelJump());
  // Scroll to zoom (clamped to what the server streams; see camera.ts).
  // Over the map it is the map that zooms, a step for each notch.
  const zoomMap = (by: number) => {
    minimap.zoom(by);
    hud.mapZoom = minimap.zooms;
  };
  hud.mapZoom = minimap.zooms;
  let mapWheel = 0;
  renderer.app.canvas.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      if (!minimap.covers(ev.clientX, ev.clientY)) return renderer.camera.zoomBy(Math.exp(-ev.deltaY * 0.0015));
      // A touchpad sends many small ones: they add up to a step.
      mapWheel += ev.deltaMode === 0 ? ev.deltaY : ev.deltaY * 40;
      if (Math.abs(mapWheel) < 60) return;
      zoomMap(mapWheel);
      mapWheel = 0;
    },
    { passive: false },
  );
  for (const key of ["Equal", "NumpadAdd"]) input.onKeyTap(key, () => zoomMap(-1));
  for (const key of ["Minus", "NumpadSubtract"]) input.onKeyTap(key, () => zoomMap(1));
  input.onPinch((factor) => renderer.camera.zoomBy(factor));
  input.onKeyTap("KeyN", () => {
    sfx.toggle("music");
    hud.sound.music = sfx.level("music");
  });
  input.onKeyTap("KeyM", () => {
    sfx.toggle("fx");
    hud.sound.fx = sfx.level("fx");
  });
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
      if (Math.hypot(r.renderedX - at.x, r.renderedY - at.y) < reach) out.push(r.solid(clock.latest));
    }
    return out;
  };

  const scrapes = createScrapes(fx);
  /** Saws that are biting, for the sound of it. A saw bites five times a
   *  second, so one counts as cutting for a little longer than that. */
  const sawing = new WorkSpot();
  const SAW_LINGERS = 320;
  /** Ships that can be seen to scrape along a rock. */
  function* scraping() {
    if (local && local.hp > 0) yield { id: local.id, pose: local.pose, hull: hulls.of(local.id) };
    for (const r of remotes.values()) {
      if (r.hp > 0 && !isDerelict(r.id)) yield { id: r.id, pose: { x: r.renderedX, y: r.renderedY, rotation: r.renderedRotation }, hull: hulls.of(r.id) };
    }
  }

  /** Living drones the player owns, in and out of the ship, as of last frame. */
  let fleet = 0;

  function showTip(tip: Tip | null) {
    const shown = hud.tip;
    if (tip?.id !== shown?.id || tip?.done !== shown?.done) hud.tip = tip;
    hud.rockPointer = local && tip?.id === "rock" && !tip.done ? pointers.toRock(local.pose) : null;
  }

  const pointers = createPointers(world, derelictSign);
  const allies = createAllies({
    hud, net, input, remotes, minimap, wayTo: pointers.wayTo,
    play: (sound) => sfx.play(sound),
    ring: (at, color) => effects.add(createRespawnPulse(fx, at.x, at.y, color)),
  });
  const jumps = createJumps(world, allies.inTruce, () => clock.latest);
  const events = createArenaEvents(world, { allies, derelictSign, impacts, scored: () => run.kills++ });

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
      const spot = rocks.placeOf(focusId);
      if (spot) return spot;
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
    if (rocks.placeOf(id)) return ROCK_CELL / 2;
    return FOCUS_FALLBACK_RADIUS;
  }

  input.onClick((sx, sy) => {
    const at = renderer.camera.screenToWorld(sx, sy);
    if (build.click(at)) return;
    // Default click: designate a focus target. Picks the topmost enemy
    // entity (unit > module > remote player) under the cursor, then
    // falls through to asteroids. Empty pick clears the focus.
    const picked = pickTarget(at.x, at.y, units, modules, remotes, asteroids, rocks, net.sessionId);
    const owner = picked && (units.get(picked.id)?.ownerId ?? modules.get(picked.id)?.ownerId ?? picked.id);
    if (owner && remotes.get(owner)?.ally) return refuse(`${remotes.get(owner)!.name} is your ally.`);
    if (owner && allies.inTruce(owner)) return refuse("You have a truce for a few more seconds.");
    net.designateTarget(picked?.id ?? "");
  });

  net.setHandlers({
    onLocalSpawn(snap) {
      clock.observe(snap.serverTime);
      // Prediction moves the hull out of rocks exactly as the server does;
      // without them, every contact would end in a correction.
      local = new LocalPlayer(snap, renderer, hulls, () => rocks.grids(), solidShips);
      renderer.camera.setTarget(snap.x, snap.y);
    },
    onLocalUpdate(snap) {
      clock.observe(snap.serverTime);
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
        jumps.reset();
        // Placing holds the ship still; don't carry that into the next one.
        build.cancel();
        // The kill event follows this patch and fills in killedBy.
        hud.killedBy = null;
        hud.lastRun = run.end(performance.now());
        hud.wreckDrones = fleet;
        hud.wreckCredits = local.credits + salvageValue(hulls.of(net.sessionId));
        const { jade, cobalt, ruby, iron } = local;
        const ores = { jade, cobalt, ruby, iron };
        salvageOres(hulls.of(net.sessionId), ores);
        hud.wreckOres = FINE_ORES.map((ore) => ores[ore]);
        hud.diedAt = performance.now();
      }
      if (snap.hasCore && !local.hasCore && !justRespawned) {
        hud.pushFeedEntry({ kind: "notice", text: "You picked up a broken core. Repair it, upgrade with it, or use it to heal" });
        sfx.play("core");
      }
      if (justRespawned) {
        build.cancel(); // a build key pressed while dead
        run.start(performance.now());
        edge.reset();
        effects.add(createRespawnPulse(fx, snap.x, snap.y, snap.color));
        local.ship.container.visible = true;
        sfx.play("respawn");
      }
      if (snap.crashCount !== local.crashCount && !justRespawned) impacts.crash(snap, true);
      local.applyServerUpdate(snap);
      syncFocusCrosshair(snap.focusTargetId, snap.color);
    },
    onRemoteAdd(snap) {
      clock.observe(snap.serverTime);
      remotes.set(snap.id, new RemotePlayer(snap, renderer, hulls, net.sessionId));
    },
    onRemoteUpdate(snap) {
      clock.observe(snap.serverTime);
      const r = remotes.get(snap.id);
      if (!r) return;
      const justDied = r.hp > 0 && snap.hp <= 0;
      const justRespawned = snap.deathCount > r.deathCount;
      if (snap.hp < r.hp && !justDied) impacts.hit(r.renderedX, r.renderedY, r.color);
      if (justDied) {
        effects.add(createExplosion(fx, r.renderedX, r.renderedY, SHIP_POP, r.color));
        impacts.rumble(r.renderedX, r.renderedY, 6);
        sfx.play("explode", { x: r.renderedX, y: r.renderedY, volume: 1.6 });
        r.ship.container.visible = false;
      }
      if (snap.jumpCount !== r.jumpCount && !justRespawned) {
        jumps.show({ x: r.renderedX, y: r.renderedY }, snap, hulls.of(r.id), r.color);
      }
      if (justRespawned) {
        effects.add(createRespawnPulse(fx, snap.x, snap.y, snap.color));
        r.ship.container.visible = true;
      }
      if (snap.crashCount !== r.crashCount && !justRespawned) impacts.crash(snap, false);
      r.applyServerUpdate(snap);
    },
    onRemoteRemove(sessionId) {
      const r = remotes.get(sessionId);
      if (!r) return;
      // The player left the game: fire one death burst at last seen pos.
      if (r.hp > 0) {
        impacts.onRemoved(r.renderedX, r.renderedY, () =>
          effects.add(createCoreBlast(fx, r.renderedX, r.renderedY, r.color, 210)),
        );
      }
      r.destroy(renderer);
      remotes.delete(sessionId);
    },
    onSnapshot(serverTime) {
      // Advances the snapshot clock even when nothing in view changed, so
      // interpolators can tell a still entity from a late stream.
      clock.observe(serverTime);
    },
    onUnitAdd(snap) {
      clock.observe(snap.serverTime);
      units.set(snap.id, new Unit(snap, renderer));
      if (snap.ownerId === net.sessionId) {
        sfx.play("spawn", { volume: 0.7 });
        if (snap.docked && !boarding?.bump(snap.kind)) {
          boarding = createBoardingTally(snap.kind, () => {
            const at = local?.pose ?? { x: snap.x, y: snap.y };
            // Open cells are outlined around the hull while placing.
            const clear = hullRadius(hulls.of(net.sessionId)) + (build.placing ? MODULE_CELL : 0) + 14;
            return { x: at.x, y: at.y - clear };
          });
          effects.add(boarding);
        }
      }
    },
    onUnitUpdate(snap) {
      clock.observe(snap.serverTime);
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
          // In the color of what it carried.
          effects.add(createCreditPopup(u.view.container.x, u.view.container.y, Math.round(landed), 0.6, u.cargoOre));
          effects.add(createHaul(fx, u.view.container.x, u.view.container.y, 5, 12, () => local?.pose ?? snap, ORES.map((_, ore) => (ore === u.cargoOre ? 1 : 0))));
        }
      }
      // fireCount increase = the server just fired this unit's ability.
      // For hitscan kinds (laser) we render a beam; projectile kinds (gunner)
      // already get their visual via the projectile snapshot stream, so we
      // skip the beam to avoid drawing both.
      const meta = UNIT_KIND_META[u.kind];
      const isHitscan = !!meta && meta.abilityRange !== undefined && !meta.projectileSpeed;
      if (isHitscan && snap.fireCount !== u.lastFireCount && snap.targetId) {
        // A focused laser's beam thickens the longer it keeps to one target,
        // as its damage does on the server.
        u.focusShots = u.focusOn === snap.targetId ? Math.min(FOCUS_SHOTS, u.focusShots + 1) : 0;
        u.focusOn = snap.targetId;
        const focus = (u.stats.focus * u.focusShots) / FOCUS_SHOTS;
        impacts.beam(u.view.container, snap.targetId, u.stats.range, u.color, 1, 1 + focus * 0.9);
      }
      if (snap.hp < u.hp) impacts.hit(u.view.container.x, u.view.container.y, u.color);
      u.applyServerUpdate(snap);
      u.lastFireCount = snap.fireCount;
    },
    onUnitRemove(id) {
      const u = units.get(id);
      if (!u) return;
      // Visual explosion sized to the kind's actual AOE radius — players can
      // see exactly how much area each death threatens.
      const radius = u.stats.blastRadius;
      const { x, y } = u.view.container;
      if (!u.docked) {
        impacts.onRemoved(x, y, () => {
          effects.add(createExplosion(fx, x, y, radius, u.color));
          sfx.play("explode", { x, y, volume: radius > 0 ? 1 : 0.5 });
        });
      }
      u.destroy(renderer);
      units.delete(id);
    },
    onRock: (rock) => rocks.add(rock),
    onRockBlocks(change) {
      const lost = rocks.change(change, fx);
      if (lost) sfx.play("rockBreak", { x: lost.x, y: lost.y, volume: Math.min(1, 0.25 + lost.count / 25) });
    },
    onRockGone: ({ id }) => rocks.remove(id),
    onGiants({ giants }) {
      rocks.giants = giants;
    },
    onAsteroidAdd(snap) {
      clock.observe(snap.serverTime);
      asteroids.set(snap.id, new Asteroid(snap, renderer));
    },
    onAsteroidUpdate(snap) {
      clock.observe(snap.serverTime);
      asteroids.get(snap.id)?.applyServerUpdate(snap);
    },
    onAsteroidRemove(id) {
      const a = asteroids.get(id);
      if (!a) return;
      // Asteroid colour palette differs from player colours; pick a warm
      // earthy hex so the burst looks like dust+rock, not team paint.
      const { x, y } = a.view.container;
      const r = a.fullRadius;
      impacts.onRemoved(x, y, () => impacts.rockCrumbles(x, y, r));
      a.destroy(renderer);
      asteroids.delete(id);
    },
    onProjectileAdd(snap) {
      clock.observe(snap.serverTime);
      const shot = new Projectile(snap);
      projectiles.set(snap.id, shot);
      sfx.play(shot.heavy ? "cannon" : "gun", { x: snap.x, y: snap.y });
      fx.muzzle(snap.x, snap.y, shot.angle, shot.heavy ? 15 : 6, parseHexColor(snap.color));
      if (shot.heavy) fx.smoke(snap.x, snap.y, 3, 9, 30);
    },
    onProjectileUpdate(snap) {
      clock.observe(snap.serverTime);
      projectiles.get(snap.id)?.applyServerUpdate(snap);
    },
    onProjectileRemove(id) {
      const p = projectiles.get(id);
      if (!p) return;
      // Compute position at the current server time so the pop lands where
      // the server actually killed the projectile (the view's x/y is from
      // the previous render frame and could be a tick behind).
      const pos = p.positionAt(clock.at(performance.now()));
      if (p.heavy) {
        fx.blast(pos.x, pos.y, 34, VAGUE.amber);
        impacts.rumble(pos.x, pos.y, 3);
        sfx.play("explode", { x: pos.x, y: pos.y, volume: 0.7 });
      } else {
        // Flak: it goes off where it lands, and the ring is how far that reaches.
        if (p.flak > 0) {
          fx.emit({ x: pos.x, y: pos.y, life: 0.22, size: p.flak * 0.8, endSize: p.flak * 2, color: VAGUE.amber, alpha: 0.45 });
          fx.sparks(pos.x, pos.y, 7, VAGUE.amber, 190, 0, Math.PI * 2);
        }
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
        sfx.play("levelUp", { x: s.worldX, y: s.worldY });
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
          sawing.mark(s.id, at.x, at.y, SAW_LINGERS);
        }
        if (s.kind === "cannon" && s.ownerId === net.sessionId) renderer.camera.shake(1.6 + 0.8 * modulePower(s));
      }
      if (snap.fireCount !== s.lastFireCount && snap.targetId) {
        const meta = MODULE_KIND_META[s.kind];
        const end = impacts.beam({ x: s.worldX, y: s.worldY }, snap.targetId, meta?.abilityRange ?? 0, s.color, 1.3 * modulePower(s), modulePower(s));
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
      if (snap.hp < s.hp) impacts.hit(s.worldX, s.worldY, s.color);
      s.applyServerUpdate(snap);
      s.lastFireCount = snap.fireCount;
    },
    onModuleRemove(id) {
      const s = modules.get(id);
      if (!s) return;
      leaving.removed(s);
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
      const { x, y } = w.view.container;
      effects.add(createBulletPop(x, y, `#${oreInk(mostOre(w.held)).main.toString(16).padStart(6, "0")}`));
      if (!w.core) {
        // Whoever claimed it is right there; one that ran out just scatters.
        const claimer = [local, ...remotes.values()].find((s) => s && s.hp > 0 && Math.hypot(s.pose.x - x, s.pose.y - y) < hullRadius(hulls.of(s.id)) + CLAIM_REACH);
        if (claimer) {
          effects.add(createHaul(fx, x, y, 14, 34, () => claimer.pose, w.held));
          // Their own haul, said in numbers: each ore in its color.
          if (claimer === local) for (const popup of createLootPopups(x, y - w.halfSize, w.held)) effects.add(popup);
        } else {
          for (let i = 0; i < 12; i++) fx.chips(x, y, 1, oreInk(pickOre(w.held, Math.random())).main, 170, 5);
        }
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
    onEvent: events.hear,
  });

  let lastFrame = performance.now();
  let lastCredits = -1;
  const tips = new Tips(isTouch, browserStorage());
  hud.skipTip = () => tips.skip(performance.now());
  let lastDebugPush = 0;
  renderer.app.ticker.add(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    impacts.nextFrame();
    lastFrame = now;
    const serverNow = clock.at(now);

    spawnKeys.tick(now);

    if (local) {
      // Once a frame, however many snapshots came in since the last: only the
      // newest counts, and replaying for each made a slow frame slower still.
      local.reconcile();
      if (local.hp > 0) {
        // While in placement or recycle mode the cursor is the targeting
        // reticle, not a steering input; freeze the ship by pointing input
        // at its own current location (inside the input deadzone → zero
        // desired velocity).
        const target = build.busy
          ? local.prediction.position
          : steerTarget(local, input, renderer);
        const stepped = local.step(dt, target, serverNow);
        for (const i of stepped.inputs) net.send(i);
        const jumped = local.prediction.takeJump();
        if (jumped) {
          renderer.camera.glide(jumped.to.x - jumped.from.x, jumped.to.y - jumped.from.y);
          renderer.camera.shake(5);
          jumps.show(jumped.from, jumped.to, hulls.of(local.id), local.color);
        }
        jumps.charge(local, target);
        renderer.camera.setTarget(stepped.x, stepped.y);
      } else {
        // Dead: keep the camera anchored on the wreckage so the player can
        // see what happened (and where to come back to claim it themselves).
        local.ship.updateMotion(dt);
        renderer.camera.setTarget(local.prediction.position.x, local.prediction.position.y);
      }
    }
    renderer.camera.setCloseUp(isTouch && build.busy);
    renderer.camera.apply();
    sfx.setListener(renderer.camera.x, renderer.camera.y, renderer.app.screen.width);

    renderer.vignette.tick(dt, local && local.hp > 0 ? (local.hp / local.maxHp < LOW_CORE ? 1 - 0.6 * (local.hp / local.maxHp / LOW_CORE) : 0) : 0);
    clock.delay.advance(dt);
    const renderTime = serverNow - clock.delay.delayMs;
    for (const r of remotes.values()) r.render(renderTime, serverNow, dt, clock.latest);
    if (local) {
      hulls.setPose(local.id, local.pose, spawnInvulnAlpha(local.invulnerableUntil, serverNow), local.hp > 0);
    }
    for (const r of remotes.values()) {
      if (local && local.hp > 0 && r.hp > 0) r.keepClearOf(local.pose, hulls.of(local.id));
      hulls.setPose(r.id, r.pose, spawnInvulnAlpha(r.invulnerableUntil, serverNow), r.hp > 0);
    }
    impacts.showRemovals();
    leaving.show();
    events.sumUpParts();
    build.settle(now);
    renderer.camera.setHull(hullRadius(hulls.of(net.sessionId)));
    leaving.forget(now);
    renderUnits(units, renderTime, clock.latest, dt, fx);
    renderProjectiles(projectiles, serverNow, fx);
    hulls.tick(dt, fx);
    rocks.tick(dt, fx, hud.oreFirst);
    const over = !isTouch && input.active && local && local.hp > 0 && !build.busy ? renderer.camera.screenToWorld(input.screenX, input.screenY) : null;
    const spot = over ? rocks.spotAt(over.x, over.y) : null;
    const place = spot && spot !== lastFocusId ? rocks.placeOf(spot) : null;
    const ore = place && place.grid.ore[place.cell]! > 0 ? place : null;
    const nextHint = ore ? spot : null;
    if (nextHint !== hintId) {
      blockHint?.requestFadeOut();
      blockHint = null;
      hintId = nextHint;
      if (ore) {
        blockHint = createBlockHint(ore.x, ore.y, ROCK_CELL, oreInk(ore.grid.kind[ore.cell]!).bright);
        effects.add(blockHint);
      }
    }
    scrapes.tick(dt, scraping(), () => rocks.grids());
    tickAsteroids(asteroids, dt, fx);
    tickWreckages(wreckages, dt, serverNow, fx);
    renderWards(remotes, (id) => hullRadius(hulls.of(id)), now / 1000, fx);
    healTethers.render(units, modules, local, remotes, net.sessionId, now / 1000);
    miningParticles.render(rocks, asteroids, units, local, remotes.values(), hulls, dt);
    sfx.loop("mine", miningParticles.work.strength, miningParticles.work.x, miningParticles.work.y);
    sfx.loop("repair", healTethers.work.strength, healTethers.work.x, healTethers.work.y);
    sfx.loop("engine", local && local.hp > 0 ? local.ship.burn : 0);
    sawing.settle();
    sfx.loop("sawing", sawing.strength * 2, sawing.x, sawing.y);
    const scrape = scrapes.loudest(renderer.camera.x, renderer.camera.y);
    sfx.loop("scrape", scrape.strength, scrape.x, scrape.y);
    const wreck = derelictSign.current;
    if (wreck && local && local.hp > 0) events.nearDerelict(wreck, local.pose);
    derelictSign.render(isDerelict(modules.get(lastFocusId)?.ownerId ?? lastFocusId));
    minimap.derelict = wreck;
    allies.track(now, dt, local?.pose ?? null);
    threats.render(remotes.values(), renderer.camera, local !== null && local.hp > 0);
    minimap.render(
      rocks,
      units.values(),
      wreckages.values(),
      local,
      net.sessionId,
      remotes.values(),
      renderer.camera,
    );
    effects.update(dt);
    fx.update(dt);
    debug.render(local, remotes, units, rocks, asteroids, modules, net.sessionId);

    // F1 debug metrics: only refresh the panel when the overlay is on, and
    // throttle to 4Hz so the numbers are readable instead of vibrating.
    pushBounded(frameDtSamples, dt * 1000, 60);
    if (!document.hidden) reporter.frame(now, dt * 1000, local?.prediction.lastReconcileDrift ?? 0, local?.prediction.errorMagnitude ?? 0, playFacts);
    if (debug.isEnabled()) {
      if (now - lastDebugPush > 250) {
        lastDebugPush = now;
        hud.debug = collectDebugMetrics({
          frameDtSamples,
          snapshotIntervals: clock.intervals,
          snapshotArrivalTimes: clock.arrivals.slice(),
          offsetSamples: clock.offsets,
          serverOffset: clock.offset,
          interpDelayMs: clock.delay.delayMs,
          local,
          unitsCount: units.size,
          asteroidsCount: rocks.byId.size,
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
    if (local) {
      const ship = local;
      hud.fleet = ship.fleet;
      const ores = FINE_ORES.map((ore) => ship[ore]);
      if (ores.some((n, i) => n !== hud.ores[i])) {
        // Each ore ticks at its own pitch.
        const gained = ores.findIndex((n, i) => n > hud.ores[i]!);
        if (gained >= 0) sfx.play("mineral", { rate: ORE_PITCH[gained] });
        hud.setOres(ores);
      }
      if (ship.oreFirst !== hud.oreFirst) {
        hud.oreFirst = ship.oreFirst;
        // The counters are where it shows, and where it is taken back.
        if (ship.oreFirst > 0) hud.oresKnown = true;
        hud.pushFeedEntry({ kind: "notice", about: "ore-first", good: ship.oreFirst > 0, text: ship.oreFirst > 0 ? `Miners take ${oreMark(ORES[ship.oreFirst]!, ORES[ship.oreFirst]!)} first` : "Miners take whatever ore is nearest" });
      }
    }

    build.render(dt, now);
    for (const s of unfinished) s.tickConstruction(serverNow);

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
    pushHudUpdates(owned, localModuleCounts, fleet, local, build.placing);
    const core = local && local.hp > 0 && local.hasCore ? coreUses(local, hulls.of(net.sessionId)) : null;
    const coreKey = JSON.stringify(core);
    if (coreKey !== lastCoreKey) {
      lastCoreKey = coreKey;
      hud.core = core;
    }
    hud.wreckPointer = local && local.hp > 0 ? pointers.toWreck(local.pose, serverNow) : null;
    hud.derelictPointer = local && local.hp > 0 ? pointers.toDerelict(local.pose) : null;
    showTip(tips.next(local && local.hp > 0 && !build.busy ? pilotState(local, hulls.of(net.sessionId), owned, launched, rocks.isBigNear(local.pose, 500), rocks.isOreNear(local.pose, 700)) : null, now));
    if (local && local.hp > 0) run.track(shipValue(hulls.of(net.sessionId), owned));
    if (local && local.hp > 0 && edge.check(local.pose, hullRadius(hulls.of(net.sessionId)))) {
      hud.pushFeedEntry({ kind: "notice", text: "Turn back. The edge of the arena destroys whatever touches it." });
      sfx.play("alarm");
    }
    pushLeaderboard(net);
    hud.threat = net.threat;
    if (hud.threat > hud.bestThreat) {
      hud.bestThreat = hud.threat;
      saveBestThreat(hud.threat);
    }
    hud.isDead = local !== null && local.hp <= 0;
    hud.pruneFeed(now);
  });
}

function browserStorage(): TipStorage | null {
  try {
    return localStorage;
  } catch {
    return null; // Blocked: just coach every session.
  }
}

/** How much farther than touching a ship can be and still matter to the next
 *  few predicted steps. */
const CRASH_LOOKOUT = 250;
