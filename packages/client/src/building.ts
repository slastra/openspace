import {
  CORE_TYPES,
  CORE_TYPE_META,
  type CoreType,
  FACINGS,
  type HullCell,
  type HullPart,
  MAX_CORE_LEVEL,
  MODULE_KIND_META,
  type ModuleKindName,
  hullUnder,
  isCoreType,
  isFixedGun,
  isGun,
  isSaw,
  liveCores,
  moduleName,
  openShare,
  subCoreReach,
  upgradeCost,
  withBuilt,
  worldToCell,
  upgradePrice,
  partPrice,
  payPrice,
  oreFor,
  type Purse,
  timesPrice,
  coreLevelPrice,
  shortOf,
  coreFleetLevel,
  MAX_FLEET_LEVEL,
} from "@openspace/shared";
import { sfx } from "./audio.js";
import { type BuildDrag, createBuildDrag } from "./build-drag.js";
import { familyStep } from "./fleet-notes.js";
import { FACING_NAMES, blockedNote, capitalized, coverNote, gunFields, recycleNote, speedNote, upgradeOffer } from "./build-notes.js";
import { type NotePart, coreCovers, coreEffect, coreNote } from "./core-notes.js";
import type { LocalPlayer } from "./entities/players.js";
import { isTouch } from "./hud/device.js";
import { hud } from "./hud/hudState.svelte.js";
import type { ModuleRemovals } from "./module-removals.js";
import { refuse } from "./notices.js";
import { oreMark, priceMarks } from "./price-marks.js";
import { NO_CORE_TEXT, PLACE_BLOCK_TEXT, type PlaceBlock, placeBlock } from "./placing.js";
import { createPlacementGhost } from "./render/modules.js";
import { CORE_COLOR } from "./render/palette.js";
import { canUpgrade, dependents, holdsOthers } from "./ship-facts.js";
import { ORE_SOURCE } from "./spawn-keys.js";
import { cursorAt } from "./steering.js";
import type { World } from "./world.js";

/** What a click on one of the ship's parts does, when nothing is being placed. */
type Tool = "recycle" | "upgrade" | "turn";

/** The ship's own modules. */
type Parts = ReturnType<World["hulls"]["of"]>;

/** The field drawn around a core about to be placed or raised. */
type CoreField = Parameters<ReturnType<typeof createPlacementGhost>["showCore"]>[0];

/** A module that was asked for and hasn't shown up by now won't. */
const ORDER_WAIT_MS = 1500;

/** A gun that can use less of its field than this is as good as walled in. */
const BLIND_BELOW = 0.08;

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

/**
 * Changing the ship: a part in hand to place, or a tool to use on the parts it
 * has. Its keys and clicks, the ghost under the cursor, and the line that says
 * what a click does.
 */
