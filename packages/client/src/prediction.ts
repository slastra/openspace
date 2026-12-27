import {
  cellToWorld,
  contactSteps,
  hullRadius,
  MODULE_RADIUS,
  PLAYER_CONTACT_RADIUS,
  CircleObstacle,
  HullCell,
  type HullPose,
  JUMP_MIN_CHARGE_TICKS,
  JUMP_RANGE_MIN,
  type JumpState,
  PlayerInput,
  RECONCILE_SNAP_THRESHOLD,
  RECONCILE_SNAP_THROWN,
  type Kick,
  TICK_DT,
  clamp01,
  decayKick,
  jumpChargeDrag,
  jumpChargeFrac,
  jumpLanding,
  jumpRange,
  lerp,
  lerpAngle,
  resolveHull,
  shortestAngleDelta,
  stepJump,
  stepPlayer,
  turnBeside,
  turnClear,
  turnGive,
} from "@openspace/shared";

/** Decay rate (per second) for the reconcile error vector. Half-life = ln2 / rate ≈ 87ms. */
const RECONCILE_ERROR_DECAY_RATE = 8;

/** The world as the predictor needs it, read fresh at every step so it
 *  always matches what's on screen. */
export interface PredictionWorld {
  /** The local ship's modules. */
  hull: () => readonly HullCell[];
  obstacles: () => Iterable<CircleObstacle>;
  /** Other ships nearby, where the newest snapshot has them. */
  ships?: () => MovingShip[];
}

/** Another ship as of the newest snapshot, and how far it moves per tick. */
export interface MovingShip {
  pose: HullPose;
  hull: readonly HullCell[];
  dx: number;
  dy: number;
  turn: number;
  /** The derelict: nothing turns it or shoves it aside. */
  fixed?: boolean;
}

/** Other ships are carried forward at most this many ticks: a guess any
 *  older than that is worth less than leaving them where they were. */
const MAX_CARRY_TICKS = 12;
/** Cells this far past the hull's reach still count for its turn, as on the server. */
const TURN_LOOKOUT = 8;

/** A jump the predictor just made. */
export interface PredictedJump {
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** What the jump would do if released now, for the landing marker. */
export interface JumpPreview {
  /** Null when nothing along the way has room. */
  landing: { x: number; y: number } | null;
  /** How far it would go with nothing in the way. */
  range: number;
  /** 0 to 1. */
  charge: number;
  /** False while cooling down: holding on starts the charge when it's done. */
  ready: boolean;
}

const EMPTY_WORLD: PredictionWorld = { hull: () => [], obstacles: () => [] };

/**
 * Client-side prediction for the local player.
 *
 * Movement uses fixed-timestep simulation with render-state interpolation:
 *
 *   1. The simulation advances in discrete TICK_DT steps that match the
 *      server. Each step generates one input (seq + target), buffers it,
 *      and integrates the predicted position forward via the shared
 *      `stepPlayer` so prediction can never drift from authority.
 *   2. Between simulation steps, the displayed position is interpolated
 *      between the *previous* tick's predicted state and the *current*
 *      tick's predicted state, using `accumulator / TICK_DT` as alpha.
 *      That gives buttery motion at frame rate even though the underlying
 *      simulation only ticks at 30Hz, with no rate-lerp lag.
 *   3. When a server snapshot arrives, we replay still-unacknowledged
 *      inputs from the server's authoritative pos. Small drift just shifts
 *      the predicted target so the next interpolation absorbs it. Big
 *      drift snaps everything (display included) so the visible position
 *      doesn't visibly slide after a real desync.
 */
export class LocalPrediction {
  private nextSeq = 1;
  private accumulator = 0;
  /** Unacked inputs. Each carries its own jump flags and hull weight, so a
   *  replay steps it exactly as it was first predicted. */
  private buffer: PlayerInput[] = [];

  private serverX: number;
  private serverY: number;
  // Predicted state at the start of the current tick.
  private prevX: number;
  private prevY: number;
  private prevRot = 0;
  // Predicted state at the end of the current tick.
  private curX: number;
  private curY: number;
  private curRot = 0;

  // Position/rotation we actually render — derived from prev/cur and the
  // accumulator each frame, then offset by the decaying error vector.
  private displayX: number;
  private displayY: number;
  private displayRot = 0;

  // Error-smoothing reconcile: when a server correction lands, the sim
  // (prev/cur) jumps to authority and the visible delta is absorbed into
  // this error vector, which decays toward zero each frame. Avoids the
  // "pop" that snap-reconcile produces under variable network jitter.
  // Half-life ~87ms (rate 8/sec) — fast enough to feel responsive,
  // slow enough to hide single-snapshot wobble.
  private errorX = 0;
  private errorY = 0;
  private errorRot = 0;

