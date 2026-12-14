import {
  BASE_CLAIM_RADIUS_U,
  EmoteKind,
  SPAWN_BUBBLE_RADIUS_U,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  PLAYER_CONTACT_RADIUS,
  STRUCTURE_KIND_META,
  UNIT_SPAWN_COOLDOWN_MS,
  StructureKindName,
  UNIT_KIND_META,
  snapToGrid,
} from "@openspace/shared";
import { Renderer } from "./render/renderer.js";
import { InputState } from "./input.js";
import { NetClient } from "./net/client.js";
import { LocalPlayer, RemotePlayer } from "./entities/players.js";
import { Unit, renderUnits } from "./entities/units.js";
import { InterpolationDelay } from "./interpolation.js";
import { Asteroid, tickAsteroids } from "./entities/asteroids.js";
import { Projectile, renderProjectiles } from "./entities/projectiles.js";
import { Structure } from "./entities/structures.js";
import { Wreckage, tickWreckages } from "./entities/wreckages.js";
import { resolveRenderedPosition } from "./entities/lookup.js";
import { createPlacementGhost } from "./render/structures.js";
import { EffectManager } from "./effects/manager.js";
import { createDeathBurst } from "./effects/death.js";
import { createRespawnPulse } from "./effects/respawn.js";
import { createBeam } from "./effects/beam.js";
import { createBulletPop } from "./effects/bullet-pop.js";
import { createEmoteBubble } from "./effects/emote-bubble.js";
import { createExplosion } from "./effects/explosion.js";
import { createCreditPopup } from "./effects/credit-popup.js";
import { createTargetCrosshair, type TargetCrosshair } from "./effects/target-crosshair.js";
import { parseHexColor } from "./render/colors.js";
import { pollBuildInfo } from "./net/build-info-poll.js";
import { isTouch } from "./hud/device.js";
import { sfx } from "./audio.js";
import { createHitSpark } from "./effects/hit-spark.js";
import { BUILD_INFO } from "@openspace/shared";
import { DebugOverlay } from "./debug/overlay.js";
import { HealTetherLayer } from "./render/heal-tether.js";
import { MiningParticleLayer } from "./render/mining-particles.js";
import { Minimap } from "./render/minimap.js";
import { hud, SCORE_PER_KILL, type BlockReason, type LeaderboardEntry, type DebugMetrics } from "./hud/hudState.svelte.js";

