import {
  HullCell,
  HullPose,
  MODULE_RADIUS,
  PLAYER_CONTACT_RADIUS,
  PlayerInput,
  TICK_MS,
  cellToWorld,
  hullRadius,
  hullWeight,
  isDerelict,
  isPirate,
  jumpChargeFrac,
  resolveHull,
  shortestAngleDelta,
} from "@openspace/shared";
import { Renderer } from "../render/renderer.js";
import { ShipView, createShipView } from "../render/ship.js";
import { LocalPrediction, type MovingShip } from "../prediction.js";
import { RemoteInterpolator } from "../interpolation.js";
import { PlayerSnapshot } from "../net/client.js";
import type { Hulls } from "./modules.js";
import type { RockGrid } from "@openspace/shared";
import { INK, VAGUE } from "../render/palette.js";
import { WHOLE } from "../render/destroy.js";

/**
 * The local player. Drives prediction + reconciliation, owns the ship view,
 * and tracks current HP/shield for HUD readouts. The game loop calls `step`
 * each frame to integrate input, send messages, and update the rendered pose.
 */
export class LocalPlayer {
  readonly id: string;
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
  fleet: number;
  oreFirst: number;
  jade: number;
  cobalt: number;
  ruby: number;
  iron: number;
  hasCore: boolean;
  supplyCap: number;
  supplyUsed: number;
  invulnerableUntil: number;
  crashCount: number;
  private latest: PlayerSnapshot | null = null;

  constructor(
    snap: PlayerSnapshot,
    renderer: Renderer,
    private readonly hulls: Hulls,
    rocks: () => Iterable<RockGrid>,
    ships: () => MovingShip[],
  ) {
    this.id = snap.id;
    this.ship = createShipView(renderer.fx);
    this.ship.setColor(snap.color);
    this.ship.setLocal(true);
    this.ship.container.x = snap.x;
    this.ship.container.y = snap.y;
    this.ship.setRotation(snap.rotation);
    this.ship.setHp(snap.maxHp > 0 ? snap.hp / snap.maxHp : 1);
    this.ship.setShield(snap.maxShield > 0 ? snap.shield / snap.maxShield : 0);
    renderer.trails.addChild(this.ship.trail);
    renderer.entities.addChild(this.ship.container);
    renderer.marks.attach(...this.ship.marks);

    this.prediction = new LocalPrediction(snap.x, snap.y, {
      hull: () => hulls.of(snap.id),
      rocks,
      ships,
    });
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.deathCount = snap.deathCount;
    this.credits = snap.credits;
    this.fleet = snap.fleet;
    this.oreFirst = snap.oreFirst;
    this.jade = snap.jade;
    this.cobalt = snap.cobalt;
    this.ruby = snap.ruby;
    this.iron = snap.iron;
    this.hasCore = snap.hasCore;
    this.supplyCap = snap.supplyCap;
    this.supplyUsed = snap.supplyUsed;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.crashCount = snap.crashCount;
  }

  /** It respawned since the last reconcile, so its jump there is no error. */
  private respawned = false;

  applyServerUpdate(snap: PlayerSnapshot) {
    if (snap.deathCount !== this.deathCount) this.respawned = true;
    this.crashCount = snap.crashCount;
    this.color = snap.color;
    this.name = snap.name;
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.shield = snap.shield;
    this.maxShield = snap.maxShield;
    this.deathCount = snap.deathCount;
    this.credits = snap.credits;
    this.fleet = snap.fleet;
    this.oreFirst = snap.oreFirst;
    this.jade = snap.jade;
    this.cobalt = snap.cobalt;
    this.ruby = snap.ruby;
    this.iron = snap.iron;
    this.hasCore = snap.hasCore;
    this.supplyCap = snap.supplyCap;
    this.supplyUsed = snap.supplyUsed;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.latest = snap;
  }

  /** Bring the prediction in line with the newest snapshot, if there is one
   *  since the last call. Called between patches, never within one, so that
   *  ship, hull and the ships around it are all from the same tick. */
  reconcile() {
    const snap = this.latest;
    if (!snap) return;
    this.latest = null;
    this.prediction.onServerUpdate(
      snap.x,
      snap.y,
      snap.rotation,
      snap.lastProcessedInputSeq,
      snap.coastedSteps,
      snap,
    );
    if (this.respawned) this.prediction.lastReconcileDrift = 0;
    this.respawned = false;
  }

