import {
  type ArenaState,
  type Combatant,
  type Module,
  type Shadow,
  type Unit,
  BURST_SHARE,
  MODULE_KIND_META,
  MODULE_RADIUS,
  SAW_OFFSET,
  TICK_DT,
  contactRadiusOf,
  coreBonus,
  gunHeading,
  isDerelict,
  isInert,
  isModule,
  isPlayer,
  isShadowed,
  isSpared,
  isUnit,
  lookupCombatant,
  modulePower,
  shadowsOn,
  shortestAngleDelta,
  teamOf,
  lengthOf,
  isPirate,
} from "@openspace/shared";
import { mayAttack } from "./grudges.js";
import { spawnProjectile } from "./projectiles.js";
import { leadPoint, lineOfFire } from "./aim.js";
import { type Hull, hullOf, type SimContext } from "./context.js";
import { damage } from "./damage.js";
import { earn } from "./mining.js";
import { gridNearestEnemy } from "./spatial.js";
/**
 * A ship's own weapons: turrets, cannons and saws. Each fires when its
 * cooldown is up and something it may attack is where it can reach, past its
 * own hull (`shared/firing.ts`).
 */

/** A saw cuts rock this much wider than its blade, and each bite gets as much
 *  as a miner does in this long. */
const SAW_CUTS_ROCK = 24;
const SAW_BITE_SECONDS = 0.35;
/** Radius of the hole a cannon shell makes in rock. */
const SHELL_HOLE = 34;

/** What the rest of its ship casts on each gun, kept until the hull changes. */
const shadowCache = new WeakMap<Module, { hull: string; shadows: Shadow[] }>();
/** What fills which cell of a hull, worked out once per rebuild. */
const layouts = new WeakMap<Hull, string>();

function gunShadows(gun: Module, hull: Hull): Shadow[] {
  let layout = layouts.get(hull);
  if (layout === undefined) {
    layout = "";
    for (const m of hull.modules) if (m.hp > 0) layout += `${m.kind}${m.gx},${m.gy} `;
    layouts.set(hull, layout);
  }
  const kept = shadowCache.get(gun);
  if (kept?.hull === layout) return kept.shadows;
  const shadows = shadowsOn(gun, hull.modules.filter((m) => m.hp > 0));
  shadowCache.set(gun, { hull: layout, shadows });
  return shadows;
}

/**
 * Per-tick combat-module pass. Each module with `abilityRange +
 * abilityDamage + abilityCooldownSeconds` set acquires the nearest enemy
 * combatant in range that its own hull doesn't hide from it (sticky to a small over-range so it doesn't twitch
 * between targets), faces it, and fires when the cooldown clears. Same
 * cooldown-rising-edge wire signal as units — the client renders a beam
 * from the module's position to the target.
 */
