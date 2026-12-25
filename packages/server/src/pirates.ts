import {
  type ArenaState,
  type GameEvent,
  MODULE_KIND_META,
  type ModuleKindName,
  PIRATE_COLOR,
  PIRATE_ID_PREFIX,
  type Player,
  type PlayerInput,
  STARTING_SUPPLY_CAP,
  UNIT_KIND_META,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  asteroidRadius,
  isPirate,
  openCells,
} from "@openspace/shared";
import type { Hull } from "./simulation.js";

/**
 * Pirates: ships without a pilot, so there is always somebody to fight. Each
 * is an ordinary `Player` in the state, with a hull and drones bought from a
 * budget matched to the pilot it was sent after, and flown by queueing the
 * same inputs a client would send. Everything else (damage, break-off,
 * salvage, claiming its drones) is the normal game.
 */

/** What the pirates need from the room that hosts them. */
export interface PirateHost {
  readonly state: ArenaState;
  hullOf(id: string): Hull;
  /** Put a bare ship in the arena, or null when it is full. */
  addShip(id: string, name: string, color: string, at: { x: number; y: number }): Player | null;
  removeShip(id: string): void;
  /** A finished module, free of charge. */
  addModule(ship: Player, kind: string, gx: number, gy: number): void;
  addDrone(ship: Player, kind: string): void;
  queueOf(id: string): PlayerInput[] | undefined;
  /** Ship slots nobody holds. */
  freeSlots(): number;
  tell(playerId: string, event: GameEvent): void;
}

/** How a design likes to fight. */
interface Style {
  /** Bought in this order, round and round, until the budget is spent. */
  modules: ModuleKindName[];
  drones: string[];
  /** Share of the budget that goes into the hull. */
  hullShare: number;
  /** `orbit` circles at `range`; `runs` charges in, breaks off, and turns
   *  back for another pass; `ram` just closes in. */
  tactic: "orbit" | "runs" | "ram";
  range: number;
  /** Budget handicap for designs that punch above their price. */
  handicap?: number;
}

const STYLES: Style[] = [
  { modules: ["armor", "turret", "engine", "armor", "turret", "medbay"], drones: ["repair"], hullShare: 0.9, tactic: "orbit", range: 300, handicap: 0.75 },
  { modules: ["bay", "armor", "bay", "hull", "engine"], drones: ["gunner", "laser", "gunner", "shielder"], hullShare: 0.5, tactic: "orbit", range: 480 },
  { modules: ["armor", "engine", "armor", "bay"], drones: ["rammer", "rammer", "rammer", "gunner"], hullShare: 0.65, tactic: "ram", range: 130 },
  { modules: ["cannon", "engine", "armor", "cannon", "armor"], drones: ["gunner", "repair"], hullShare: 0.85, tactic: "runs", range: 240 },
];

/** Ranks by budget: what a pilot sees on the name tag. */
const RANKS: [minBudget: number, name: string][] = [
  [330, "Dreadnought"],
  [230, "Warlord"],
  [140, "Marauder"],
  [75, "Corsair"],
  [40, "Raider"],
  [0, "Scrapper"],
];
const MIN_BUDGET = 16;
const MAX_BUDGET = 420;
/** A pirate's budget as a share of its mark's worth. */
const BUDGET_SHARE: [low: number, high: number] = [0.5, 1.1];
/** Pirates leave pilots worth less than this share of themselves alone,
 *  unless those shoot first. */
const PREY_MIN_SHARE = 0.4;

const MAX_PIRATES = 5;
/** Slots pirates never take, so a pilot can always join. */
const RESERVED_SLOTS = 1;
const FIRST_SPAWN_SECONDS = 25;
const SPAWN_SECONDS = 14;
/** They arrive out of sight of their mark, but not far. */
const SPAWN_DISTANCE: [number, number] = [2100, 2700];
const HUNT_RANGE = 3200;
const LOSE_RANGE = 4200;
/** A pirate with no pilot this near for a while leaves the arena. */
const LEASH_RANGE = 5500;
const LEASH_SECONDS = 30;
const RETHINK_TICKS = 12;
const EDGE_MARGIN = 700;
const FLEE_HP_FRAC = 0.4;
const FLEE_SECONDS = 7;
const GRUDGE_SECONDS = 20;

interface Brain {
  id: string;
  style: Style;
  budget: number;
  preyId: string;
  /** Which way round it circles. */
  spin: 1 | -1;
  /** On a run: still closing in, or breaking away. */
  closing: boolean;
  fleeUntil: number;
  hasFled: boolean;
  grudgeUntil: number;
  lonelySince: number;
  goal: { x: number; y: number };
  toughness: number;
  /** Spreads the thinking of several pirates over different ticks. */
  phase: number;
  seq: number;
}