  /** Jump progress as of the last predicted input. */
  private jump: JumpState = { chargeSeq: 0, jumpReadySeq: 0 };
  /** Speed left from a crash, as of the last predicted input. */
  private kick: Kick = { kickVx: 0, kickVy: 0 };
  /** Steps predicted past the newest snapshot. */
  private stepsAhead = 0;
  /** The jump key: held, or let go with the jump still to be sent. */
  private jumpKey: "up" | "held" | "released" = "up";
  private jumped: PredictedJump | null = null;

  private lastAckSeq = 0;
  private readonly world: PredictionWorld;
  /** Magnitude of the most recent reconcile drift (state vs cur). For F1 debug. */
  lastReconcileDrift = 0;

  constructor(initialX: number, initialY: number, world: PredictionWorld = EMPTY_WORLD) {
    this.serverX = initialX;
    this.serverY = initialY;
    this.prevX = initialX;
    this.prevY = initialY;
    this.curX = initialX;
    this.curY = initialY;
    this.displayX = initialX;
    this.displayY = initialY;
    this.world = world;
  }

  /**
   * Step time forward. Returns any new inputs that should be sent this frame
   * (zero or more, depending on accumulated time). The jump key's state and
   * `weight` (the hull's, for drag and turn rate) are stamped onto each input,
   * and the server simulates that input with them, so prediction and authority
   * agree on every tick.
   */
  step(
    dtSeconds: number,
    target: { x: number; y: number },
    weight: number,
  ): PlayerInput[] {
    this.accumulator += dtSeconds;
    const out: PlayerInput[] = [];

    // Bound the catch-up so a paused tab doesn't fire 1000 inputs on resume.
    if (this.accumulator > TICK_DT * 5) this.accumulator = TICK_DT * 5;

    while (this.accumulator >= TICK_DT) {
      this.accumulator -= TICK_DT;

      this.prevX = this.curX;
      this.prevY = this.curY;
      this.prevRot = this.curRot;

      const input: PlayerInput = {
        seq: this.nextSeq++,
        targetX: target.x,
        targetY: target.y,
        ...this.jumpFlags(this.nextSeq - 1),
        weight,
      };
      this.buffer.push(input);
      out.push(input);

      const from = { x: this.curX, y: this.curY, rotation: this.curRot };
      const next = this.advance(from, this.jump, input, this.world.hull(), this.world.obstacles());
      this.curX = next.x;
      this.curY = next.y;
      this.curRot = next.rotation;
      if (next.jumped) {
        // Be there, rather than slide there.
        this.prevX = next.x;
        this.prevY = next.y;
        this.errorX = 0;
        this.errorY = 0;
        this.jumped = { from, to: { x: next.x, y: next.y } };
      }
    }

    return out;
  }

  /** One input's worth of motion, the way the server does it. */
  private advance(
    from: HullPose,
    jump: JumpState,
    input: PlayerInput,
    hull: readonly HullCell[],
    obstacles: Iterable<CircleObstacle>,
  ): HullPose & { jumped: boolean } {
    const landing = stepJump(jump, from, input, input.weight, hull, () => obstacles);
    this.stepsAhead++;
    if (landing) {
      this.kick = { kickVx: 0, kickVy: 0 };
      return { ...landing, rotation: from.rotation, jumped: true };
    }
    const next = stepPlayer(from, input, TICK_DT, jumpChargeDrag(jump, input.weight), this.kick);
    decayKick(this.kick);
    const rotation = this.turnBesideShips(from, next, hull);
    const at = this.passShips(from, { ...next, rotation }, hull);
    return { ...turnClear(at, from.rotation, rotation, hull, obstacles), jumped: false };
  }

  /** How far the turn to `to` gets with other ships lying against the hull,
   *  as the server holds it back (`turnBeside`). */
  private turnBesideShips(from: HullPose, next: HullPose, hull: readonly HullCell[]): number {
    const to = next.rotation;
    const ships = this.world.ships?.() ?? [];
    if (ships.length === 0 || to === from.rotation) return to;
    const reach = hullRadius(hull);
    const t = Math.min(this.stepsAhead - 1, MAX_CARRY_TICKS);
    const cells: CircleObstacle[] = [];
    let give = Infinity;
    for (const s of ships) {
      const pose = { x: s.pose.x + s.dx * t, y: s.pose.y + s.dy * t, rotation: s.pose.rotation + s.turn * t };
      const before = cells.length;
      const consider = (at: { x: number; y: number }, radius: number) => {
        if (Math.hypot(at.x - from.x, at.y - from.y) < reach + radius + TURN_LOOKOUT) cells.push({ x: at.x, y: at.y, radius });
      };
      consider(pose, PLAYER_CONTACT_RADIUS);
      for (const m of s.hull) consider(cellToWorld(pose, m.gx, m.gy), MODULE_RADIUS);
      if (cells.length > before) give = Math.min(give, s.fixed ? 0 : turnGive(hull.length, s.hull.length));
    }
    return turnBeside(from, from.rotation, to, hull, cells, give, next);
  }

