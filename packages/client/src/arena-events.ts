import {
  type CoreBlastEvent,
  type DerelictEvent,
  type EmoteKind,
  type FleetLevelEvent,
  type GameEvent,
  type StrikeEvent,
  type ThreatEvent,
  type WantedEvent,
  isCoreType,
  isPirate,
  moduleName,
  oreFor,
} from "@openspace/shared";
import type { Allies } from "./allies.js";
import { sfx } from "./audio.js";
import { capitalized } from "./build-notes.js";
import { familyText, levelNews } from "./fleet-notes.js";
import { CORE_CSS } from "./hud/core-colors.js";
import { createCreditPopup } from "./effects/credit-popup.js";
import { createEmoteBubble } from "./effects/emote-bubble.js";
import { createCoreBlast, createCoreFuse, createExplosion } from "./effects/explosion.js";
import { createRespawnPulse } from "./effects/respawn.js";
import { createBeamStrike } from "./effects/strike.js";
import { hud } from "./hud/hudState.svelte.js";
import type { Impacts } from "./impacts.js";
import { DERELICT_REACH, type DerelictSign } from "./render/derelict.js";
import { type PartKill, type Reward, mergeKills, mergeRewards } from "./rewards.js";
import { threatNote } from "./threat-notes.js";
import type { World } from "./world.js";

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

/** Rewards for parts destroyed this close together are shown as one sum. */
const REWARD_MERGE = 110;

/** Told how to take the derelict apart this far from its ends. */
const NEAR_DERELICT = 350;

/** What the server tells everyone, or this pilot, happened: said in the feed,
 *  heard, and shown where it was. */
/** Seconds into the charging sound at which it peaks. */
const BEAM_CHARGE_PEAK = 1.85;