  /** The ship as drawn this frame. */
  get pose(): HullPose {
    return { ...this.prediction.position, rotation: this.prediction.rotation };
  }

  /** Predict, write into ship view. Returns inputs to send + current pose.
   *  Each input carries the hull's weight right now and the server simulates
   *  it with that figure, so snapshot lag doesn't matter. */
  step(
    dt: number,
    target: { x: number; y: number },
    serverNow: number = performance.now(),
  ): { inputs: PlayerInput[]; x: number; y: number; rotation: number } {
    const inputs = this.prediction.step(dt, target, hullWeight(this.hulls.of(this.id)));
    this.prediction.advanceDisplay(dt);
    const pos = this.prediction.position;
    const rotation = this.prediction.rotation;
    this.ship.container.x = pos.x;
    this.ship.container.y = pos.y;
    this.ship.container.alpha = spawnInvulnAlpha(this.invulnerableUntil, serverNow);
    this.ship.setRotation(rotation);
    this.ship.setHp(this.maxHp > 0 ? this.hp / this.maxHp : 0);
    this.ship.setShield(this.maxShield > 0 ? this.shield / this.maxShield : 0);
    this.ship.setHull(this.hulls.of(this.id));
    this.ship.updateMotion(dt);
    return { inputs, x: pos.x, y: pos.y, rotation };
  }
}

/** Alpha of a spawn-protected ship: a slow, clear pulse that never drops so
 *  low that the hull is hard to read while you build on it. */
export function spawnInvulnAlpha(invulnerableUntil: number, serverNow: number): number {
  if (invulnerableUntil <= serverNow) return 1;
  return 0.75 + 0.2 * Math.sin(serverNow / 160);
}

/** Name color of a pirate at peace with you: quieter than a pilot's. */
/** Name tag of a pilot you fly with. */
const ALLY = "#99b782";
const NEUTRAL = "#878787";

/**
 * A remote player ship. State is server-authoritative; we render via
 * snapshot interpolation. `applyServerUpdate` pushes new samples; `render`
 * samples the interpolator at the current server-time.
 */
export class RemotePlayer {
  readonly id: string;
  readonly ship: ShipView;
  interp: RemoteInterpolator;
  color: string;
  name: string;
  hp: number;
  maxHp: number;
  deathCount: number;
  jumpCount: number;
  crashCount: number;
  /** A pirate with no quarrel with you. */
  peaceful = false;
  /** Flies with you. */
  ally = false;
  invulnerableUntil: number;
  /** The Warden shielding it, "" for none. */
  ward = "";
  alliance = "";
  /** The newest snapshot, and how far it moved per tick up to it. */
  private newest: PlayerSnapshot;
  private stepX = 0;
  private stepY = 0;
  private stepTurn = 0;
  /** Last position written to the view (used as the death-effect anchor). */
  renderedX: number;
  renderedY: number;
  renderedRotation: number;
  private hpFraction = 1;
  private shieldFraction = 0;

  constructor(
    snap: PlayerSnapshot,
    renderer: Renderer,
    private readonly hulls: Hulls,
    /** Whose screen this is. */
    private readonly viewerId: string,
  ) {
    this.id = snap.id;
    this.ship = createShipView(renderer.fx);
    this.ship.setColor(snap.color);
    this.ship.setLocal(false);
    this.ship.container.x = snap.x;
    this.ship.container.y = snap.y;
    this.ship.setRotation(snap.rotation);
    renderer.trails.addChild(this.ship.trail);
    renderer.entities.addChild(this.ship.container);
    renderer.marks.attach(...this.ship.marks);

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
    this.setStance(snap);
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.deathCount = snap.deathCount;
    this.jumpCount = snap.jumpCount;
    this.crashCount = snap.crashCount;
    this.newest = snap;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.renderedX = snap.x;
    this.renderedY = snap.y;
    this.renderedRotation = snap.rotation;
    this.hpFraction = snap.maxHp > 0 ? snap.hp / snap.maxHp : 1;
    this.shieldFraction = snap.maxShield > 0 ? snap.shield / snap.maxShield : 0;
    this.ship.setHp(this.hpFraction);
    this.ship.setShield(this.shieldFraction);
  }