export interface GameDeps {
  renderer: Renderer;
  input: InputState;
  net: NetClient;
}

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
  const structures = new Map<string, Structure>();
  /** Structures still under construction; ticked each frame for their bar. */
  const unfinished = new Set<Structure>();
  const wreckages = new Map<string, Wreckage>();
  let local: LocalPlayer | null = null;
  /** Active build mode: structure kind name to place on next click, or null. */
  let placing: StructureKindName | null = null;
  /** True while the player is in recycle mode (X). Click an owned structure
   *  to reclaim it for a partial refund. Esc / right-click cancels. */
  let recycling = false;

  // Incremental kind counters for the local player. Updated only on
  // entity add/remove (own units + structures), read each frame by the
  // build HUD. Replaces the per-frame walk over the AOI-trimmed local
  // state — same result, no allocation churn or filter re-traversal.
  // Other-player counts aren't tracked here; the build HUD only ever
  // shows local owned counts.
  const localUnitCounts: Record<string, number> = {};
  const localStructureCounts: Record<string, number> = {};

  // Local crosshair state: the most-recent focusTargetId we've rendered
  // for, and the active crosshair effect tracking it. Updated only when
  // server snapshots report a new focusTargetId, so we don't churn one
  // effect per frame.
  let lastFocusId = "";
  let focusCrosshair: TargetCrosshair | null = null;
  /** Crosshair half-extent when the focused entity isn't currently
   *  visible (out of AOI). Sized for "small ship" so the ring still
   *  reads as a target marker until the real radius comes back. */
  const FOCUS_FALLBACK_RADIUS = 24;
  let localUnitTotal = 0;

  // Effects layer lives in world space (above the entities) so explosions
  // and spawn pulses pan with the camera.
  const effects = new EffectManager(renderer.world);
  // Impact sparks + tick sound for anything taking damage, capped per
  // frame so a 200-drone brawl stays readable (and cheap).
  const MAX_SPARKS_PER_FRAME = 10;
  let sparksThisFrame = 0;
  const hitFeedback = (x: number, y: number, color: string) => {
    if (sparksThisFrame >= MAX_SPARKS_PER_FRAME) return;
    sparksThisFrame++;
    effects.add(createHitSpark(x, y, color));
    sfx.play("hit", { x, y, volume: 0.5 });
  };
  // Heal tethers sit between effects and entities — visible above ships so
  // you can clearly see who's being patched up, but under burst FX.
  const healTethers = new HealTetherLayer(renderer.world);
  const miningParticles = new MiningParticleLayer(renderer.world);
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
  const lastSpawnSentAt = new Map<string, number>();
  /** Spawn keys whose current press has already explained why it's refused. */
  const spawnNoticed = new Set<string>();
  let lastSpawnNoticeAt = -Infinity;
  input.onKeyTap("F1", () => debug.toggle());
  // Spacebar: tap = recall fleet AND start sustained dash thrust. Hold to
  // keep dashing — every owned unit takes engine-wash damage while held.
  // Release to stop. `dashHeld` is stamped onto every input sent while held.
  let dashHeld = false;
  input.onKeyTap("Space", () => {
    dashHeld = true;
    net.recall();
  });
  input.onKeyUp("Space", () => {
    dashHeld = false;
  });
  const BUILD_BINDINGS: ReadonlyArray<readonly [string, StructureKindName]> = [
    ["KeyQ", "base"],
    ["KeyW", "supply"],
    ["KeyE", "turret"],
    ["KeyR", "wall"],
    ["KeyT", "medbay"],
  ];
  for (const [key, kind] of BUILD_BINDINGS) {
    input.onKeyTap(key, () => {
      placing = placing === kind ? null : kind;
      if (placing) {
        recycling = false;
        placementGhost.setKind(placing);
      }
      placementGhost.container.visible = placing !== null;
    });
  }
  input.onKeyTap("KeyX", () => {
    recycling = !recycling;
    if (recycling) {
      placing = null;
      placementGhost.container.visible = false;
    }
  });
  const cancelModes = () => {
    placing = null;
    placementGhost.container.visible = false;
    recycling = false;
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
  input.onKeyTap("KeyM", () => {
    hud.muted = sfx.toggleMute();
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

  /** Reconcile the active crosshair to the server's focusTargetId.
   *  Called from each `onLocalUpdate` snapshot. Spawns a new crosshair
   *  on focus change, requests fadeout on the prior one, and no-ops
   *  when the id is unchanged. */
  /** Whether the local player owns a finished base. Walks structures only
   *  while they own one at all. */
  function localBaseReady(): boolean {
    if (!localStructureCounts.base) return false;
    for (const s of structures.values()) {
      if (s.kind === "base" && s.ownerId === net.sessionId && s.finished) return true;
    }
    return false;
  }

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
      return resolveRenderedPosition(focusId, local, net.sessionId, remotes, units, structures);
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
    const s = structures.get(id);
    if (s) return STRUCTURE_KIND_META[s.kind]?.halfExtent ?? 30;
    if (remotes.has(id)) return PLAYER_CONTACT_RADIUS;
    const a = asteroids.get(id);
    if (a) return a.radius;
    return FOCUS_FALLBACK_RADIUS;
  }

  input.onClick((sx, sy) => {
    const world = renderer.camera.screenToWorld(sx, sy);
    if (recycling) {
      const target = pickOwnedStructure(world.x, world.y, structures, net.sessionId);
      if (target) {
        net.recycleStructure(target.id);
        cancelModes();
      }
      return;
    }
    if (placing) {
      const snapX = snapToGrid(world.x);
      const snapY = snapToGrid(world.y);
      if (placeBlock(placing, snapX, snapY, local, remotes, structures, net.sessionId)) {
        // Stay in placement mode so the reason under the ghost is readable.
        placementGhost.reject();
        sfx.play("deny");
        return;
      }
      net.buildStructure(placing, world.x, world.y);
      cancelModes();
      return;
    }
    // Default click: designate a focus target. Picks the topmost enemy
    // entity (unit > structure > remote player) under the cursor, then
    // falls through to asteroids. Empty pick clears the focus.
    const picked = pickTarget(world.x, world.y, units, structures, remotes, asteroids, net.sessionId);
    net.designateTarget(picked?.id ?? "");
  });

  net.setHandlers({
    onLocalSpawn(snap) {
      updateOffset(snap.serverTime);
      // Provide a live view of asteroid positions so prediction can resolve
      // the player's ship out of overlaps the same way Rapier does on the
      // server. Without this, drift on contact triggers reconcile snaps.
      local = new LocalPlayer(snap, renderer, () =>
        worldObstacles(asteroids, structures, net.sessionId),
      );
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
        effects.add(
          createDeathBurst(local.prediction.position.x, local.prediction.position.y, local.color),
        );
        sfx.play("bigExplode");
        renderer.camera.shake(14);
        local.ship.container.visible = false;
        // The kill event follows this patch and fills in killedBy.
        hud.killedBy = null;
        hud.wreckCredits = local.credits;
        hud.diedAt = performance.now();
      }
      if (justRespawned) {
        effects.add(createRespawnPulse(snap.x, snap.y, snap.color));
        local.ship.container.visible = true;
        sfx.play("respawn");
      }
      local.applyServerUpdate(snap);
      syncFocusCrosshair(snap.focusTargetId, snap.color);
    },
    onRemoteAdd(snap) {
      updateOffset(snap.serverTime);
      remotes.set(snap.id, new RemotePlayer(snap, renderer));
    },
    onRemoteUpdate(snap) {
      updateOffset(snap.serverTime);
      const r = remotes.get(snap.id);
      if (!r) return;
      const justDied = r.hp > 0 && snap.hp <= 0;
      const justRespawned = snap.deathCount > r.deathCount;
      if (snap.hp < r.hp && !justDied) hitFeedback(r.renderedX, r.renderedY, r.color);
      if (justDied) {
        effects.add(createDeathBurst(r.renderedX, r.renderedY, r.color));
        sfx.play("bigExplode", { x: r.renderedX, y: r.renderedY });
        r.ship.container.visible = false;
      }
      if (justRespawned) {
        effects.add(createRespawnPulse(snap.x, snap.y, snap.color));
        r.ship.container.visible = true;
      }
      r.applyServerUpdate(snap);
    },
    onRemoteRemove(sessionId) {
      const r = remotes.get(sessionId);
      if (!r) return;
      // Player permanently left — fire one death burst at last seen pos.
      effects.add(createDeathBurst(r.renderedX, r.renderedY, r.color));
      r.destroy(renderer);
      remotes.delete(sessionId);
    },
    onSnapshot(serverTime) {
      // Advances the snapshot clock even when nothing in view changed, so
      // interpolators can tell a still entity from a late stream.
      updateOffset(serverTime);
    },
    onUnitAdd(snap) {
      updateOffset(snap.serverTime);
      units.set(snap.id, new Unit(snap, renderer));
      if (snap.ownerId === net.sessionId) {
        sfx.play("spawn", { x: snap.x, y: snap.y, volume: 0.7 });
        localUnitCounts[snap.kind] = (localUnitCounts[snap.kind] ?? 0) + 1;
        localUnitTotal++;
      }
    },
    onUnitUpdate(snap) {
      updateOffset(snap.serverTime);
      const u = units.get(snap.id);
      if (!u) return;
      // fireCount increase = the server just fired this unit's ability.
      // For hitscan kinds (laser) we render a beam; projectile kinds (gunner)
      // already get their visual via the projectile snapshot stream, so we
      // skip the beam to avoid drawing both.
      const meta = UNIT_KIND_META[u.kind];
      const isHitscan = !!meta && meta.abilityRange !== undefined && !meta.projectileSpeed;
      if (isHitscan && snap.fireCount !== u.lastFireCount && snap.targetId) {
        const tgt = resolveRenderedPosition(
          snap.targetId,
          local,
          net.sessionId,
          remotes,
          units,
          structures,
        );
        if (tgt) {
          // Fade beam alpha with shot distance so edge-of-range shots look
          // wispy and point-blank shots look full-strength. Floor at 0.3
          // so a max-range hit is still visible.
          const range = meta.abilityRange ?? 0;
          const dx = tgt.x - u.view.container.x;
          const dy = tgt.y - u.view.container.y;
          const dist = Math.hypot(dx, dy);
          const intensity =
            range > 0 ? Math.max(0.3, 1 - 0.7 * (dist / range)) : 1;
          effects.add(
            createBeam(
              u.view.container.x,
              u.view.container.y,
              tgt.x,
              tgt.y,
              u.color,
              intensity,
            ),
          );
          sfx.play("laser", { x: u.view.container.x, y: u.view.container.y });
        }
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
      effects.add(createExplosion(u.view.container.x, u.view.container.y, radius, u.color));
      sfx.play("explode", { x: u.view.container.x, y: u.view.container.y, volume: radius > 0 ? 1 : 0.5 });
      if (u.ownerId === net.sessionId) {
        const next = (localUnitCounts[u.kind] ?? 0) - 1;
        if (next > 0) localUnitCounts[u.kind] = next;
        else delete localUnitCounts[u.kind];
        localUnitTotal--;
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
      effects.add(createDeathBurst(a.view.container.x, a.view.container.y, "#878787"));
      a.destroy(renderer);
      asteroids.delete(id);
    },
    onProjectileAdd(snap) {
      updateOffset(snap.serverTime);
      projectiles.set(snap.id, new Projectile(snap, renderer));
      sfx.play("gun", { x: snap.x, y: snap.y });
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
      effects.add(createBulletPop(pos.x, pos.y, "#f3be7c"));
      sfx.play("hit", { x: pos.x, y: pos.y, volume: 0.6 });
      p.destroy(renderer);
      projectiles.delete(id);
    },
    onStructureAdd(snap) {
      const added = new Structure(snap, renderer);
      structures.set(snap.id, added);
      if (!added.finished) unfinished.add(added);
      if (snap.ownerId === net.sessionId) {
        sfx.play("build", { x: snap.x, y: snap.y });
        localStructureCounts[snap.kind] = (localStructureCounts[snap.kind] ?? 0) + 1;
      }
    },
    onStructureUpdate(snap) {
      const s = structures.get(snap.id);
      if (!s) return;
      if (unfinished.has(s) && snap.completesAt <= 0) {
        unfinished.delete(s);
        s.view.setConstruction(1);
        if (s.ownerId === net.sessionId) sfx.play("build", { x: snap.x, y: snap.y });
      }
      // fireCount increase = the server just fired this turret. Same mechanic
      // as the laser unit (see onUnitUpdate); spawn the beam at the
      // structure's current position to the target's rendered spot.
      if (snap.fireCount !== s.lastFireCount && snap.targetId) {
        const tgt = resolveRenderedPosition(
          snap.targetId,
          local,
          net.sessionId,
          remotes,
          units,
          structures,
        );
        if (tgt) {
          const meta = STRUCTURE_KIND_META[s.kind];
          const range = meta?.abilityRange ?? 0;
          const dx = tgt.x - s.view.container.x;
          const dy = tgt.y - s.view.container.y;
          const dist = Math.hypot(dx, dy);
          const intensity =
            range > 0 ? Math.max(0.3, 1 - 0.7 * (dist / range)) : 1;
          effects.add(
            createBeam(
              s.view.container.x,
              s.view.container.y,
              tgt.x,
              tgt.y,
              s.color,
              intensity,
            ),
          );
          sfx.play("laser", { x: s.view.container.x, y: s.view.container.y, volume: 1.3 });
        }
      }
      if (snap.hp < s.hp) hitFeedback(s.view.container.x, s.view.container.y, s.color);
      s.applyServerUpdate(snap);
      s.lastFireCount = snap.fireCount;
    },
    onStructureRemove(id) {
      const s = structures.get(id);
      if (!s) return;
      // Bigger pop than a unit — structures take a beating to fall.
      effects.add(createExplosion(s.view.container.x, s.view.container.y, 50, s.color));
      sfx.play("explode", { x: s.view.container.x, y: s.view.container.y, volume: 1.5 });
      if (s.ownerId === net.sessionId) {
        const next = (localStructureCounts[s.kind] ?? 0) - 1;
        if (next > 0) localStructureCounts[s.kind] = next;
        else delete localStructureCounts[s.kind];
      }
      unfinished.delete(s);
      s.destroy(renderer);
      structures.delete(id);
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
      } else if (event.kind === "base-attack") {
        hud.pushFeedEntry({ kind: "base-attack" });
        sfx.play("alarm");
      } else if (event.kind === "structure-kill") {
        hud.pushFeedEntry({
          kind: "bounty",
          structureLabel: event.structureKind,
          victimName: event.victimName,
          victimColor: event.victimColor,
          reward: event.reward,
        });
        effects.add(createCreditPopup(event.x, event.y, event.reward));
      }
    },
  });

  let lastFrame = performance.now();
  let lastCredits = -1;
  const onboarding = createOnboarding();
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
        const target = placing || recycling
          ? local.prediction.position
          : cursorTarget(local, input, renderer);
        // Dash rides on each input (see PlayerInput.dash), so the key state
        // drives prediction immediately and the server applies it to the
        // very same inputs.
        const stepped = local.step(dt, target, dashHeld, serverNow);
        for (const i of stepped.inputs) net.send(i);
        renderer.camera.setTarget(stepped.x, stepped.y);
      } else {
        // Dead: keep the camera anchored on the wreckage so the player can
        // see what happened (and where to come back to claim it themselves).
        local.ship.updateMotion(dt);
        renderer.camera.setTarget(local.prediction.position.x, local.prediction.position.y);
      }
    }
    renderer.camera.apply();
    sfx.setListener(renderer.camera.x, renderer.camera.y, renderer.app.screen.width);

    renderer.vignette.tick(dt);
    interpDelay.advance(dt);
    const renderTime = serverNow - interpDelay.delayMs;
    for (const r of remotes.values()) r.render(renderTime, serverNow, dt, lastSeenServerTime);
    renderUnits(units, renderTime, lastSeenServerTime);
    renderProjectiles(projectiles, serverNow);
    tickAsteroids(asteroids, dt);
    tickWreckages(wreckages, dt);
    healTethers.render(units, structures, local, remotes, net.sessionId, now / 1000);
    miningParticles.render(asteroids, units, local, remotes.values(), dt);
    minimap.render(
      asteroids.values(),
      structures.values(),
      units.values(),
      wreckages.values(),
      local,
      net.sessionId,
      remotes.values(),
      renderer.camera,
    );
    effects.update(dt);
    debug.render(local, remotes, units, asteroids, structures, net.sessionId);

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
      hud.setMinerals(local.credits);
      lastCredits = local.credits;
    }

    if (placing) {
      const cursor = input.active
        ? renderer.camera.screenToWorld(input.screenX, input.screenY)
        : (local ? local.prediction.position : { x: 0, y: 0 });
      const sx = snapToGrid(cursor.x);
      const sy = snapToGrid(cursor.y);
      placementGhost.setPos(sx, sy);
      const block = placeBlock(placing, sx, sy, local, remotes, structures, net.sessionId);
      placementGhost.setBlocked(block ? PLACE_BLOCK_TEXT[block] : null);
    }
    placementGhost.tick(dt);
    input.releaseClicks = placing !== null || recycling;
    hud.inMode = placing !== null || recycling;

    for (const s of unfinished) s.tickConstruction(serverNow);

    // Recycle-mode visuals: pulse owned structures to make them obvious targets.
    // Pulse uses a sin wave so it's a soft strobe rather than a hard flash.
    if (recycling) {
      const pulse = 0.55 + 0.35 * Math.sin(now / 140);
      for (const s of structures.values()) {
        s.view.container.alpha = s.ownerId === net.sessionId ? pulse : 0.35;
      }
    } else {
      // Restore default alpha on exit. Cheap to set every frame; only matters
      // for one frame after the mode flips off.
      for (const s of structures.values()) s.view.container.alpha = 1;
    }
    hud.modeHint = recycling
      ? isTouch
        ? "Recycle · tap a structure to reclaim"
        : "Recycle · click a structure to reclaim · Esc to cancel"
      : placing
        ? isTouch
          ? `Place ${placing} · tap, or drag and lift`
          : `Place ${placing} · click to build · Esc to cancel`
        : "";

    const baseReady = localBaseReady();
    pushHudUpdates(localUnitCounts, localStructureCounts, baseReady, localUnitTotal, local, placing);
    hud.hint = onboarding.step(local, localStructureCounts, baseReady, localUnitTotal, placing !== null || recycling);
    pushLeaderboard(net);
    hud.isDead = local !== null && local.hp <= 0;
    hud.pruneFeed(now);
  });
}

