import { MODULE_KIND_META, type ModuleKindMeta } from "./modules.js";
import type { HullCell } from "./hull.js";
import { shortestAngleDelta } from "./math.js";

/**
 * Field of fire. What a gun can't fire past on its own ship casts a shadow on
 * it. A turret stands high, so only armor and other guns do (`tall`). A cannon
 * lies in the deck, so every other cell does, the core included, but for a
 * shield generator (`firedOver`). A saw counts as a gun fixed to the hull
 * with a narrow field: what is in front of it leaves its blade no room. Angles are in the hull's frame, 0 being the
 * bow, so a field only changes when the hull does.
 */
export interface Shadow {
  /** Toward the middle of the cell that casts it. */
  angle: number;
  /** How far it reaches to either side of that. */
  lo: number;
  hi: number;
}

/** A cell of the hull; one with no kind blocks. */
type Cell = HullCell & { kind?: string };

/** A gun on a hull. */
type Gun = HullCell & { kind: string; facing?: number };

/** Whether a gun of this kind is fixed to the hull, and can be turned by hand.
 *  Cannons and saws. */
export function isFixedGun(kind: string): boolean {
  return MODULE_KIND_META[kind]?.fireArc !== undefined;
}

/** Whether this kind cuts with a blade instead of firing. */
export function isSaw(kind: string): boolean {
  return MODULE_KIND_META[kind]?.bladeReach !== undefined;
}

/** Sides of the ship a fixed gun can face. */
export const FACINGS = 4;

/** Middle of a gun's field in the hull's frame. */
export function gunHeading(gun: { facing?: number }): number {
  return ((gun.facing ?? 0) * Math.PI * 2) / FACINGS;
}

function blocks(gun: string, part: string | undefined): boolean {
  const meta = part ? MODULE_KIND_META[part] : undefined;
  // A blade needs the room itself, whatever is there.
  if (!meta || isSaw(gun)) return true;
  return isFixedGun(gun) ? !meta.firedOver : meta.tall === true;
}

/** The shadows the rest of a hull casts on a gun at (gx, gy). */
export function shadowsOn(gun: Gun, modules: Iterable<Cell>): Shadow[] {
  const out: Shadow[] = [];
  // A blade only reaches the next cell, so nothing farther is in its way.
  const reach = isSaw(gun.kind) ? 1 : Infinity;
  const cast = (gx: number, gy: number) => {
    const dx = gx - gun.gx;
    const dy = gy - gun.gy;
    if ((dx === 0 && dy === 0) || Math.max(Math.abs(dx), Math.abs(dy)) > reach) return;
    const angle = Math.atan2(dy, dx);
    let lo = 0;
    let hi = 0;
    for (const cx of [-0.5, 0.5]) {
      for (const cy of [-0.5, 0.5]) {
        const d = shortestAngleDelta(angle, Math.atan2(dy + cy, dx + cx));
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
    }
    out.push({ angle, lo, hi });
  };
  if (isFixedGun(gun.kind)) cast(0, 0);
  for (const m of modules) if (blocks(gun.kind, m.kind)) cast(m.gx, m.gy);
  return out;
}

export function isShadowed(shadows: readonly Shadow[], angle: number): boolean {
  for (const s of shadows) {
    const d = shortestAngleDelta(s.angle, angle);
    if (d > s.lo && d < s.hi) return true;
  }
  return false;
}

/** Whether a module of this kind shoots. */
export function isGun(meta: ModuleKindMeta | undefined): boolean {
  return (meta?.abilityDamage ?? 0) > 0;
}

/** Directions looked at when judging a whole field. */
const FIELD_STEPS = 72;

/** The open stretches of a gun's field as [from, to] angles, for drawing.
 *  A gun fixed to the hull only covers an arc to the side it faces. */
export function openField(gun: Gun, modules: Iterable<Cell>): [number, number][] {
  const arc = MODULE_KIND_META[gun.kind]?.fireArc ?? Math.PI;
  const shadows = shadowsOn(gun, modules);
  const step = (2 * arc) / FIELD_STEPS;
  const out: [number, number][] = [];
  for (let i = 0; i < FIELD_STEPS; i++) {
    const from = gunHeading(gun) - arc + i * step;
    if (isShadowed(shadows, from + step / 2)) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - from) < 1e-6) last[1] = from + step;
    else out.push([from, from + step]);
  }
  return out;
}

/** Share of its field a gun can use, 0 to 1. */
export function openShare(gun: Gun, modules: Iterable<Cell>): number {
  const arc = MODULE_KIND_META[gun.kind]?.fireArc ?? Math.PI;
  return openField(gun, modules).reduce((sum, [from, to]) => sum + to - from, 0) / (2 * arc);
}
