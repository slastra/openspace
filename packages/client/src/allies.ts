import { type AllyInvitedEvent, type AllyNewsEvent, type AllyWhereEvent, INVITE_MS, MAX_ALLIANCE, TRUCE_MS, lerp } from "@openspace/shared";
import type { RemotePlayer } from "./entities/players.js";
import type { AllyPointer, hud as Hud, TeamNote } from "./hud/hudState.svelte.js";
import type { InputState } from "./input.js";
import type { NetClient } from "./net/client.js";
import type { Minimap } from "./render/minimap.js";

/** An ally who moved further than this between reports jumped. */
const ALLY_LEAP = 500;
/** How long news of the alliance stays up, when nothing runs down with it. */
const NEWS_MS = 6000;
/** How often the ship of whoever is asking gives off a ring. */
const RING_EVERY_MS = 1500;
/** The color of the team, as the HUD has it (--ok-hi). */
const TEAM_COLOR = "#a5c88c";

type Point = { x: number; y: number };

/** Everything it touches is handed in, so it runs without a page. */
export interface AlliesDeps {
  hud: Pick<typeof Hud, "players" | "invites" | "asked" | "allyHealth" | "allyPointers" | "ally" | "teamNote">;
  net: Pick<NetClient, "sessionId" | "inviteAlly" | "answerAlly" | "leaveAlliance">;
  input: Pick<InputState, "onKeyTap">;
  remotes: ReadonlyMap<string, Pick<RemotePlayer, "sideWith" | "renderedX" | "renderedY">>;
  minimap: Pick<Minimap, "allies">;
  /** Play one of the sounds it makes. */
  play(sound: "core" | "claim" | "deny"): void;
  /** A ring in the world, around the ship of somebody who is asking. */
  ring(at: Point, color: string): void;
  /** Direction and distance to a point off the screen; null when it's on it. */
  wayTo(from: Point, to: Point): { angle: number; distance: number } | null;
}

/**
 * The player's side of alliances: invitations out and in, the truce after
 * one ends, and where allies are, on the map and as pointers at the edge of
 * the screen. Who is in an alliance comes with the list of pilots.
 */