/** Minimum gap between spawn-refused notices across repeated presses. */
const SPAWN_NOTICE_COOLDOWN_MS = 1500;

/** The on-screen explanation for a unit spawn the server would refuse for
 *  lack of supply or minerals, or "" when the spawn should just be sent. */
function spawnRefusal(kind: string, reason: BlockReason | undefined): string {
  if (reason === "supply") {
    return isTouch
      ? "Out of supply. Build a Supply depot for more units."
      : "Out of supply. Build a Supply depot (W) for more units.";
  }
  if (reason === "credits") {
    const cost = UNIT_KIND_META[kind]?.cost ?? 0;
    const name = kind.charAt(0).toUpperCase() + kind.slice(1);
    return `Not enough minerals. ${name} costs ${cost}.`;
  }
  return "";
}

const ONBOARDED_KEY = "openspace.onboarded";

/**
 * First-session coaching: a short hint per step (leave the spawn ring,
 * place a base, spawn units) until the pilot has a few units, then never
 * again on this browser.
 */
function createOnboarding() {
  let done = false;
  try {
    done = localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    // Storage blocked: just coach every session.
  }
  const verb = isTouch ? "Tap" : "Press";
  return {
    step(
      local: LocalPlayer | null,
      structureCounts: Record<string, number>,
      baseReady: boolean,
      fleet: number,
      busy: boolean,
    ): string {
      if (done || !local || local.hp <= 0 || busy) return "";
      if ((structureCounts.base ?? 0) === 0) {
        const p = local.prediction.position;
        const dx = p.x - WORLD_WIDTH / 2;
        const dy = p.y - WORLD_HEIGHT / 2;
        if (dx * dx + dy * dy < SPAWN_BUBBLE_RADIUS_U * SPAWN_BUBBLE_RADIUS_U) {
          return isTouch
            ? "Touch and hold to steer. Fly out of the green ring to find a spot for your base."
            : "Steer with the mouse. Fly out of the green ring to find a spot for your base.";
        }
        return `${verb} ${isTouch ? "Base" : "Q"}, then ${isTouch ? "tap" : "click"} to place your base. It's free.`;
      }
      if (!baseReady) return "Your base is under construction. Units can spawn once it's built.";
      if (fleet < 3) {
        return isTouch
          ? "Hold a unit card to spawn. Miners gather minerals; rammers fight."
          : "Hold A to spawn rammers, or S for miners to gather minerals. Hover a card for details.";
      }
      done = true;
      try {
        localStorage.setItem(ONBOARDED_KEY, "1");
      } catch {
        // Ignore: the hint just comes back next session.
      }
      return "";
    },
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
  const entries: LeaderboardEntry[] = board.map((e) => ({
    id: e.id,
    name: e.name,
    color: e.color,
    fleet: e.unitCount,
    kills: e.kills,
    score: e.kills * SCORE_PER_KILL + e.unitCount,
    isLocal: e.id === net.sessionId,
    isDead: e.isDead,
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
 * Per-frame: push owned counts (kept incrementally up-to-date by the
 * onUnitAdd/Remove + onStructureAdd/Remove listeners), affordability,
 * and stats into the HUD. No state-map walks here — the side-tables are
 * authoritative for the local player's totals.
 */
function pushHudUpdates(
  unitCounts: Record<string, number>,
  structureCounts: Record<string, number>,
  /** The local player owns a finished base (the server's spawn gate). */
  baseReady: boolean,
  totalUnits: number,
  local: LocalPlayer | null,
  placing: StructureKindName | null,
) {
  const ownedByKind: Record<string, number> = { ...unitCounts, ...structureCounts };

  const credits = local?.credits ?? 0;
  const supplyUsed = local?.supplyUsed ?? 0;
  const supplyCap = local?.supplyCap ?? 0;
  // Base-gated production: without an owned base, no unit can be spawned
  // regardless of credits/supply. Mirrors the server gate so the HUD
  // greys out unit cards that would be rejected on submit.
  const hasBase = (structureCounts.base ?? 0) > 0;
  const blocked: Record<string, BlockReason> = {};
  for (const [kind, meta] of Object.entries(UNIT_KIND_META)) {
    if (!hasBase) blocked[kind] = "base";
    else if (!baseReady) blocked[kind] = "building";
    else if (supplyUsed + meta.supplyCost > supplyCap) blocked[kind] = "supply";
    else if (credits < meta.cost) blocked[kind] = "credits";
  }
  for (const [kind, meta] of Object.entries(STRUCTURE_KIND_META)) {
    // Per-kind cap (e.g. base capped at 1) — a structure at its limit
    // greys out even if the player has the credits.
    if (meta.maxPerPlayer !== undefined && (structureCounts[kind] ?? 0) >= meta.maxPerPlayer) {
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

function cursorTarget(
  local: LocalPlayer,
  input: InputState,
  renderer: Renderer,
): { x: number; y: number } {
  if (!input.active) return local.prediction.position;
  return renderer.camera.screenToWorld(input.screenX, input.screenY);
}

/**
 * Mirrors the server's `build-structure` validation so the placement ghost
 * (and click) reject tiles that would either cost more than the player has,
 * stack on another structure, or trap a live ship inside the new collider.
 * Keeping this in lockstep with `ArenaRoom.onMessage("build-structure")`
 * avoids the player ever firing a click the server then ignores.
 */
type PlaceBlock = "credits" | "limit" | "occupied" | "ship" | "spawn" | "claim";

const PLACE_BLOCK_TEXT: Record<PlaceBlock, string> = {
  credits: "Not enough minerals",
  limit: "Already built",
  occupied: "Occupied",
  ship: "Ship in the way",
  spawn: "No-build zone",
  claim: "Enemy territory",
};

function placeBlock(
  kind: StructureKindName,
  snapX: number,
  snapY: number,
  local: LocalPlayer | null,
  remotes: Map<string, RemotePlayer>,
  structures: Map<string, Structure>,
  localSessionId: string,
): PlaceBlock | null {
  const meta = STRUCTURE_KIND_META[kind];
  if (!meta) return "limit";
  if (local && local.credits < meta.cost) return "credits";
  // Per-kind cap check (mirrors server). Walk own structures of the chosen
  // kind and reject if at the limit.
  if (meta.maxPerPlayer !== undefined) {
    let ownedOfKind = 0;
    for (const s of structures.values()) {
      if (s.ownerId === localSessionId && s.kind === kind) ownedOfKind++;
    }
    if (ownedOfKind >= meta.maxPerPlayer) return "limit";
  }
  for (const s of structures.values()) {
    if (s.view.container.x === snapX && s.view.container.y === snapY) return "occupied";
  }
  // Mirrors the server's trap check: only an enemy ship can be trapped
  // inside a new structure, since our own ship passes through ours.
  const reach = meta.halfExtent + PLAYER_CONTACT_RADIUS;
  const reachSq = reach * reach;
  for (const r of remotes.values()) {
    if (r.hp <= 0) continue;
    const dx = r.renderedX - snapX;
    const dy = r.renderedY - snapY;
    if (dx * dx + dy * dy < reachSq) return "ship";
  }
  // No-build bubble around the world-center spawn point. Mirrors the
  // server-side check so the ghost reads red while the cursor is over
  // the spawn zone.
  {
    const cx = WORLD_WIDTH / 2;
    const cy = WORLD_HEIGHT / 2;
    const dx = snapX - cx;
    const dy = snapY - cy;
    if (dx * dx + dy * dy < SPAWN_BUBBLE_RADIUS_U * SPAWN_BUBBLE_RADIUS_U) return "spawn";
  }
  // Mirror server base-claim check so the placement ghost reads red over
  // enemy claimed territory before the click ever fires. Own base doesn't
  // block — you build freely inside your own claim.
  const claimSq = BASE_CLAIM_RADIUS_U * BASE_CLAIM_RADIUS_U;
  for (const s of structures.values()) {
    if (s.kind !== "base") continue;
    if (s.ownerId === localSessionId) continue;
    const dx = s.view.container.x - snapX;
    const dy = s.view.container.y - snapY;
    if (dx * dx + dy * dy < claimSq) return "claim";
  }
  return null;
}

/**
 * Stream every obstacle that blocks the local ship so the predictor can
 * resolve overlap before drift triggers a snap-back: asteroids and *enemy*
 * structures. Our own structures let our ship through on the server
 * (owner-passthrough collision groups), so they're skipped here.
 * Non-wall structures use ball colliders server-side, so the predictor gets
 * the exact same radius.
 */
function* worldObstacles(
  asteroids: Map<string, Asteroid>,
  structures: Map<string, Structure>,
  localSessionId: string,
): Iterable<{ x: number; y: number; radius: number }> {
  for (const a of asteroids.values()) {
    yield { x: a.view.container.x, y: a.view.container.y, radius: a.radius };
  }
  for (const s of structures.values()) {
    if (s.ownerId === localSessionId) continue;
    const meta = STRUCTURE_KIND_META[s.kind];
    if (!meta) continue;
    yield {
      x: s.view.container.x,
      y: s.view.container.y,
      radius: meta.halfExtent,
    };
  }
}

/** Find the owned structure whose footprint contains (x, y). Used for the
 *  recycle-mode click — picks any structure (regardless of HP) so the
 *  player can also reclaim partially-damaged ones. Returns the first match;
 *  structures don't overlap so there's at most one. */
function pickOwnedStructure(
  x: number,
  y: number,
  structures: Map<string, Structure>,
  ownerId: string,
): Structure | null {
  for (const s of structures.values()) {
    if (s.ownerId !== ownerId) continue;
    const meta = STRUCTURE_KIND_META[s.kind];
    if (!meta) continue;
    const dx = s.view.container.x - x;
    const dy = s.view.container.y - y;
    if (dx * dx + dy * dy <= meta.halfExtent * meta.halfExtent) return s;
  }
  return null;
}

/** Slack on click radii — small units (~9u) are hard to nail at zoom-out,
 *  so each candidate's hit radius is multiplied by this. */
const PICK_PADDING = 1.4;

/**
 * Pick a click target for designation. Iterates enemy units → enemy
 * structures → remote players → asteroids and returns the first hit.
 * Friendly entities (own units / structures / self) are skipped — server
 * would reject them anyway, so we don't bother sending. Returns null
 * when the click hit nothing pickable.
 */
function pickTarget(
  x: number,
  y: number,
  units: Map<string, Unit>,
  structures: Map<string, Structure>,
  remotes: Map<string, RemotePlayer>,
  asteroids: Map<string, Asteroid>,
  ownerId: string,
): { id: string } | null {
  // Enemy units first — small + numerous, want them most pickable.
  for (const u of units.values()) {
    if (u.ownerId === ownerId) continue;
    const meta = UNIT_KIND_META[u.kind];
    if (!meta) continue;
    const r = meta.contactRadius * PICK_PADDING;
    const dx = u.view.container.x - x;
    const dy = u.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: u.id };
  }
  // Enemy structures — turrets, walls, bases, etc.
  for (const s of structures.values()) {
    if (s.ownerId === ownerId) continue;
    const meta = STRUCTURE_KIND_META[s.kind];
    if (!meta) continue;
    const r = meta.halfExtent * PICK_PADDING;
    const dx = s.view.container.x - x;
    const dy = s.view.container.y - y;
    if (dx * dx + dy * dy <= r * r) return { id: s.id };
  }
  // Remote player ships (any non-self).
  for (const r of remotes.values()) {
    const rad = PLAYER_CONTACT_RADIUS * PICK_PADDING;
    const dx = r.renderedX - x;
    const dy = r.renderedY - y;
    if (dx * dx + dy * dy <= rad * rad) return { id: r.id };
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