/** What a ship has put into the fight, in minerals. */
export function shipWorth(state: ArenaState, ship: Player): number {
  let worth = 0;
  for (const m of state.modules.values()) {
    if (m.ownerId === ship.id) worth += MODULE_KIND_META[m.kind]?.cost ?? 0;
  }
  for (const u of state.units.values()) {
    if (u.ownerId === ship.id && !u.wreckageId) worth += UNIT_KIND_META[u.kind]?.cost ?? 0;
  }
  return worth;
}

export function rankOf(budget: number): string {
  return RANKS.find(([min]) => budget >= min)![1];
}

export interface Design {
  modules: { kind: ModuleKindName; gx: number; gy: number }[];
  drones: string[];
}

/** Spend `budget` on a hull and drones. Armor and guns go to the bow, bays
 *  and engines astern, and pieces are mirrored where they can be. */
export function designPirate(style: Style, budget: number): Design {
  const design: Design = { modules: [], drones: [] };
  let left = budget * style.hullShare;
  let supply = STARTING_SUPPLY_CAP;
  const count = (kind: string) => design.modules.filter((m) => m.kind === kind).length;
  for (let skipped = 0, i = 0; skipped < style.modules.length; i++) {
    const kind = style.modules[i % style.modules.length]!;
    const meta = MODULE_KIND_META[kind]!;
    const cells = openCells(design.modules);
    if (meta.cost > left || cells.length === 0 || count(kind) >= (meta.maxPerPlayer ?? Infinity)) {
      skipped++;
      continue;
    }
    skipped = 0;
    const bow = kind === "armor" || kind === "cannon" ? 1 : kind === "bay" || kind === "engine" ? -1 : 0;
    const score = (c: { gx: number; gy: number }) =>
      Math.hypot(c.gx, c.gy * 1.1) -
      bow * c.gx * 0.55 -
      (c.gy !== 0 && design.modules.some((m) => m.kind === kind && m.gx === c.gx && m.gy === -c.gy) ? 1.5 : 0);
    const cell = cells.reduce((best, c) => (score(c) < score(best) ? c : best));
    design.modules.push({ kind, gx: cell.gx, gy: cell.gy });
    left -= meta.cost;
    supply += meta.supplyContribution;
  }
  left += budget * (1 - style.hullShare);
  for (let skipped = 0, i = 0; skipped < style.drones.length; i++) {
    const kind = style.drones[i % style.drones.length]!;
    const meta = UNIT_KIND_META[kind]!;
    if (meta.cost > left || meta.supplyCost > supply) {
      skipped++;
      continue;
    }
    skipped = 0;
    design.drones.push(kind);
    left -= meta.cost;
    supply -= meta.supplyCost;
  }
  return design;
}

export class Pirates {
  private readonly brains = new Map<string, Brain>();
  private counter = 0;
  private nextSpawnAt = 0;
  private tick = 0;

  constructor(
    private readonly host: PirateHost,
    private readonly random: () => number = Math.random,
  ) {}

  get size(): number {
    return this.brains.size;
  }

  /** Free a slot for a pilot: the pirate farthest from anyone goes. */
  makeRoom(): void {
    const pilots = this.pilots();
    let pick: string | null = null;
    let farthest = -1;
    for (const id of this.brains.keys()) {
      const ship = this.host.state.players.get(id);
      const d = !ship || ship.hp <= 0 ? Infinity : nearest(ship, pilots).distance;
      if (d <= farthest) continue;
      farthest = d;
      pick = id;
    }
    if (pick) this.remove(pick);
  }

  /** Run before the simulation step, so inputs apply this tick. */
  update(): void {
    this.tick++;
    const { state } = this.host;
    const now = state.serverTime;
    const pilots = this.pilots();
    if (pilots.length === 0) this.nextSpawnAt = 0;
    else if (this.nextSpawnAt === 0) this.nextSpawnAt = now + FIRST_SPAWN_SECONDS * 1000;
    else if (now >= this.nextSpawnAt) {
      this.nextSpawnAt = now + SPAWN_SECONDS * 1000;
      this.spawnFor(pilots);
    }

    for (const brain of [...this.brains.values()]) {
      const ship = state.players.get(brain.id);
      if (!ship) {
        this.brains.delete(brain.id);
        continue;
      }
      if (ship.hp <= 0) {
        // Keeps its slot while its wreck does: the drones there are its own
        // until somebody claims them.
        if (![...state.wreckages.values()].some((w) => w.ownerId === brain.id)) this.remove(brain.id);
        continue;
      }
      const near = nearest(ship, pilots);
      if (near.distance > LEASH_RANGE) {
        brain.lonelySince ||= now;
        if (now - brain.lonelySince > LEASH_SECONDS * 1000) {
          this.remove(brain.id);
          continue;
        }
      } else brain.lonelySince = 0;
      if ((this.tick + brain.phase) % RETHINK_TICKS === 0) this.rethink(brain, ship, pilots, now);
      this.fly(brain, ship, now);
    }
  }