  /** Fly from one pose to the next around any ships in the way, in the same
   *  small steps the server takes. They are solid here, and only shoved aside
   *  on the server: once a shove is under way the snapshots carry its speed,
   *  so the two agree. */
  private passShips(from: HullPose, to: HullPose, hull: readonly HullCell[]): { x: number; y: number } {
    const ships = this.world.ships?.() ?? [];
    if (ships.length === 0) return to;
    let { x, y } = from;
    const reach = hullRadius(hull);
    const turn = shortestAngleDelta(from.rotation, to.rotation);
    let travel = Math.hypot(to.x - from.x, to.y - from.y) + Math.abs(turn) * reach;
    for (const s of ships) travel = Math.max(travel, Math.hypot(s.dx, s.dy) + Math.abs(s.turn) * hullRadius(s.hull));
    const steps = contactSteps(travel);
    for (let n = 1; n <= steps; n++) {
      const t = Math.min(this.stepsAhead - 1 + n / steps, MAX_CARRY_TICKS);
      x += (to.x - from.x) / steps;
      y += (to.y - from.y) / steps;
      const near: CircleObstacle[] = [];
      for (const s of ships) {
        const pose = { x: s.pose.x + s.dx * t, y: s.pose.y + s.dy * t, rotation: s.pose.rotation + s.turn * t };
        const consider = (at: { x: number; y: number }, radius: number) => {
          if (Math.hypot(at.x - x, at.y - y) < reach + radius) near.push({ x: at.x, y: at.y, radius });
        };
        consider(pose, PLAYER_CONTACT_RADIUS);
        for (const m of s.hull) consider(cellToWorld(pose, m.gx, m.gy), MODULE_RADIUS);
      }
      if (near.length > 0) ({ x, y } = resolveHull({ x, y, rotation: from.rotation + (turn * n) / steps }, hull, near));
    }
    return { x, y };
  }

  /** Jump key down: charge for as long as it is held. */
  pressJump() {
    this.jumpKey = "held";
  }
  /** Jump key up: go. */
  releaseJump() {
    if (this.jumpKey === "held") this.jumpKey = "released";
  }
  /** Drop the charge without jumping. */
  cancelJump() {
    this.jumpKey = "up";
  }
  /** Charging, or holding on for the cooldown to end. */
  get jumping(): boolean {
    return this.jumpKey !== "up";
  }
  /** Ticks until the next jump can charge. */
  get jumpCooldown(): number {
    return Math.max(0, this.jump.jumpReadySeq - this.nextSeq);
  }
  /** The jump made since the last call, if any. */
  takeJump(): PredictedJump | null {
    const jumped = this.jumped;
    this.jumped = null;
    return jumped;
  }

  /** The key state as input `seq` should report it. */
  private jumpFlags(seq: number): { charge: boolean; jump: boolean } {
    if (this.jumpKey === "up") return { charge: false, jump: false };
    if (this.jumpKey === "held") return { charge: true, jump: false };
    const { chargeSeq, jumpReadySeq } = this.jump;
    // A quick tap still gets the shortest charge there is.
    if (chargeSeq > 0 ? seq - chargeSeq < JUMP_MIN_CHARGE_TICKS : seq >= jumpReadySeq) {
      return { charge: true, jump: false };
    }
    this.jumpKey = "up";
    return { charge: false, jump: chargeSeq > 0 };
  }

  jumpPreview(target: { x: number; y: number }): JumpPreview {
    const { chargeSeq } = this.jump;
    const ticks = chargeSeq > 0 ? this.nextSeq - chargeSeq : 0;
    const pose = { x: this.displayX, y: this.displayY, rotation: this.displayRot };
    const range = chargeSeq > 0 ? jumpRange(ticks) : JUMP_RANGE_MIN;
    return {
      range,
      landing: jumpLanding(
        pose,
        target.x,
        target.y,
        range,
        this.world.hull(),
        this.world.obstacles(),
      ),
      charge: jumpChargeFrac(ticks),
      ready: this.jumpCooldown === 0,
    };
  }