export function runModuleAbilities(state: ArenaState, ctx: SimContext) {
  for (const s of state.modules.values()) {
    // Most of a hull is no gun: those are done with here.
    const meta = MODULE_KIND_META[s.kind];
    const reload = meta?.abilityCooldownSeconds ?? 0;
    if (!meta?.abilityDamage || reload <= 0) continue;
    let cooldown = ctx.moduleCooldownById.get(s.id) ?? 0;
    if (cooldown > 0) {
      cooldown = Math.max(0, cooldown - TICK_DT);
      ctx.moduleCooldownById.set(s.id, cooldown);
    }
    if (s.hp <= 0 || s.completesAt > 0 || isDerelict(s.ownerId)) continue;
    const dmg = meta.abilityDamage * modulePower(s);
    const range = meta.abilityRange ?? 0;
    /** Loaded again after this long, sooner near a Fury core. Looked up when
     *  it fires, not every tick. */
    const fired = () => {
      // A boss's cores are for its drones alone.
      const fury = isPirate(s.ownerId) ? 0 : coreBonus(hullOf(ctx, s.ownerId).modules, "fury", s);
      ctx.moduleCooldownById.set(s.id, reload / (1 + fury));
      s.fireCount = (s.fireCount + 1) & 0xffff;
    };
    if (meta.bladeReach) {
      if (cooldown <= 0 && runSaw(state, ctx, s, meta.bladeReach, dmg)) fired();
      continue;
    }
    if (range <= 0) continue;
    if (meta.shellSpeed) {
      if (cooldown > 0) continue;
      const aim = targetAhead(state, ctx, s, range, meta.fireArc ?? 0, meta.shellSpeed);
      if (!aim) continue;
      const muzzle = {
        x: s.x + Math.cos(aim.angle) * MODULE_RADIUS,
        y: s.y + Math.sin(aim.angle) * MODULE_RADIUS,
        ownerId: s.ownerId,
        color: s.color,
      };
      spawnProjectile(state, ctx, muzzle, aim.x, aim.y, meta.shellSpeed, dmg, range, SHELL_HOLE);
      fired();
      continue;
    }

    const ship = state.players.get(s.ownerId);
    if (!ship) continue;
    let shadows: Shadow[] | null = null;
    const inView = (c: Combatant) => {
      shadows ??= gunShadows(s, hullOf(ctx, s.ownerId));
      return !isShadowed(shadows, Math.atan2(c.y - s.y, c.x - s.x) - ship.rotation) && ctx.grids.rocks.inSight(s, c);
    };
    // The ship it was ordered onto comes first: the very part, or failing that
    // whatever of the ship is nearest.
    const ordered = ship.focusTargetId ? lookupCombatant(state, ship.focusTargetId) : undefined;
    let target: Combatant | null = null;
    // Taking the derelict apart can wait while there is an enemy about.
    const salvaging = ordered !== null && ordered !== undefined && isDerelict(teamOf(ordered));
    if (salvaging) {
      target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, (c) => !isDerelict(teamOf(c)) && inView(c));
    }
    if (!target && ordered && !isSpared(state, teamOf(ordered), s.ownerId)) {
      const near = ordered.hp > 0 && !isInert(ordered) && lengthOf(ordered.x - s.x, ordered.y - s.y) <= range;
      if (near && inView(ordered)) target = ordered;
      else {
        const team = teamOf(ordered);
        target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, (c) => teamOf(c) === team && inView(c));
      }
    }
    if (!target && s.targetId) {
      const held = lookupCombatant(state, s.targetId);
      if (
        held &&
        held.hp > 0 &&
        !isInert(held) &&
        mayAttack(state, s.ownerId, teamOf(held)) &&
        lengthOf(held.x - s.x, held.y - s.y) <= range * 1.1 &&
        inView(held)
      ) {
        target = held;
      }
    }
    // With nothing to shoot at it looks around every third tick, in turns with
    // the other guns, as drones do.
    if (!target && (ctx.tickIndex + s.gx + s.gy) % 3 === 0) {
      target = gridNearestEnemy(state, ctx.grids.combatants, s.ownerId, s.x, s.y, range, inView);
    }
    s.targetId = target ? target.id : "";

    if (target) {
      s.rotation = Math.atan2(target.y - s.y, target.x - s.x);
    }

    if (cooldown > 0) continue;
    if (!target) continue;
    const dx = target.x - s.x;
    const dy = target.y - s.y;
    if (dx * dx + dy * dy > range * range) continue;
    const hit = lineOfFire(s, target, state, ctx);
    damage(hit, dmg, s.ownerId, ctx, state);
    if (isUnit(hit) && meta.burstRadius) burst(hit, meta.burstRadius, dmg * BURST_SHARE, s.ownerId, state, ctx);
    fired();
  }
}

/** One bite of a saw: the enemy part nearest the middle of its blade, and every
 *  enemy drone in it. Nothing while its own ship is in the blade's way. True
 *  when it cut something. */