export function createArenaEvents(w: World, { allies, derelictSign, impacts, scored }: { allies: Allies; derelictSign: DerelictSign; impacts: Impacts; scored: () => void }) {
  const { renderer, effects, minimap, net, remotes } = w;
  /** Whether a pilot flies with this one. By the pilot list and not by the
   *  ships in view: allies are mostly somewhere else. */
  const isMate = (id: string): boolean => {
    const own = hud.players.find((p) => p.isLocal)?.alliance ?? "";
    return own !== "" && id !== net.sessionId && hud.players.find((p) => p.id === id)?.alliance === own;
  };
  const { fx } = renderer;
  const { rumble } = impacts;
  /** Whether the pilot has been told what to do with this derelict. */
  let toldToShoot = false;

  /** What destroyed parts paid since the last frame. */
  const partRewards: Reward[] = [];
  const partKills: PartKill[] = [];
  /** The names bosses have gone by, to tell one from a pirate when it sinks. */
  const bosses = new Set<string>();

  /** A core is going up: a ship's own after a moment's warning. */
  function hearCoreBlast({ ownerId, x, y, radius, color, fuseMs }: CoreBlastEvent) {
    const { local } = w;
    const blow = () => {
      effects.add(createCoreBlast(fx, x, y, color, radius));
      rumble(x, y, 12 + radius / 18);
      sfx.play("bigExplode", { x, y, volume: Math.min(1.5, 0.8 + radius / 500) });
    };
    if (fuseMs <= 0) return blow();
    const threat = ownerId !== net.sessionId && !remotes.get(ownerId)?.ally && !allies.inTruce(ownerId);
    effects.add(createCoreFuse(fx, { x, y }, radius, color, fuseMs / 1000, threat, blow));
    if (threat && local && local.hp > 0 && Math.hypot(local.pose.x - x, local.pose.y - y) < radius + 60) sfx.play("alarm");
  }

  /** A named boss is about to strike. */
  function hearStrike({ ownerId, shape, x, y, radius, angle, length, fuseMs }: StrikeEvent) {
    const boss = () => {
      const r = remotes.get(ownerId);
      return r && r.hp > 0 ? { x: r.renderedX, y: r.renderedY } : null;
    };
    // Out of sight of the boss, a pilot is out of its reach too.
    const color = remotes.get(ownerId)?.color;
    if (!color) return;
    if (shape === "beam") {
      // Sped up or slowed so that it peaks as the beam fires.
      sfx.play("beamCharge", { rate: Math.max(0.8, Math.min(1.4, BEAM_CHARGE_PEAK / (fuseMs / 1000))) });
      effects.add(
        createBeamStrike(fx, boss, { angle, length, radius, color, seconds: fuseMs / 1000 }, () => {
          const at = boss();
          if (!at) return;
          // Heard from the place along it nearest the pilot.
          const { local } = w;
          const along = local && local.hp > 0 ? Math.max(0, Math.min(length, (local.pose.x - at.x) * Math.cos(angle) + (local.pose.y - at.y) * Math.sin(angle))) : 0;
          sfx.play("beamFire", { x: at.x + Math.cos(angle) * along, y: at.y + Math.sin(angle) * along, volume: 1.2 });
          rumble(at.x, at.y, 16);
        }),
      );
      return;
    }
    effects.add(
      createCoreFuse(fx, { x, y }, radius, color, fuseMs / 1000, true, () => {
        if (!boss()) return;
        effects.add(createExplosion(fx, x, y, radius, color));
        rumble(x, y, 9);
        sfx.play("bomb", { x, y, volume: 1.2 });
      }),
    );
  }

  function hearThreat({ level, up, name }: ThreatEvent) {
    const best = up && level > hud.bestThreat && hud.bestThreat > 1 ? [threatNote(level), "A new best"] : [threatNote(level)];
    hud.pushFeedEntry({ kind: "threat", level, up, name, note: up ? best.join(". ") : "Pirates ease off" });
    sfx.play(up ? "alarm" : "claim");
  }

  /** The bounty: say when it starts and ends, and keep the map up to date. */
  function hearWanted(event: WantedEvent) {
    const { phase, id, name, color, reward, by } = event;
    const own = id === net.sessionId;
    const standing = phase === "on" || phase === "here";
    minimap.wanted = standing ? { x: event.x, y: event.y, own, at: performance.now() } : null;
    const known = hud.wanted?.id === id;
    if (!standing) hud.wanted = null;
    else if (!known || hud.wanted?.reward !== reward) hud.wanted = { id, reward };
    if (phase === "here") return;
    hud.pushFeedEntry({ kind: "wanted", phase, own, name, color, reward, by: by && { name: by.id === net.sessionId ? "You" : by.name, color: by.color } });
    if (phase === "on") sfx.play("hunted");
    if (phase === "claimed" && by?.id === net.sessionId) sfx.play("kill");
    if (phase === "claimed" && by?.id === net.sessionId) effects.add(createCreditPopup(event.x, event.y, reward));
    // Collected by a ship that is gone already, by its core's blast for one.
    if (phase === "claimed" && by?.id === net.sessionId && hud.isDead) {
      hud.pushFeedEntry({ kind: "notice", text: "Your share of the bounty comes with your next ship", good: true });
    }
  }

  /** A ship's cores add up to another level for a family of its drones. */
  function hearFleetLevel(event: FleetLevelEvent) {
    const { playerId, level, was } = event;
    if (!isCoreType(event.core)) return;
    const own = playerId === net.sessionId;
    const { local } = w;
    const r = remotes.get(playerId);
    const at = own && local ? local.pose : r && { x: r.renderedX, y: r.renderedY };
    // The core gives off a ring in its own color when the level lands.
    if (at && level > was) effects.add(createRespawnPulse(fx, at.x, at.y, CORE_CSS[event.core]));
    if (own) {
      hud.pushFeedEntry({ kind: "notice", good: level > was, text: levelNews(event.core, level, was) });
      if (level > was) sfx.play("levelUp");
    } else if (r && isPirate(playerId) && level < was) {
      // Worth knowing in a fight with a boss: that is how it is taken apart.
      hud.pushFeedEntry({ kind: "notice", good: true, text: `The ${r.name} lost a core. Its ${familyText(event.core)} are weaker` });
    }
  }

  /** Say when the derelict comes and goes, and pass the report on. */
  function hearDerelict(event: DerelictEvent) {
    derelictSign.hear(event);
    const say = (text: string) => hud.pushFeedEntry({ kind: "notice", text });
    if (event.fresh) {
      toldToShoot = false;
      say("A derelict ship has drifted in, full of minerals. It's marked on your map");
      sfx.play("derelict");
    } else if (event.phase === "over") {
      say("The derelict is broken up. Its core is adrift for whoever gets there first");
    }
  }

  function hear(event: GameEvent) {
    const { local } = w;
    // Translate the wire event into a feed entry. The local-player
    // highlight is computed here (NetClient handler is the only place
    // we both have the event AND know the local sessionId).
    if (event.kind === "kill") {
      if (event.killerId === net.sessionId) {
        scored();
        // A pirate is one of many: a pilot or a boss is the one that counts.
        sfx.play("kill", { volume: isPirate(event.victimId) && !bosses.has(event.victimName) ? 0.5 : 1 });
      }
      hud.pushFeedEntry({
        kind: "kill",
        killerName: event.killerName,
        killerColor: event.killerColor,
        victimName: event.victimName,
        victimColor: event.victimColor,
        byEdge: event.byEdge,
        byRock: event.byRock,
        involvesLocal:
          event.killerId === net.sessionId ||
          event.victimId === net.sessionId,
      });
      if (event.victimId === net.sessionId) {
        if (event.killerName) hud.killedBy = { name: event.killerName, color: event.killerColor };
        // Nobody did it: say what did.
        else if (event.byEdge) hud.killedBy = { name: "the edge of the arena", color: "var(--danger)" };
        else if (event.byRock) hud.killedBy = { name: "hitting a rock too fast", color: "var(--text)" };
      }
    } else if (event.kind === "core-blast") {
      hearCoreBlast(event);
    } else if (event.kind === "strike") {
      hearStrike(event);
    } else if (event.kind === "threat") {
      hearThreat(event);
    } else if (event.kind === "emote") {
      hud.pushFeedEntry({
        kind: "emote",
        senderName: event.senderName,
        senderColor: event.senderColor,
        emote: event.emote,
        mate: isMate(event.senderId),
      });
      // World-space bubble above the sender's ship — only renders if
      // the sender is in our AOI (we have their ship position). When
      // they're not, the toast in the feed is the universal cue.
      const glyph = EMOTE_GLYPHS[event.emote];
      if (glyph) {
        const senderId = event.senderId;
        const anchor = () => {
          const { local } = w;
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
    } else if (event.kind === "module-kill") {
      partKills.push({ label: moduleName(event.moduleKind), victimId: event.victimId, victimName: event.victimName, victimColor: event.victimColor, reward: event.reward });
      partRewards.push({ x: event.x, y: event.y, amount: event.reward });
    } else if (event.kind === "core-used") {
      const own = event.playerId === net.sessionId;
      const r = remotes.get(event.playerId);
      const at = own && local ? local.pose : r && { x: r.renderedX, y: r.renderedY };
      if (at) {
        effects.add(createRespawnPulse(fx, at.x, at.y, own && local ? local.color : r!.color));
        sfx.play("respawn", at);
      }
    } else if (event.kind === "hunted") {
      hud.pushFeedEntry({ kind: "hunted", name: event.name, color: event.color, ramming: event.ramming, bounty: event.bounty, pack: event.pack, called: event.called, scouted: event.scouted });
      sfx.play("hunted");
    } else if (event.kind === "scout") {
      const text = {
        here: "A Scout is sizing up your ship. Sink it before it gets away",
        away: "The Scout got away. The next pack will be built to beat your ship",
        sunk: "The Scout is sunk, and what it saw with it",
      }[event.phase];
      hud.pushFeedEntry({ kind: "notice", good: event.phase === "sunk", text });
      sfx.play(event.phase === "here" ? "hunted" : event.phase === "sunk" ? "kill" : "alarm");
    } else if (event.kind === "fury") {
      hud.pushFeedEntry({ kind: "notice", good: false, text: `The ${event.name} is furious and attacks faster` });
      sfx.play("alarm");
    } else if (event.kind === "fleet-level") {
      hearFleetLevel(event);
    } else if (event.kind === "scrapped") {
      const name = `${capitalized(event.unitKind)} drone`;
      const ore = event.ore > 0 ? ` and ${event.ore} ${oreFor(event.unitKind) ?? "ore"}` : "";
      hud.pushFeedEntry({ kind: "notice", good: true, text: event.refund > 0 ? `${name} scrapped, +${event.refund} mineral${event.refund === 1 ? "" : "s"}${ore}` : `${name} scrapped` });
    } else if (event.kind === "wanted") {
      hearWanted(event);
    } else if (event.kind === "boss") {
      minimap.markBoss(event.x, event.y, event.cores);
      bosses.add(event.name);
      if (event.arrived) {
        hud.pushFeedEntry({ kind: "boss", name: event.name, color: event.color, cores: event.cores, named: event.named });
        sfx.play("horn");
      }
    } else if (event.kind === "derelict") {
      hearDerelict(event);
    } else if (event.kind === "ally-invited") {
      allies.hearInvite(event);
    } else if (event.kind === "ally-news") {
      allies.hearNews(event);
    } else if (event.kind === "ally-where") {
      allies.hearWhere(event);
    }
  }

  return {
    hear,
    /** The parts destroyed since the last frame, summed up. */
    sumUpParts() {
      // One sum for the parts that went together, in a crash or a blast.
      for (const sum of mergeRewards(partRewards, REWARD_MERGE)) {
        effects.add(createCreditPopup(sum.x, sum.y, sum.amount, sum.count > 1 ? 1.25 : 1));
      }
      partRewards.length = 0;
      for (const { label, count, ...kill } of mergeKills(partKills)) hud.pushFeedEntry({ kind: "bounty", moduleLabel: label, count, ...kill });
      partKills.length = 0;
    },
    /** The pilot is at `at`, and a derelict is about. */
    nearDerelict(wreck: { x: number; y: number }, at: { x: number; y: number }) {
      if (!toldToShoot && Math.hypot(wreck.x - at.x, wreck.y - at.y) < DERELICT_REACH + NEAR_DERELICT) {
        toldToShoot = true;
        hud.pushFeedEntry({ kind: "notice", text: "Click the derelict to open fire, or cut in with a saw. Your miners fetch what breaks off" });
      }
    },
  };
}