  /**
   * Compute the rendered position from the simulation. Called every frame.
   * Display = sim(prev → cur) − decaying error.
   */
  advanceDisplay(dtSeconds: number = 0) {
    const alpha = clamp01(this.accumulator / TICK_DT);
    const simX = lerp(this.prevX, this.curX, alpha);
    const simY = lerp(this.prevY, this.curY, alpha);
    const simRot = lerpAngle(this.prevRot, this.curRot, alpha);

    // Frame-rate-independent decay: error *= exp(-rate * dt).
    if (dtSeconds > 0) {
      const decay = Math.exp(-RECONCILE_ERROR_DECAY_RATE * dtSeconds);
      this.errorX *= decay;
      this.errorY *= decay;
      this.errorRot *= decay;
      // Snap the error to zero once it's imperceptible — avoids a long
      // exponential tail and lets the display equal the sim exactly.
      if (Math.abs(this.errorX) < 0.01) this.errorX = 0;
      if (Math.abs(this.errorY) < 0.01) this.errorY = 0;
      if (Math.abs(this.errorRot) < 0.001) this.errorRot = 0;
    }

    this.displayX = simX - this.errorX;
    this.displayY = simY - this.errorY;
    this.displayRot = simRot - this.errorRot;
  }

  /**
   * The server snapshot says: as of input seq=lastProcessedInputSeq, the
   * player was at (x, y, rotation). Reconcile our local prediction with that.
   * `coastedSteps` of that motion stand in for inputs that hadn't arrived; the
   * server will skip them when they do, so they are not replayed here, except
   * for a jump. `ship` is its jump progress and kick as of the same input.
   */
  onServerUpdate(
    x: number,
    y: number,
    rotation: number,
    lastProcessedInputSeq: number,
    coastedSteps: number,
    ship: JumpState & Partial<Kick>,
  ) {
    this.serverX = x;
    this.serverY = y;
    this.lastAckSeq = lastProcessedInputSeq;

    // Drop inputs the server has already accounted for.
    this.buffer = this.buffer.filter((i) => i.seq > lastProcessedInputSeq);

    // Replay still-pending inputs from the server's authoritative pos.
    // Each replay step gets the same obstacle resolution as live prediction
    // so we end up at the same place the live tick would have produced.
    let state = { x, y, rotation };
    const hull = this.world.hull();
    const obstacles = [...this.world.obstacles()];
    this.jump = { chargeSeq: ship.chargeSeq, jumpReadySeq: ship.jumpReadySeq };
    this.kick = { kickVx: ship.kickVx ?? 0, kickVy: ship.kickVy ?? 0 };
    this.stepsAhead = 0;
    this.buffer.forEach((input, i) => {
      if (i < coastedSteps) {
        const landing = stepJump(this.jump, state, input, input.weight, hull, () => obstacles);
        if (landing) state = { ...landing, rotation: state.rotation };
        return;
      }
      const next = this.advance(state, this.jump, input, hull, obstacles);
      state = { x: next.x, y: next.y, rotation: next.rotation };
    });

    const drift = Math.hypot(state.x - this.curX, state.y - this.curY);
    this.lastReconcileDrift = drift;

    const thrown = Math.hypot(ship.kickVx ?? 0, ship.kickVy ?? 0) > 0;
    if (drift > (thrown ? RECONCILE_SNAP_THROWN : RECONCILE_SNAP_THRESHOLD)) {
      // Large desync (respawn, teleport, big collision) — snap visibly and
      // zero the error so we don't leave a trail.
      this.errorX = 0;
      this.errorY = 0;
      this.errorRot = 0;
      this.prevX = state.x;
      this.prevY = state.y;
      this.prevRot = state.rotation;
      this.displayX = state.x;
      this.displayY = state.y;
      this.displayRot = state.rotation;
    } else {
      // Small drift: move the whole step under way over to authority, and let
      // the error hold the display where it was and ease it across. Moving
      // only the end of the step would play the correction out within what is
      // left of one tick, which is a lurch.
      const dx = state.x - this.curX;
      const dy = state.y - this.curY;
      const turn = shortestAngleDelta(this.curRot, state.rotation);
      this.prevX += dx;
      this.prevY += dy;
      this.prevRot += turn;
      this.errorX += dx;
      this.errorY += dy;
      this.errorRot += turn;
    }
    this.curX = state.x;
    this.curY = state.y;
    this.curRot = state.rotation;
  }

  get position() {
    return { x: this.displayX, y: this.displayY };
  }
  get rotation() {
    return this.displayRot;
  }
  get serverPosition() {
    return { x: this.serverX, y: this.serverY };
  }
  get acknowledgedSeq() {
    return this.lastAckSeq;
  }
  get errorMagnitude() {
    return Math.hypot(this.errorX, this.errorY);
  }
  get pendingInputCount() {
    return this.buffer.length;
  }
}