function runSaw(state: ArenaState, ctx: SimContext, saw: Module, reach: number, amount: number): boolean {
  const ship = state.players.get(saw.ownerId);
  if (!ship) return false;
  const heading = gunHeading(saw);
  if (isShadowed(gunShadows(saw, hullOf(ctx, ship.id)), heading)) return false;
  const x = saw.x + Math.cos(ship.rotation + heading) * SAW_OFFSET;
  const y = saw.y + Math.sin(ship.rotation + heading) * SAW_OFFSET;
  // The nearest part in the blade, an enemy's before the derelict's.
  const bite: { part: Combatant | null; distance: number; idle: boolean } = { part: null, distance: Infinity, idle: true };
  let cut = false;
  ctx.grids.combatants.forEachOtherTeamInRadius(saw.ownerId, x, y, reach + MODULE_RADIUS, (c) => {
    // Guns leave the derelict alone until ordered, to save their fire. A blade
    // held against it needs no order: putting it there is the order.
    const team = teamOf(c);
    if (c.hp <= 0 || isInert(c) || !(mayAttack(state, saw.ownerId, team) || isDerelict(team))) return;
    const d = lengthOf(c.x - x, c.y - y);
    if (d >= reach + contactRadiusOf(c)) return;
    if (isUnit(c)) {
      damage(c, amount, saw.ownerId, ctx, state, true, true);
      cut = true;
    } else {
      const idle = isDerelict(team);
      if (idle === bite.idle ? d >= bite.distance : idle) return;
      bite.distance = d;
      bite.part = c;
      bite.idle = idle;
    }
  });
  const ground = ctx.grids.rocks.grind(x, y, reach + SAW_CUTS_ROCK, SAW_BITE_SECONDS);
  if (ground.cut) {
    cut = true;
    ground.ore.forEach((got, ore) => got > 0 && earn(ctx, ship.id, got, ore));
  }
  // A blade is no shot: a shielder's bubble doesn't stop it.
  if (bite.part) damage(bite.part, amount, saw.ownerId, ctx, state, true, true);
  return cut || bite.part !== null;
}

/** A turret's shot goes off among drones: those close to the one it hit are
 *  hurt too. It is what a few guns have against a big swarm. */
function burst(at: Unit, radius: number, amount: number, attackerId: string, state: ArenaState, ctx: SimContext) {
  ctx.grids.combatants.forEachOtherTeamInRadius(attackerId, at.x, at.y, radius, (c) => {
    if (c === at || !isUnit(c) || c.hp <= 0 || isInert(c) || !mayAttack(state, attackerId, c.ownerId)) return;
    if (lengthOf(c.x - at.x, c.y - at.y) <= radius) damage(c, amount, attackerId, ctx, state);
  });
}

/** What a gun fixed to the hull should shoot at: the nearest enemy inside its
 *  arc to the side it faces with none of the hull in the way, ships before drones. */
function targetAhead(
  state: ArenaState,
  ctx: SimContext,
  gun: Module,
  range: number,
  arc: number,
  shellSpeed: number,
): { x: number; y: number; angle: number } | null {
  const ship = state.players.get(gun.ownerId);
  if (!ship) return null;
  const shadows = gunShadows(gun, hullOf(ctx, ship.id));
  let best: { x: number; y: number; angle: number } | null = null;
  let bestScore = Infinity;
  const ordered = ship.focusTargetId ? lookupCombatant(state, ship.focusTargetId) : undefined;
  const orderedTeam = ordered ? teamOf(ordered) : "";
  ctx.grids.combatants.forEachOtherTeamInRadius(gun.ownerId, gun.x, gun.y, range, (c) => {
    if (c.hp <= 0 || isInert(c) || !mayAttack(state, gun.ownerId, teamOf(c))) return;
    const d = lengthOf(c.x - gun.x, c.y - gun.y);
    if (d > range) return;
    // Lead a moving ship: shells take most of a second to cross the range.
    const team = isPlayer(c) || isModule(c) ? state.players.get(teamOf(c)) : undefined;
    const { x, y } = leadPoint(gun, c, shellSpeed, state);
    const angle = Math.atan2(y - gun.y, x - gun.x);
    const offBow = shortestAngleDelta(ship.rotation, angle);
    if (Math.abs(shortestAngleDelta(gunHeading(gun), offBow)) > arc || isShadowed(shadows, offBow)) return;
    // The derelict comes last even when ordered: it doesn't shoot back.
    const score = isDerelict(teamOf(c)) ? d + range * 3 : d + (team ? 0 : range) - (teamOf(c) === orderedTeam ? range * 2 : 0);
    if (score >= bestScore || !ctx.grids.rocks.inSight(gun, c)) return;
    bestScore = score;
    best = { x, y, angle };
  });
  return best;
}

