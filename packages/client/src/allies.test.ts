import { describe, expect, it } from "vitest";
import { TRUCE_MS } from "@openspace/shared";
import { type AlliesDeps, createAllies } from "./allies.js";

/** The player "me" with pilots "bea" and "cy" in the list, and nothing on screen. */
function scene() {
  const pilot = (id: string, alliance = "") => ({ id, name: id, color: "#fff", fleet: 0, kills: 0, score: 0, isLocal: id === "me", isDead: false, alliance });
  const notices: string[] = [];
  const hud: AlliesDeps["hud"] = {
    players: [pilot("me"), pilot("bea"), pilot("cy")],
    invites: [],
    asked: {},
    allyHealth: {},
    allyPointers: [],
    ally: { invite() {}, leave() {} },
    pushFeedEntry: (entry) => void (entry.kind === "notice" && notices.push(entry.text)),
  };
  const sent: string[] = [];
  const keys = new Map<string, () => void>();
  const minimap: AlliesDeps["minimap"] = { allies: [] };
  const allies = createAllies({
    hud,
    net: {
      sessionId: "me",
      inviteAlly: (id) => void sent.push(`invite ${id}`),
      answerAlly: (id, accept) => void sent.push(`${accept ? "join" : "decline"} ${id}`),
      leaveAlliance: () => void sent.push("leave"),
    },
    input: { onKeyTap: (key, handler) => (keys.set(key, handler), () => keys.delete(key)) },
    remotes: new Map(),
    minimap,
    play() {},
    // Everything is off screen, straight to the right.
    wayTo: (from, to) => ({ angle: 0, distance: Math.round(to.x - from.x) }),
  });
  const invited = (id: string) => allies.hearInvite({ kind: "ally-invited", id, name: id, color: "#fff", until: 0 });
  return { hud, allies, sent, keys, minimap, notices, pilot, invited };
}

describe("allies", () => {
  it("answers the oldest invitation with J or K", () => {
    const { hud, sent, keys, invited } = scene();
    invited("bea");
    invited("cy");
    expect(hud.invites.map((i) => i.id)).toEqual(["bea", "cy"]);
    keys.get("KeyJ")!();
    keys.get("KeyK")!();
    expect(sent).toEqual(["join bea", "decline cy"]);
    expect(hud.invites).toEqual([]);
  });

  it("asks through the pilot list, and forgets the asking once it lapses", () => {
    const { hud, allies, sent } = scene();
    hud.ally.invite("bea");
    expect(sent).toEqual(["invite bea"]);
    expect(hud.asked.bea).toBeGreaterThan(performance.now());
    allies.track(hud.asked.bea! + 1, 0.016, null);
    expect(hud.asked.bea).toBeUndefined();
  });

  it("drops an invitation that ran out, or whose pilot left", () => {
    const { hud, allies, pilot, invited } = scene();
    invited("bea");
    invited("cy");
    allies.track(performance.now(), 0.016, null);
    hud.players = [pilot("me"), pilot("bea")];
    allies.track(performance.now(), 0.016, null);
    expect(hud.invites.map((i) => i.id)).toEqual(["bea"]);
    allies.track(performance.now() + 60_000, 0.016, null);
    expect(hud.invites).toEqual([]);
  });

  it("holds a truce with whoever leaves, and with everybody when it is us who left", () => {
    const { allies, notices } = scene();
    allies.hearWhere({ kind: "ally-where", allies: [{ id: "bea", x: 0, y: 0, hp: 150, maxHp: 150 }, { id: "cy", x: 0, y: 0, hp: 150, maxHp: 150 }] });
    allies.hearNews({ kind: "ally-news", news: "left", id: "cy", name: "cy", color: "#fff" });
    expect([allies.inTruce("cy"), allies.inTruce("bea")]).toEqual([true, false]);
    allies.hearNews({ kind: "ally-news", news: "left", id: "me", name: "me", color: "#fff" });
    expect(allies.inTruce("bea")).toBe(true);
    expect(notices).toEqual([`cy left the alliance. ${TRUCE_MS / 1000} second truce`, `You left the alliance. ${TRUCE_MS / 1000} second truce`]);
    allies.hearNews({ kind: "ally-news", news: "joined", id: "bea", name: "bea", color: "#fff" });
    expect(allies.inTruce("bea")).toBe(false);
  });

  it("marks allies on the map and points to them, with their health", () => {
    const { hud, allies, minimap, pilot } = scene();
    hud.players = [pilot("me", "x"), pilot("bea", "x"), pilot("cy")];
    allies.hearWhere({ kind: "ally-where", allies: [{ id: "bea", x: 5000, y: 100, hp: 75, maxHp: 150 }, { id: "cy", x: 9000, y: 0, hp: 150, maxHp: 150 }] });
    allies.track(performance.now(), 0.016, { x: 1000, y: 100 });
    expect(minimap.allies).toEqual([{ x: 5000, y: 100, color: "#fff" }]);
    expect(hud.allyPointers).toMatchObject([{ id: "bea", distance: 4000 }]);
    expect(hud.allyHealth).toEqual({ bea: 0.5 });
  });
});