export function createAllies({ hud, net, input, remotes, minimap, play, ring, wayTo }: AlliesDeps) {
  /** Former allies, and until when neither side can hurt the other. */
  const truces = new Map<string, number>();
  /** Where the server last said each ally was. */
  let allySpots: AllyWhereEvent["allies"] = [];
  /** Where each is drawn: from out of view, eased between reports. */
  const allyAt = new Map<string, Point>();
  /** Those who invited us and have been in the list of pilots since. */
  const met = new Set<string>();
  /** Invitations that have been said a second time. */
  const reminded = new Set<string>();
  /** When the one asking next gives off a ring. */
  let nextRing = 0;

  /** Put news of the alliance up, over whatever was there. */
  const tell = (note: Omit<TeamNote, "from" | "ms" | "timed" | "before" | "after"> & Partial<Pick<TeamNote, "before" | "after">>, ms = NEWS_MS, timed = false) => {
    hud.teamNote = { before: "", after: "", ...note, from: performance.now(), ms, timed };
  };
  const colorOf = (id: string) => hud.players.find((p) => p.id === id)?.color;

  hud.ally = {
    invite(id) {
      hud.asked[id] = performance.now() + INVITE_MS;
      net.inviteAlly(id);
      const asked = hud.players.find((p) => p.id === id);
      if (asked) tell({ label: "Waiting for an answer", before: "You asked ", name: asked.name, color: asked.color, after: " to team up", tone: "wait" }, INVITE_MS, true);
    },
    leave: () => net.leaveAlliance(),
  };
  const answer = (accept: boolean) => {
    const [first, ...rest] = hud.invites;
    if (!first) return;
    hud.invites = rest;
    net.answerAlly(first.id, accept);
  };
  input.onKeyTap("KeyJ", () => answer(true));
  input.onKeyTap("KeyK", () => answer(false));

  return {
    /** Whether a truce with this pilot still holds. */
    inTruce: (id: string) => (truces.get(id) ?? 0) > performance.now(),

    /** Somebody asked us to team up. */
    hearInvite(event: AllyInvitedEvent) {
      const until = performance.now() + INVITE_MS;
      met.delete(event.id);
      reminded.delete(event.id);
      hud.invites = [...hud.invites.filter((i) => i.id !== event.id), { id: event.id, name: event.name, color: event.color, until }];
      play("claim");
    },

    hearNews({ news, id, name }: AllyNewsEvent) {
      const color = colorOf(id);
      delete hud.asked[id];
      if (news === "joined") {
        truces.delete(id);
        hud.invites = [];
        tell({ label: "Team", before: "You and ", name, color, after: " are allies", tone: "good" });
        play("core");
      } else if (news === "left" || news === "over") {
        // Up for as long as the truce, which runs down under it.
        const label = `Truce for ${TRUCE_MS / 1000} seconds`;
        if (id === net.sessionId) {
          for (const a of allySpots) truces.set(a.id, performance.now() + TRUCE_MS);
          tell({ label, before: "You left the alliance", tone: "over" }, TRUCE_MS, true);
        } else {
          truces.set(id, performance.now() + TRUCE_MS);
          tell({ label, name, color, after: " left the alliance", tone: "over" }, TRUCE_MS, true);
        }
        play("claim");
      } else {
        if (news === "declined") tell({ label: "Team", name, color, after: " doesn't want to team up right now", tone: "over" });
        else if (news === "expired") tell({ label: "Team", name, color, after: " didn't answer", tone: "over" });
        else tell({ label: "Team", before: `An alliance holds ${MAX_ALLIANCE} ships at most`, tone: "over" });
        play("deny");
      }
    },

    hearWhere(event: AllyWhereEvent) {
      allySpots = event.allies;
    },

    /** Per frame: who is on our side, and where they are, seen from `from`
     *  (our own ship, if we have one). */
    track(now: number, dt: number, from: Point | null) {
      const pilots = new Map(hud.players.map((p) => [p.id, p]));
      const alliance = pilots.get(net.sessionId)?.alliance ?? "";
      for (const r of remotes.values()) r.sideWith(alliance);
      // The list can be older than the invitation, when the tab was in the back.
      for (const i of hud.invites) if (pilots.has(i.id)) met.add(i.id);
      const isOver = (i: { id: string; until: number }) => now >= i.until || (met.has(i.id) && !pilots.has(i.id));
      if (hud.invites.some(isOver)) hud.invites = hud.invites.filter((i) => !isOver(i));
      if (hud.teamNote && now >= hud.teamNote.from + hud.teamNote.ms) hud.teamNote = null;
      // An invitation unanswered at half time is said once more, and the ship
      // of whoever asks gives off rings, so it is plain which one it is.
      const asking = hud.invites[0];
      if (asking) {
        if (now >= asking.until - INVITE_MS / 2 && !reminded.has(asking.id)) {
          reminded.add(asking.id);
          play("claim");
        }
        const r = remotes.get(asking.id);
        if (r && now >= nextRing) {
          nextRing = now + RING_EVERY_MS;
          ring({ x: r.renderedX, y: r.renderedY }, TEAM_COLOR);
        }
      }
      for (const [id, until] of Object.entries(hud.asked)) if (now >= until || !pilots.has(id)) delete hud.asked[id];

      const pointers: AllyPointer[] = [];
      const marks: { x: number; y: number; color: string }[] = [];
      for (const spot of allySpots) {
        const p = pilots.get(spot.id);
        if (!p || !alliance || p.alliance !== alliance) continue;
        const health = Math.round((100 * spot.hp) / spot.maxHp) / 100;
        if (hud.allyHealth[p.id] !== health) hud.allyHealth[p.id] = health;
        const r = remotes.get(p.id);
        const last = allyAt.get(p.id);
        const far = !last || Math.hypot(spot.x - last.x, spot.y - last.y) > ALLY_LEAP;
        const ease = far ? 1 : 1 - Math.exp(-4 * dt);
        const at = r ? { x: r.renderedX, y: r.renderedY } : { x: lerp(last?.x ?? 0, spot.x, ease), y: lerp(last?.y ?? 0, spot.y, ease) };
        allyAt.set(p.id, at);
        if (p.isDead) continue;
        marks.push({ ...at, color: p.color });
        const way = from && wayTo(from, at);
        if (way) pointers.push({ id: p.id, name: p.name, color: p.color, ...way });
      }
      minimap.allies = marks;
      if (pointers.length > 0 || hud.allyPointers.length > 0) hud.allyPointers = pointers;
    },
  };
}

export type Allies = ReturnType<typeof createAllies>;