  private pilots(): Player[] {
    return [...this.host.state.players.values()].filter((p) => !isPirate(p.id));
  }

  private remove(id: string) {
    this.brains.delete(id);
    this.host.removeShip(id);
  }

  private between([low, high]: [number, number]): number {
    return low + this.random() * (high - low);
  }

  private spawnFor(pilots: Player[]) {
    const room = Math.min(MAX_PIRATES, pilots.length + 2);
    if (this.brains.size >= room || this.host.freeSlots() <= RESERVED_SLOTS) return;
    const marks = pilots.filter((p) => p.hp > 0);
    const mark = marks[Math.floor(this.random() * marks.length)];
    if (!mark) return;
    const at = this.arrival(mark);
    if (!at) return;
    const worth = shipWorth(this.host.state, mark);
    const style = STYLES[Math.floor(this.random() * STYLES.length)]!;
    const share = this.between(BUDGET_SHARE) * (style.handicap ?? 1);
    this.spawn(Math.round(Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, worth * share))), style, at);
  }

  /** Bring one in. Returns its id, or null when the arena is full. */
  spawn(budget: number, style: Style, at: { x: number; y: number }): string | null {
    const id = `${PIRATE_ID_PREFIX}${++this.counter}`;
    const ship = this.host.addShip(id, rankOf(budget), PIRATE_COLOR, at);
    if (!ship) return null;
    const design = designPirate(style, budget);
    for (const m of design.modules) this.host.addModule(ship, m.kind, m.gx, m.gy);
    for (const kind of design.drones) this.host.addDrone(ship, kind);
    ship.credits = Math.round(5 + budget * 0.25);
    ship.invulnerableUntil = 0;
    this.brains.set(id, {
      id,
      style,
      budget,
      preyId: "",
      spin: this.random() < 0.5 ? 1 : -1,
      closing: true,
      fleeUntil: 0,
      hasFled: false,
      grudgeUntil: 0,
      lonelySince: 0,
      goal: { ...at },
      toughness: 0,
      phase: this.counter,
      seq: 0,
    });
    return id;
  }

  /** Somewhere just out of the mark's sight, clear of rocks, ships and walls. */
  private arrival(mark: Player): { x: number; y: number } | null {
    for (let i = 0; i < 16; i++) {
      const angle = this.random() * Math.PI * 2;
      const d = this.between(SPAWN_DISTANCE);
      const x = mark.x + Math.cos(angle) * d;
      const y = mark.y + Math.sin(angle) * d;
      if (x < EDGE_MARGIN || y < EDGE_MARGIN || x > WORLD_WIDTH - EDGE_MARGIN || y > WORLD_HEIGHT - EDGE_MARGIN) continue;
      let clear = true;
      for (const a of this.host.state.asteroids.values()) {
        if (Math.hypot(a.x - x, a.y - y) < a.radius + 260) clear = false;
      }
      for (const p of this.host.state.players.values()) {
        if (Math.hypot(p.x - x, p.y - y) < (isPirate(p.id) ? 900 : SPAWN_DISTANCE[0] - 200)) clear = false;
      }
      if (clear) return { x, y };
    }
    return null;
  }

  /** Pick prey and moods, a few times a second. */
  private rethink(brain: Brain, ship: Player, pilots: Player[], now: number) {
    const { state } = this.host;
    let toughness = ship.hp;
    for (const m of this.host.hullOf(brain.id).modules) toughness += m.hp;
    if (toughness < brain.toughness - 1) brain.grudgeUntil = now + GRUDGE_SECONDS * 1000;
    brain.toughness = toughness;

    if (!brain.hasFled && ship.hp < ship.maxHp * FLEE_HP_FRAC) {
      brain.hasFled = true;
      brain.fleeUntil = now + FLEE_SECONDS * 1000;
    }

    const held = state.players.get(brain.preyId);
    const angry = now < brain.grudgeUntil;
    const fair = (p: Player) => angry || shipWorth(state, p) >= brain.budget * PREY_MIN_SHARE;
    if (held && held.hp > 0 && fair(held) && Math.hypot(held.x - ship.x, held.y - ship.y) < LOSE_RANGE) return;

    brain.preyId = "";
    let best = HUNT_RANGE;
    for (const p of pilots) {
      if (p.hp <= 0 || p.invulnerableUntil > now || !fair(p)) continue;
      // One at a time for the small, two for the big, unless provoked.
      const hunters = [...this.brains.values()].filter((b) => b.preyId === p.id).length;
      if (!angry && hunters >= (shipWorth(state, p) > 120 ? 2 : 1)) continue;
      const d = Math.hypot(p.x - ship.x, p.y - ship.y);
      if (d >= best) continue;
      best = d;
      brain.preyId = p.id;
    }
    if (brain.preyId) {
      this.host.tell(brain.preyId, { kind: "hunted", name: ship.name, color: ship.color });
      return;
    }
    // Nobody worth it: drift between spots near whoever is around.
    if (Math.hypot(brain.goal.x - ship.x, brain.goal.y - ship.y) < 200) {
      const around = nearest(ship, pilots).ship ?? ship;
      const angle = this.random() * Math.PI * 2;
      const d = 1300 + this.random() * 900;
      brain.goal = {
        x: Math.min(WORLD_WIDTH - EDGE_MARGIN, Math.max(EDGE_MARGIN, around.x + Math.cos(angle) * d)),
        y: Math.min(WORLD_HEIGHT - EDGE_MARGIN, Math.max(EDGE_MARGIN, around.y + Math.sin(angle) * d)),
      };
    }
  }

  private fly(brain: Brain, ship: Player, now: number) {
    const queue = this.host.queueOf(brain.id);
    if (!queue) return;
    const { state } = this.host;
    const prey = state.players.get(brain.preyId);
    let vx = brain.goal.x - ship.x;
    let vy = brain.goal.y - ship.y;
    if (prey) {
      const dx = prey.x - ship.x;
      const dy = prey.y - ship.y;
      const d = Math.hypot(dx, dy) || 1;
      const { tactic, range } = brain.style;
      // Along the line to the prey: 1 closes in, -1 backs off.
      let pull = 1;
      let circle = 0;
      if (now < brain.fleeUntil) pull = -1;
      else if (tactic === "orbit") {
        pull = Math.max(-1, Math.min(1, (d - range) / 120));
        circle = brain.spin * (1 - Math.abs(pull) * 0.6);
      } else if (tactic === "runs") {
        if (brain.closing && d < range) brain.closing = false;
        else if (!brain.closing && d > range * 2.6) brain.closing = true;
        pull = brain.closing ? 1 : -0.8;
        circle = brain.closing ? 0 : brain.spin * 0.6;
      } else if (d < range) pull = 0.3;
      vx = (dx / d) * pull - (dy / d) * circle;
      vy = (dy / d) * pull + (dx / d) * circle;
    }
    const m = Math.hypot(vx, vy) || 1;
    vx /= m;
    vy /= m;

    // Bend around rocks, and stay off the walls: both hurt.
    const reach = this.host.hullOf(brain.id).radius;
    for (const a of state.asteroids.values()) {
      const dx = ship.x - a.x;
      const dy = ship.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const gap = d - asteroidRadius(a.radius, a.hp, a.maxHp) - reach;
      if (gap > 220) continue;
      const push = 1.6 * (1 - Math.max(0, gap) / 220);
      // Away from it, and around it on the side it is already heading.
      const side = vx * -dy + vy * dx >= 0 ? 1 : -1;
      vx += (dx / d) * push + (-dy / d) * side * push * 0.8;
      vy += (dy / d) * push + (dx / d) * side * push * 0.8;
    }
    if (ship.x < EDGE_MARGIN) vx += 2 * (1 - ship.x / EDGE_MARGIN);
    if (ship.y < EDGE_MARGIN) vy += 2 * (1 - ship.y / EDGE_MARGIN);
    if (ship.x > WORLD_WIDTH - EDGE_MARGIN) vx -= 2 * (1 - (WORLD_WIDTH - ship.x) / EDGE_MARGIN);
    if (ship.y > WORLD_HEIGHT - EDGE_MARGIN) vy -= 2 * (1 - (WORLD_HEIGHT - ship.y) / EDGE_MARGIN);

    queue.length = 0;
    queue.push({
      seq: ++brain.seq,
      targetX: ship.x + vx * 600,
      targetY: ship.y + vy * 600,
      dash: false,
      weight: this.host.hullOf(brain.id).weight,
    });
  }
}

function nearest(from: Player, ships: Player[]): { ship: Player | null; distance: number } {
  let ship: Player | null = null;
  let distance = Infinity;
  for (const p of ships) {
    const d = Math.hypot(p.x - from.x, p.y - from.y);
    if (d < distance) {
      distance = d;
      ship = p;
    }
  }
  return { ship, distance };
}

/** For tests and tuning. */
export const PIRATE_STYLES: readonly Style[] = STYLES;