export function createBuilding(w: World, leaving: ModuleRemovals) {
  const { renderer, input, net, hulls, modules, remotes, rocks } = w;
  /** The kind the next click places. Never set along with `tool`. */
  let placing: ModuleKindName | null = null;
  let tool: Tool | null = null;
  /** What the core being placed is repaired into. Set while `placing` one. */
  let coreType: CoreType = "bastion";
  /** Where the next cannon placed will point (gunHeading). */
  let facing = 0;
  /** Modules being laid by holding the button down (see build-drag.ts). */
  let drag: BuildDrag | null = null;
  /** Asked of the server and not on the ship yet. They count as built for the
   *  next placement, which is why each has a time to give up on it. */
  const ordered: (HullPart & { until: number; core?: string })[] = [];
  // Lives in world space, and shows while there is something to point at.
  const placementGhost = createPlacementGhost();
  placementGhost.container.visible = false;
  renderer.world.addChild(placementGhost.container);

  /** Take up a part to place, or a tool, and put down whatever was in hand. */
  const hold = (kind: ModuleKindName | null, next: Tool | null = null) => {
    placing = kind;
    tool = next;
    drag = null;
    placementGhost.container.visible = kind !== null;
    w.local?.prediction.cancelJump();
  };
  const cancel = () => hold(null);
  /** Whether the cursor is for the ship's parts for now. */
  const working = () => placing !== null || tool !== null;

  for (const [key, kind] of BUILD_BINDINGS) input.onKeyTap(key, () => hold(placing === kind ? null : kind));
  CORE_TYPES.forEach((type, i) => {
    input.onKeyTap(`Digit${i + 1}`, () => {
      const { local } = w;
      if (!local || local.hp <= 0) return;
      const again = placing === "subcore" && coreType === type;
      cancel();
      if (again) return;
      if (!local.hasCore) return refuse(NO_CORE_TEXT);
      if (hud.core?.place === "limit") return refuse("Your ship can't hold more cores. Upgrade one instead.");
      if (hud.core?.place === "credits") return refuse(`Repairing a core takes ${hud.core.short} more minerals.`);
      const price = partPrice("subcore", type);
      if (shortOf(local, price) !== null) return refuse(`A ${CORE_TYPE_META[type].name} core costs ${priceMarks(price)}. ${ORE_SOURCE}`);
      coreType = type;
      hold("subcore");
    });
  });
  input.onKeyTap("KeyI", () => {
    const { local } = w;
    if (!local || local.hp <= 0) return;
    const again = tool === "upgrade";
    cancel();
    if (again) return;
    if (!local.hasCore) return refuse(NO_CORE_TEXT);
    if (!hud.core?.upgradable) {
      return refuse(hud.core?.placed ? "Your cores can't go any higher right now." : "No core to upgrade. Repair this one and place it first.");
    }
    hold(null, "upgrade");
  });
  input.onKeyTap("KeyC", () => {
    const { local } = w;
    if (!local || local.hp <= 0) return;
    if (!local.hasCore) return refuse(NO_CORE_TEXT);
    if (!hud.core?.mends) return refuse("Nothing to heal. The core stays aboard.");
    if (placing === "subcore" || tool === "upgrade") cancel();
    net.useCore();
  });
  input.onKeyTap("KeyX", () => hold(null, tool === "recycle" ? null : "recycle"));
  input.onKeyTap("KeyV", () => {
    const { local } = w;
    if (!local || local.hp <= 0) return;
    if (placing && isFixedGun(placing)) {
      facing = (facing + 1) % FACINGS;
      return;
    }
    const again = tool === "turn";
    cancel();
    if (again) return;
    if (!hulls.of(net.sessionId).some((m) => isFixedGun(m.kind))) return refuse("No cannon or saw to turn. Turrets aim by themselves.");
    hold(null, "turn");
  });
  input.onKeyTap("Escape", cancel);
  input.onRightClick(cancel);

  const blockAt = (kind: ModuleKindName, cell: HullCell, run: readonly HullCell[]): PlaceBlock | null => {
    const { local } = w;
    if (!local) return "blocked";
    const own = withBuilt<HullPart, HullPart>(hulls.of(net.sessionId), [...ordered, ...run.map((c) => ({ ...c, kind }))]);
    // A drag either replaces hull or adds to the ship, as it began.
    if (run[0] && isHullAt(kind, run[0]) !== isHullAt(kind, cell)) return "occupied";
    // One core aboard at most, so one sub core at a time.
    if (kind === "subcore" && (!local.hasCore || run.length > 0 || ordered.some((o) => o.kind === kind))) return "core";
    return placeBlock(kind, cell, own, purseAfter(local, [...ordered, ...run.map(() => ({ kind }))]), local, remotes.values(), hulls, rocks.grids(), kind === "subcore" ? coreType : undefined);
  };
  /** What a pilot has left once these parts are paid for. */
  const purseAfter = (local: LocalPlayer, parts: readonly { kind: string; core?: string }[]): Purse => {
    const { credits, jade, cobalt, ruby, iron } = local;
    const purse = { credits, jade, cobalt, ruby, iron };
    for (const part of parts) payPrice(purse, partPrice(part.kind, part.core));
    return purse;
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
    const { local } = w;
    if (!local) return false;
    // What is left once everything ordered so far is paid for.
    const purse = purseAfter(local, ordered);
    for (const r of run) {
      const price = upgradePrice(upgradeTarget(kind, r) ?? m);
      if (price) payPrice(purse, price);
    }
    return upgradeOffer(m, purse).ok;
  };
  const cellAt = (sx: number, sy: number): HullCell => {
    const world = renderer.camera.screenToWorld(sx, sy);
    return worldToCell(w.local?.pose ?? { x: 0, y: 0, rotation: 0 }, world.x, world.y);
  };
  input.onPress((sx, sy, touch) => {
    const { local } = w;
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
      ordered.push({ kind: placing, gx, gy, facing, core: placing === "subcore" ? coreType : undefined, until: performance.now() + ORDER_WAIT_MS });
    }
    if (placing === "subcore") cancel(); // that was the only one
  });

  /** Use the tool in hand on what is at `at`. */
  const applyTool = (local: LocalPlayer, at: { x: number; y: number }) => {
    if (tool === "recycle") {
      const cell = worldToCell(local.pose, at.x, at.y);
      // Leaves out what is already on its way off, so a branch can be taken
      // apart faster than the server answers.
      const own = hulls.of(net.sessionId).filter((m) => !leaving.isRecycled(m.id));
      const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy);
      if (!target) return;
      // The server refuses this too; say why instead of doing nothing.
      if (holdsOthers(target, own)) {
        placementGhost.reject();
        return refuse("Other modules hang from that one. Recycle those first.");
      }
      // Stays in recycle mode, so taking a branch apart is a run of clicks.
      net.recycleModule(target.id);
      leaving.recycle(target.id, performance.now());
      return;
    }
    if (tool === "upgrade") {
      const cell = worldToCell(local.pose, at.x, at.y);
      const target = hulls.of(net.sessionId).find((m) => m.gx === cell.gx && m.gy === cell.gy);
      if (!target || !canUpgrade(target)) {
        const busy = target?.kind === "subcore" && target.upgradesAt > 0;
        return refuse(busy ? "That core is still taking in its last level." : target?.level === MAX_CORE_LEVEL ? "That core is at its highest level." : "Pick one of your finished cores.");
      }
      const price = coreLevelPrice(target.core);
      if (shortOf(local, price) !== null) {
        placementGhost.reject();
        return refuse(`Raising that core takes ${price.ore ? oreMark(price.ore, price.amount) : priceMarks(price)}. ${ORE_SOURCE}`);
      }
      net.upgradeCore(target.id);
      cancel();
      return;
    }
    if (tool === "turn") {
      const cell = worldToCell(local.pose, at.x, at.y);
      const target = hulls.of(net.sessionId).find((m) => m.gx === cell.gx && m.gy === cell.gy && isFixedGun(m.kind));
      if (!target) return refuse("Pick one of your cannons or saws.");
      const next = (target.facing + 1) % FACINGS;
      net.turnGun(target.id, next);
      // At once, so quick clicks add up.
      target.face(next);
      sfx.play("place");
      return;
    }
  };

  /** The ghost of what is about to be placed, and what it would do. */
  const showPlacing = (local: LocalPlayer, kind: ModuleKindName, own: Parts, under: HullCell): CoreField => {
    if (input.active) drag?.moveTo(under);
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
    const count = run.length > 1 ? `${run.length} for ${priceMarks(timesPrice(partPrice(kind), run.length))}` : "";
    const swaps = next.filter((c) => isHullAt(kind, c)).length;
    const swapNote = swaps ? `Replaces hull, −${swaps * MODULE_KIND_META.hull!.supplyContribution} supply` : "";
    const total = [count, swapNote, block ? "" : coverNote(own, next), block ? "" : speedNote(own, next)].filter(Boolean).join(" · ");
    placementGhost.setNote(
      block === null || run.length > 1,
      block && run.length <= 1 ? (block === "ore" ? `${kind === "subcore" ? `${CORE_TYPE_META[coreType].name} core` : capitalized(kind)} costs ${priceMarks(partPrice(kind, coreType))}` : PLACE_BLOCK_TEXT[block]) : blind ? (isFixedGun(kind) ? `${blockedNote(kind)}${isTouch ? "" : ", V turns it"}` : "Armor or guns block its shots") : total,
    );
    if (raised.length > 1) {
      const all = { gold: 0, ore: oreFor(kind), amount: 0 };
      for (const c of raised) {
        const price = upgradePrice(upgradeTarget(kind, c) ?? { kind });
        all.gold += price?.gold ?? 0;
        all.amount += price?.amount ?? 0;
      }
      placementGhost.setNote(true, `${raised.length} upgrades for ${priceMarks(all)}`);
    } else if (target && run.length === 0) {
      const offer = upgradeOffer(target, local);
      placementGhost.setNote(offer.ok || offer.busy === true, offer.text);
    } else if (raised.length === 1) {
      const first = upgradeTarget(kind, raised[0]!);
      if (first) placementGhost.setNote(true, upgradeOffer(first, local).text);
    }
    if (kind === "subcore" && block === null) {
      const added = { ...cell, kind, core: coreType, level: 1 };
      const after = withBuilt<NotePart, NotePart>(own, [added]);
      const note = coreNote(coreType, 1, own, after);
      // Whatever it does for the ship, its family of drones gains a level.
      const more = coreFleetLevel(local.fleet, coreType) < MAX_FLEET_LEVEL;
      placementGhost.setNote(note.ok || more, `${note.text} · ${familyStep(coreType, local.fleet)}`, true);
      return { ...cell, reach: subCoreReach(1), color: CORE_COLOR[coreType], covers: coreCovers(coreType, own, after) };
    }
    return null;
  };

  const showRecycling = (local: LocalPlayer, own: Parts, cell: HullCell) => {
    const target = own.find((m) => m.gx === cell.gx && m.gy === cell.gy);
    placementGhost.container.visible = target !== undefined;
    if (target) {
      const holds = holdsOthers(target, own);
      placementGhost.update(local.pose, own, cell);
      placementGhost.showOpenCells(false);
      placementGhost.showFields([]);
      placementGhost.showPlan([], liveCores(own), dependents(own, cell));
      // A core takes its drones' levels with it.
      const drops = target.finished && isCoreType(target.core) && target.level > 0 ? ` · ${familyStep(target.core, local.fleet, -target.level)}` : "";
      placementGhost.setNote(!holds, holds ? "Holds others" : `${recycleNote(target, local.hasCore)}${drops}`);
    }
  };

  /** How much farther the core under the cursor would reach. */
  const showUpgrading = (local: LocalPlayer, own: Parts, cell: HullCell): CoreField => {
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
        const price = coreLevelPrice(target.core);
        placementGhost.setNote(
          shortOf(local, price) === null,
          `Level ${level} · ${note.ok ? note.text : coreEffect(target.core, level)} · ${familyStep(target.core, local.fleet)} · ${price.amount} ${price.ore}`,
        );
        return { ...cell, reach: subCoreReach(level), color: CORE_COLOR[target.core], covers: coreCovers(target.core, own, raised) };
      }
    }
    return null;
  };

  const showTurning = (local: LocalPlayer, own: Parts, cell: HullCell) => {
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
  };

  /** Dim what the tool in hand can't be used on, and pulse the rest. */
  const markParts = (now: number) => {
    if (tool) {
      // The few cores to pick from have to stand out from the rest of the ship.
      const pulse = tool !== "recycle" ? 0.88 + 0.12 * Math.sin(now / 140) : 0.55 + 0.35 * Math.sin(now / 140);
      const own = hulls.of(net.sessionId);
      for (const s of modules.values()) {
        const able = s.ownerId === net.sessionId && (tool === "upgrade" ? canUpgrade(s) : tool === "turn" ? isFixedGun(s.kind) : !holdsOthers(s, own));
        s.view.container.alpha = able ? pulse : 0.35;
      }
    } else {
      // Restore default alpha on exit. Cheap to set every frame; only matters
      // for one frame after the mode flips off.
      for (const s of modules.values()) s.view.container.alpha = 1;
    }
  };

  const modeHint = (): string => {
    if (tool === "recycle") return isTouch ? "Recycle · tap a part or a drone card" : "Recycle · [Click] a part or press a drone's key · [Esc] done";
    if (tool === "turn") return isTouch ? "Turn · tap a cannon or saw" : "Turn · [Click] a cannon or saw · [Esc] done";
    if (tool === "upgrade") return isTouch ? "Upgrade · tap a core" : "Upgrade · [Click] a core · [Esc] keep it for later";
    if (placing === null) return "";
    if (placing === "subcore") return `${CORE_TYPE_META[coreType].name} core · ${isTouch ? "tap a cell" : "[Click] a cell · [Esc] keep it for later"}`;
    const raises = hulls.of(net.sessionId).some((m) => m.kind === placing && m.finished && m.upgradesAt <= 0 && upgradeCost(m) !== null);
    const name = capitalized(moduleName(placing));
    if (isTouch) return `${name} · ${raises ? "tap a cell to build, tap or drag yours to upgrade" : "tap or drag to build"}`;
    return `${name} · [Click] or drag to build${raises ? ", click or drag yours to upgrade" : ""}${isFixedGun(placing) ? " · [V] turn" : ""} · [Esc] done`;
  };

  return {
    get placing() {
      return placing;
    },
    get recycling() {
      return tool === "recycle";
    },
    /** Whether clicks change the ship, so the cursor doesn't steer it. */
    get busy() {
      return working();
    },
    cancel,
    /** Whether a click at `at` was meant for the ship's own parts. */
    click(at: { x: number; y: number }): boolean {
      const meant = working(); // using a tool can put it down
      if (meant && tool && w.local) applyTool(w.local, at);
      return meant;
    },
    /** Forget what was asked for once it is there, or won't come. */
    settle(now: number) {
      for (let i = ordered.length - 1; i >= 0; i--) {
        const o = ordered[i]!;
        const built = hulls.of(net.sessionId).some((m) => m.kind === o.kind && m.gx === o.gx && m.gy === o.gy);
        if (built || now > o.until || !w.local || w.local.hp <= 0) ordered.splice(i, 1);
      }
      if (!w.local || w.local.hp <= 0) drag = null;
    },
    render(dt: number, now: number) {
      const { local } = w;
      let coreField: CoreField = null;
      if (local && working()) {
        const own = hulls.of(net.sessionId);
        const cursor = cursorAt(local, input, renderer);
        const cell = worldToCell(local.pose, cursor.x, cursor.y);
        if (placing) coreField = showPlacing(local, placing, own, cell);
        else if (tool === "recycle") showRecycling(local, own, cell);
        else if (tool === "upgrade") coreField = showUpgrading(local, own, cell);
        else showTurning(local, own, cell);
      }
      if (!(placing && isFixedGun(placing))) placementGhost.showFacing(null);
      placementGhost.showCore(coreField);
      placementGhost.tick(dt);
      if (tool === "upgrade" && !local?.hasCore) cancel();
      markParts(now);
      input.releaseClicks = working();
      hud.inMode = placing !== null || tool !== null;
      hud.canTurn = tool === "turn" || (placing !== null && isFixedGun(placing)) || hulls.of(net.sessionId).some((m) => isFixedGun(m.kind));
      hud.coreMode = tool === "upgrade" ? "upgrade" : placing === "subcore" ? coreType : null;
      hud.modeHint = modeHint();
    },
  };
}