  applyServerUpdate(snap: PlayerSnapshot) {
    const appeared = snap.deathCount > this.deathCount || snap.jumpCount !== this.jumpCount;
    const ticks = Math.max(1, Math.round((snap.serverTime - this.newest.serverTime) / TICK_MS));
    // Turning updates it too, so a ship that stopped reads as stopped.
    this.stepX = appeared ? 0 : (snap.x - this.newest.x) / ticks;
    this.stepY = appeared ? 0 : (snap.y - this.newest.y) / ticks;
    this.stepTurn = appeared ? 0 : shortestAngleDelta(this.newest.rotation, snap.rotation) / ticks;
    this.newest = snap;
    this.crashCount = snap.crashCount;
    if (appeared) {
      // Respawned or jumped: appear there rather than sliding over.
      this.interp = new RemoteInterpolator();
      this.interp.setColor(snap.color);
    }
    this.interp.push({
      t: snap.serverTime,
      x: snap.x,
      y: snap.y,
      rotation: snap.rotation,
    });
    this.color = snap.color;
    this.name = snap.name;
    this.setStance(snap);
    this.hp = snap.hp;
    this.maxHp = snap.maxHp;
    this.deathCount = snap.deathCount;
    this.jumpCount = snap.jumpCount;
    this.invulnerableUntil = snap.invulnerableUntil;
    this.hpFraction = snap.maxHp > 0 ? snap.hp / snap.maxHp : 1;
    this.shieldFraction = snap.maxShield > 0 ? snap.shield / snap.maxShield : 0;
    this.ship.setCharge(snap.chargeSeq > 0 ? jumpChargeFrac(snap.lastProcessedInputSeq - snap.chargeSeq) : null);
  }

  /** Pirates are peaceful until somebody provokes them, and their name says
   *  whether you have. */
  private setStance(snap: PlayerSnapshot) {
    this.alliance = snap.alliance;
    this.ward = snap.ward;
    const foe = snap.foes.split(" ").includes(this.viewerId);
    if (isDerelict(this.id)) return; // it has a sign of its own
    this.peaceful = isPirate(this.id) && !foe;
    if (this.peaceful) this.ship.setName(`${snap.name} (neutral)`, NEUTRAL);
    else this.ship.setName(snap.name, foe ? INK.danger : this.ally ? ALLY : VAGUE.fg);
  }

  /** Whose side the viewer is on can change with no word from this ship. */
  sideWith(alliance: string) {
    const ally = alliance !== "" && this.alliance === alliance;
    if (ally === this.ally) return;
    this.ally = ally;
    this.setStance(this.newest);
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
    this.ship.setHull(this.hulls.of(this.id));
    this.ship.updateMotion(dt);
    this.renderedX = s.x;
    this.renderedY = s.y;
    this.renderedRotation = s.rotation;
  }

  /** Where the newest snapshot has it, for the pilot's prediction to run into. */
  solid(latestSnapshotT: number): MovingShip {
    // Missing from newer patches: it hasn't moved since.
    const still = latestSnapshotT - this.newest.serverTime > TICK_MS / 2;
    return {
      pose: this.newest,
      hull: this.hulls.of(this.id),
      dx: still ? 0 : this.stepX,
      dy: still ? 0 : this.stepY,
      turn: still ? 0 : this.stepTurn,
      fixed: isDerelict(this.id),
    };
  }

  /** Draw it clear of the ship at `own`. The two are drawn from different
   *  moments (yours predicted, this one a little in the past), so when one
   *  shoves the other they would seem to sink into each other, though on the
   *  server they only touch. */
  keepClearOf(own: HullPose, ownHull: readonly HullCell[]) {
    const hull = this.hulls.of(this.id);
    const reach = hullRadius(ownHull) + hullRadius(hull);
    if (Math.hypot(own.x - this.renderedX, own.y - this.renderedY) >= reach) return;
    const cells = [{ x: own.x, y: own.y, radius: PLAYER_CONTACT_RADIUS }];
    for (const m of ownHull) cells.push({ ...cellToWorld(own, m.gx, m.gy), radius: MODULE_RADIUS });
    const clear = resolveHull(this.pose, hull, cells);
    this.renderedX = this.ship.container.x = clear.x;
    this.renderedY = this.ship.container.y = clear.y;
  }

  /** The ship as drawn this frame. */
  get pose(): HullPose {
    return { x: this.renderedX, y: this.renderedY, rotation: this.renderedRotation };
  }

  destroy(renderer: Renderer) {
    renderer.trails.removeChild(this.ship.trail);
    this.ship.trail.destroy();
    renderer.entities.removeChild(this.ship.container);
    this.ship.container.destroy(WHOLE);
  }
}
