import { PlayerInput } from "@openspace/shared";
import { Renderer } from "../render/renderer.js";
import { ShipView, createShipView } from "../render/units.js";
import { LocalPrediction, ObstacleProvider } from "../prediction.js";
import { RemoteInterpolator } from "../interpolation.js";
import { PlayerSnapshot } from "../net/client.js";
import { WHOLE } from "../render/destroy.js";

/**
 * The local player. Drives prediction + reconciliation, owns the ship view,
 * and tracks current HP/shield for HUD readouts. The game loop calls `step`
 * each frame to integrate input, send messages, and update the rendered pose.
 */
export class LocalPlayer {
  readonly ship: ShipView;
  readonly prediction: LocalPrediction;
  color: string;
  name: string;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  deathCount: number;
  credits: number;
  supplyCap: number;
  supplyUsed: number;
  dashing: boolean;
  invulnerableUntil: number;
  /** Live owned-unit count from the latest snapshot. Drives the local
   *  predictor's fleet-drag speed factor in lockstep with the server. */
  ownedUnitCount: number;

  constructor(snap: PlayerSnapshot, renderer: Renderer, getObstacles?: ObstacleProvider) {
    this.ship = createShipView();
    this.ship.setColor(snap.color);
    this.ship.setLocal(true);
    this.ship.container.x = snap.x;
    this.ship.container.y = snap.y;
    this.ship.setRotation(snap.rotation);
    this.ship.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.ship.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    renderer.trails.addChild(this.ship.trail);
    renderer.entities.addChild(this.ship.container);

    this.prediction = new LocalPrediction(snap.x, snap.y, getObstacles);
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.deathCount = snap.deathCount;
    this.credits = snap.credits;
    this.supplyCap = snap.supplyCap;
    this.supplyUsed = snap.supplyUsed;
    this.dashing = snap.dashing;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.ownedUnitCount = snap.ownedUnitCount;
  }

  applyServerUpdate(snap: PlayerSnapshot) {
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.deathCount = snap.deathCount;
    this.credits = snap.credits;
    this.supplyCap = snap.supplyCap;
    this.supplyUsed = snap.supplyUsed;
    this.dashing = snap.dashing;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.ownedUnitCount = snap.ownedUnitCount;
    this.prediction.onServerUpdate(
      snap.x,
      snap.y,
      snap.rotation,
      snap.lastProcessedInputSeq,
    );
  }

  /** Predict, write into ship view. Returns inputs to send + current pose.
   *  Fleet drag uses the synced `ownedUnitCount`; the server simulates each
   *  input with the count stamped on it, so the snapshot lag doesn't matter. */
  step(
    dt: number,
    target: { x: number; y: number },
    dash: boolean,
    serverNow: number = performance.now(),
  ): { inputs: PlayerInput[]; x: number; y: number; rotation: number } {
    const inputs = this.prediction.step(dt, target, dash, this.ownedUnitCount);
    this.prediction.advanceDisplay(dt);
    const pos = this.prediction.position;
    const rotation = this.prediction.rotation;
    this.ship.container.x = pos.x;
    this.ship.container.y = pos.y;
    this.ship.container.alpha = spawnInvulnAlpha(this.invulnerableUntil, serverNow);
    this.ship.setRotation(rotation);
    this.ship.setHp(this.maxHp > 0 ? this.hp / this.maxHp : 0);
    this.ship.setShield(this.maxShield > 0 ? this.shield / this.maxShield : 0);
    this.ship.updateMotion(dt);
    return { inputs, x: pos.x, y: pos.y, rotation };
  }
}

/** Pulsing alpha applied to a ship's container while spawn-invulnerable
 *  so the visual is unmistakable. 0.85..1 amplitude with a 5Hz pulse —
 *  noticeable without being distracting. Returns 1 (full opacity) when
 *  the window has elapsed. */
export function spawnInvulnAlpha(invulnerableUntil: number, serverNow: number): number {
  if (invulnerableUntil <= serverNow) return 1;
  return 0.55 + 0.3 * Math.sin(serverNow / 60);
}

/**
 * A remote player ship. State is server-authoritative; we render via
 * snapshot interpolation. `applyServerUpdate` pushes new samples; `render`
 * samples the interpolator at the current server-time.
 */
export class RemotePlayer {
  readonly id: string;
  readonly ship: ShipView;
  readonly interp: RemoteInterpolator;
  color: string;
  name: string;
  hp: number;
  maxHp: number;
  deathCount: number;
  invulnerableUntil: number;
  /** Last position written to the view (used as the death-effect anchor). */
  renderedX: number;
  renderedY: number;
  private hpFraction = 1;
  private shieldFraction = 0;

  constructor(snap: PlayerSnapshot, renderer: Renderer) {
    this.id = snap.id;
    this.ship = createShipView();
    this.ship.setColor(snap.color);
    this.ship.setLocal(false);
    this.ship.container.x = snap.x;
    this.ship.container.y = snap.y;
    this.ship.setRotation(snap.rotation);
    renderer.trails.addChild(this.ship.trail);
    renderer.entities.addChild(this.ship.container);

    this.interp = new RemoteInterpolator();
    this.interp.setColor(snap.color);
    this.interp.push({
      t: snap.serverTime,
      x: snap.x,
      y: snap.y,
      rotation: snap.rotation,
    });
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.deathCount = snap.deathCount;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.renderedX = snap.x;
    this.renderedY = snap.y;
    this.hpFraction = snap.maxHp > 0 ? snap.hp / snap.maxHp : 1;
    this.shieldFraction = snap.maxShield > 0 ? snap.shield / snap.maxShield : 0;
    this.ship.setHp(this.hpFraction);
    this.ship.setShield(this.shieldFraction);
  }

  applyServerUpdate(snap: PlayerSnapshot) {
    this.interp.push({
      t: snap.serverTime,
      x: snap.x,
      y: snap.y,
      rotation: snap.rotation,
    });
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.deathCount = snap.deathCount;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.hpFraction = snap.maxHp > 0 ? snap.hp / snap.maxHp : 1;
    this.shieldFraction = snap.maxShield > 0 ? snap.shield / snap.maxShield : 0;
  }

  /** `renderTime` is the interpolation time (server now minus the delay);
   *  `serverNow` drives the spawn-invulnerability blink; `dt` (seconds)
   *  drives the engine flame and trail; `latestSnapshotT` is the newest
   *  snapshot's serverTime. */
  render(renderTime: number, serverNow: number, dt: number, latestSnapshotT: number) {
    const s = this.interp.sample(renderTime, latestSnapshotT);
    if (!s) return;
    this.ship.container.x = s.x;
    this.ship.container.y = s.y;
    this.ship.container.alpha = spawnInvulnAlpha(this.invulnerableUntil, serverNow);
    this.ship.setRotation(s.rotation);
    this.ship.setHp(this.hpFraction);
    this.ship.setShield(this.shieldFraction);
    this.ship.updateMotion(dt);
    this.renderedX = s.x;
    this.renderedY = s.y;
  }

  destroy(renderer: Renderer) {
    renderer.trails.removeChild(this.ship.trail);
    this.ship.trail.destroy();
    renderer.entities.removeChild(this.ship.container);
    this.ship.container.destroy(WHOLE);
  }
}
