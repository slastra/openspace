import { MODULE_KIND_META, type ModuleKindMeta } from "./modules.js";
import type { HullCell } from "./hull.js";
import { shortestAngleDelta } from "./math.js";

/**
 * Field of fire. A gun can't shoot through its own ship: every other cell of
 * the hull, the core included, casts a shadow on it, but for the low ones it
 * can fire over (`firedOver`). Angles are in the hull's
 * frame, 0 being the bow, so a field only changes when the hull does.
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

/** The shadows the rest of a hull casts on a gun at (gx, gy). */
export function shadowsOn(gun: HullCell, modules: Iterable<Cell>): Shadow[] {
  const out: Shadow[] = [];
  const cast = (gx: number, gy: number) => {
    const dx = gx - gun.gx;
    const dy = gy - gun.gy;
    if (dx === 0 && dy === 0) return;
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
  cast(0, 0);
  for (const m of modules) if (!m.kind || !MODULE_KIND_META[m.kind]?.firedOver) cast(m.gx, m.gy);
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
 *  A gun fixed to the hull only covers its arc off the bow. */
export function openField(gun: HullCell & { kind: string }, modules: Iterable<Cell>): [number, number][] {
  const arc = MODULE_KIND_META[gun.kind]?.fireArc ?? Math.PI;
  const shadows = shadowsOn(gun, modules);
  const step = (2 * arc) / FIELD_STEPS;
  const out: [number, number][] = [];
  for (let i = 0; i < FIELD_STEPS; i++) {
    const from = -arc + i * step;
    if (isShadowed(shadows, from + step / 2)) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - from) < 1e-6) last[1] = from + step;
    else out.push([from, from + step]);
  }
  return out;
}

/** Share of its field a gun can use, 0 to 1. */
export function openShare(gun: HullCell & { kind: string }, modules: Iterable<Cell>): number {
  const arc = MODULE_KIND_META[gun.kind]?.fireArc ?? Math.PI;
  return openField(gun, modules).reduce((sum, [from, to]) => sum + to - from, 0) / (2 * arc);
}
