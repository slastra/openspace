import { describe, expect, it } from "vitest";
import {
  type AllyNewsEvent,
  type GameEvent,
  INVITE_AGAIN_MS,
  INVITE_MS,
  PIRATE_ID_PREFIX,
  Projectile,
  TRUCE_MS,
  UNIT_KIND_META,
} from "@openspace/shared";
import { Alliances } from "./alliances.js";
import { mayAttack, provoke } from "./grudges.js";
import { runBubbles } from "./bubbles.js";
import { damage } from "./simulation.js";
import { type TestWorld, createTestWorld } from "./testWorld.js";

interface Table extends TestWorld {
  alliances: Alliances;
  heard: { to: string; event: GameEvent }[];
  ally(...ids: string[]): void;
  news(to: string): AllyNewsEvent["news"][];
  run(seconds: number): void;
}

async function table(): Promise<Table> {
  const w = await createTestWorld();
  const heard: Table["heard"] = [];
  const alliances = new Alliances({
    state: w.state,
    lastAttackerByVictim: w.ctx.lastAttackerByVictim,
    tell: (to, event) => void heard.push({ to, event }),
  });
  return Object.assign(w, {
    alliances,
    heard,
    ally(first: string, ...rest: string[]) {
      for (const id of rest) {
        alliances.invite(first, id);
        alliances.answer(id, first, true);
      }
    },
    news: (to: string) => heard.flatMap((h) => (h.to === to && h.event.kind === "ally-news" ? [h.event.news] : [])),
    run(seconds: number) {
      for (let i = 0; i < seconds * 30; i++) {
        w.tick();
        alliances.update();
      }
    },
  });
}

/** Pilots far enough apart to have nothing to do with each other. */
async function pilots(...ids: string[]): Promise<Table> {
  const w = await table();
  ids.forEach((id, i) => w.addPilot(id, 3000, 2000 + i * 2500));
  return w;
}
const allianceOf = (w: Table, ...ids: string[]) => ids.map((id) => w.state.players.get(id)!.alliance);

describe("alliances", () => {
  it("form when an invitation is accepted, up to three ships", async () => {
    const w = await pilots("a", "b", "c", "d");
    w.alliances.invite("a", "b");
    expect(w.heard).toMatchObject([{ to: "b", event: { kind: "ally-invited", id: "a", name: "a" } }]);
    expect(allianceOf(w, "a", "b")).toEqual(["", ""]);
    w.alliances.answer("b", "a", true);
    // Any member can bring in the third.
    w.ally("b", "c");
    const [a, b, c] = allianceOf(w, "a", "b", "c");
    expect(a).not.toBe("");
    expect([b, c]).toEqual([a, a]);
    expect(w.news("a")).toEqual(["joined", "joined"]);
    w.ally("c", "d");
    expect(allianceOf(w, "d")).toEqual([""]);
    expect(w.news("c")).toContain("full");
  });

  it("check there is still room when the answer comes", async () => {
    const w = await pilots("a", "b", "c", "d");
    w.ally("a", "b");
    w.alliances.invite("a", "c");
    w.alliances.invite("b", "d");
    w.alliances.answer("c", "a", true);
    w.alliances.answer("d", "b", true);
    expect(allianceOf(w, "d")).toEqual([""]);
    expect(w.news("d")).toEqual(["full"]);
  });

  it("form at once when two pilots ask each other", async () => {
    const w = await pilots("a", "b");
    w.alliances.invite("a", "b");
    w.alliances.invite("b", "a");
    const [a, b] = allianceOf(w, "a", "b");
    expect(a).not.toBe("");
    expect(b).toBe(a);
  });

  it("take no for an answer, for a while", async () => {
    const w = await pilots("a", "b", "c");
    w.ally("a", "c");
    w.alliances.invite("a", "b");
    w.alliances.answer("b", "a", false);
    expect(w.news("a")).toContain("declined");
    const asked = () => w.heard.filter((h) => h.to === "b" && h.event.kind === "ally-invited").length;
    w.alliances.invite("a", "b");
    w.alliances.invite("c", "b"); // nor through a friend
    expect(asked()).toBe(1);
    w.state.serverTime += INVITE_AGAIN_MS;
    w.alliances.update();
    w.alliances.invite("c", "b");
    expect(asked()).toBe(2);
  });

  it("don't form on a stale, made up or impossible invitation", async () => {
    const w = await pilots("a", "b", "c");
    const pirate = `${PIRATE_ID_PREFIX}1`;
    w.addPilot(pirate, 9000, 9000);
    w.alliances.answer("b", "a", true);
    w.alliances.invite("a", "a");
    w.alliances.invite("a", "nobody");
    w.alliances.invite("a", pirate);
    expect(w.heard).toEqual([]);
    w.alliances.invite("a", "b");
    w.state.serverTime += INVITE_MS;
    w.alliances.update();
    expect(w.news("a")).toEqual(["expired"]);
    w.alliances.answer("b", "a", true);
    expect(allianceOf(w, "a", "b")).toEqual(["", ""]);
    // Taken: b has to leave first.
    w.ally("b", "c");
    w.ally("a", "b");
    expect(allianceOf(w, "a")).toEqual([""]);
  });

  it("go on without whoever leaves, down to two", async () => {
    const w = await pilots("a", "b", "c");
    w.ally("a", "b", "c");
    w.alliances.leave("a");
    const [a, b, c] = allianceOf(w, "a", "b", "c");
    expect([a, b]).toEqual(["", c]);
    expect(c).not.toBe("");
    expect(w.news("b").at(-1)).toBe("left");
    w.alliances.remove("b"); // left the game
    expect(allianceOf(w, "c")).toEqual([""]);
    expect(w.news("c").at(-1)).toBe("over");
  });

  it("say where the others are", async () => {
    const w = await pilots("a", "b", "c");
    w.ally("a", "b");
    w.heard.length = 0;
    w.run(0.4);
    expect(w.heard.map((h) => h.to)).toEqual(["a", "b"]);
    expect(w.heard[0]!.event).toMatchObject({ kind: "ally-where", allies: [{ id: "b", x: 3000, y: 4500 }] });
  });
});

describe("allies", () => {
  /** Two armed ships in range of each other, with fighters out. */
  async function faceOff() {
    const w = await table();
    const ships = [w.addPilot("a", 3000, 3000), w.addPilot("b", 3260, 3000)];
    for (const id of ["a", "b"]) {
      w.addModule(id, "turret", 0, 1);
      w.addModule(id, "cannon", 1, 0);
      for (const kind of ["gunner", "laser", "rammer"]) w.addUnit(id, kind, id === "a" ? 3100 : 3160, 2950);
    }
    ships[1]!.rotation = Math.PI;
    const health = () => [...w.state.players.values(), ...w.state.modules.values(), ...w.state.units.values()].reduce((sum, c) => sum + c.hp, 0);
    return { w, health };
  }

  it("don't fight, while strangers do", async () => {
    const strangers = await faceOff();
    const before = strangers.health();
    strangers.w.run(3);
    expect(strangers.health()).toBeLessThan(before);

    const { w, health } = await faceOff();
    w.ally("a", "b");
    // Not even on orders.
    w.state.players.get("a")!.focusTargetId = "b";
    w.run(6);
    expect(health()).toBe(before);
    expect(w.state.units.size).toBe(6);
  });

  it("have a truce after parting, and then don't", async () => {
    const { w, health } = await faceOff();
    const before = health();
    w.ally("a", "b");
    w.run(1);
    w.alliances.leave("b");
    w.state.players.get("a")!.focusTargetId = "b";
    w.run(TRUCE_MS / 1000 - 0.2);
    expect(health()).toBe(before);
    w.run(4);
    expect(health()).toBeLessThan(before);
  });

  it("lose their orders and claims on each other as they join", async () => {
    const { w } = await faceOff();
    w.run(1);
    w.state.players.get("a")!.focusTargetId = "b";
    w.ctx.lastAttackerByVictim.set("a", "b");
    w.ally("a", "b");
    expect(w.state.players.get("a")!.focusTargetId).toBe("");
    expect(w.ctx.lastAttackerByVictim.has("a")).toBe(false);
  });

  it("aren't hurt by shells on their way, nor by blasts", async () => {
    const w = await table();
    w.addPilot("a", 1000, 1000);
    w.addPilot("b", 6000, 6000);
    const drone = w.addUnit("b", "gunner", 4000, 4000);
    w.ally("a", "b");
    const shell = new Projectile();
    Object.assign(shell, { id: "s", ownerId: "a", team: "a", x: 3990, y: 4000, vx: 30, vy: 0, damage: 5, expiresAt: Infinity });
    w.state.projectiles.set("s", shell);
    const rammer = w.addUnit("a", "rammer", 4000 + UNIT_KIND_META.rammer!.explodeRadius! / 2, 4000);
    rammer.hp = 0;
    w.run(0.2);
    expect(w.state.projectiles.has("s")).toBe(true);
    expect(drone.hp).toBe(drone.maxHp);
  });

  it("bounce off each other unharmed", async () => {
    const crash = async (allied: boolean) => {
      const w = await table();
      const a = w.addPilot("a", 3000, 3000);
      const b = w.addPilot("b", 3260, 3000);
      if (allied) w.ally("a", "b");
      for (let i = 0; i < 60; i++) {
        w.pushInput("a", 4000, 3000);
        w.pushInput("b", 2000, 3000);
        w.tick();
      }
      expect(a.x).toBeLessThan(b.x);
      expect(a.crashCount).toBeGreaterThan(0);
      return a.hp + b.hp + [...w.state.modules.values()].reduce((sum, m) => sum + m.hp - m.maxHp, 0) - a.maxHp - b.maxHp;
    };
    expect(await crash(false)).toBeLessThan(0);
    expect(await crash(true)).toBe(0);
  });

  it("aren't thrown about by a jump landing", async () => {
    const land = async (allied: boolean) => {
      const w = await table();
      w.addPilot("a", 3000, 3000);
      w.addPilot("b", 8000, 8000);
      if (allied) w.ally("a", "b");
      for (let i = 0; i < 30; i++) {
        w.pushInput("a", 9000, 3000, { charge: true });
        w.tick();
      }
      w.pushInput("a", 9000, 3000, { jump: true });
      // All around, so wherever it lands there is one near.
      const drones = Array.from({ length: 150 }, (_, i) => w.addUnit("b", "gunner", 3200 + i * 40, 3100));
      w.tick();
      return drones.some((d) => d.knockedUntil > 0);
    };
    expect(await land(false)).toBe(true);
    expect(await land(true)).toBe(false);
  });

  it("stand up for each other against a pirate, who only blames who hurt it", async () => {
    const w = await pilots("a", "b", "c");
    const pirate = `${PIRATE_ID_PREFIX}1`;
    w.addPilot(pirate, 9000, 9000);
    w.ally("a", "b");
    provoke(w.state, w.ctx, pirate, "a");
    expect(["a", "b", "c"].map((id) => mayAttack(w.state, id, pirate))).toEqual([true, true, false]);
    expect(["a", "b", "c"].map((id) => mayAttack(w.state, pirate, id))).toEqual([true, false, false]);
  });

  it("split a bounty when they are near", async () => {
    const w = await table();
    const [a, b, c] = [w.addPilot("a", 3000, 3000), w.addPilot("b", 3600, 3000), w.addPilot("c", 9000, 9000)];
    w.addPilot("x", 3300, 3400);
    w.ally("a", "b", "c");
    for (const p of [a, b, c]) p.credits = 0;
    const gun = w.addModule("x", "cannon", 1, 0);
    gun.hp = 0;
    w.ctx.lastAttackerByVictim.set(gun.id, "a");
    w.tick();
    expect(b.credits).toBeGreaterThan(0);
    expect(a.credits - b.credits).toBeGreaterThanOrEqual(0);
    expect(a.credits - b.credits).toBeLessThanOrEqual(1);
    expect(c.credits).toBe(0);
    const paid = w.ctx.pendingEvents.filter((e) => e.event.kind === "module-kill").map((e) => e.targetSessionId);
    expect(paid).toEqual(["a", "b"]);
  });
});

describe("support for allies", () => {
  /** b's ship beside a's; `help` adds what a brings along. */
  async function beside(allied: boolean, help: (w: Table) => void) {
    const w = await table();
    const a = w.addPilot("a", 3000, 3000);
    const b = w.addPilot("b", 3150, 3000);
    a.invulnerableUntil = b.invulnerableUntil = Infinity;
    a.credits = b.credits = 100;
    if (allied) w.ally("a", "b");
    else w.state.players.get("a")!.truces = "b"; // no fighting either
    help(w);
    return { w, a, b };
  }

  it("comes from a medbay, and the ally pays for modules", async () => {
    for (const allied of [true, false]) {
      const { w, a, b } = await beside(allied, (t) => t.addModule("a", "medbay", 1, 0));
      const plate = w.addModule("b", "armor", 0, 1);
      plate.hp = 5;
      b.hp = 50;
      w.run(12);
      expect(plate.hp > 5).toBe(allied);
      expect(b.hp > 50).toBe(allied);
      expect(b.credits < 100).toBe(allied);
      expect(a.credits).toBe(100);
    }
  });

  it("comes from shielder drones", async () => {
    for (const allied of [true, false]) {
      const { w, b } = await beside(allied, (t) => {
        t.addUnit("a", "shielder", 3140, 3000);
      });
      b.invulnerableUntil = 0;
      runBubbles(w.state, w.ctx);
      damage(b, 20, undefined, w.ctx, w.state);
      expect(b.hp === b.maxHp).toBe(allied);
    }
  });

  it("comes from repair drones, once their own ship is seen to", async () => {
    const { w, a, b } = await beside(true, (t) => {
      for (let i = 0; i < 2; i++) t.addUnit("a", "repair", 3080, 2960 + i * 80);
    });
    a.hp = 60;
    b.hp = 60;
    w.run(1.5);
    expect(a.hp).toBeGreaterThan(60);
    expect(b.hp).toBe(60);
    w.run(8);
    expect([a.hp, b.hp]).toEqual([a.maxHp, b.maxHp]);
    // Called back to their own ship halfway.
    b.hp = 10;
    w.run(1);
    a.hp = 60;
    w.run(1);
    const midway = b.hp;
    expect(a.hp).toBeGreaterThan(60);
    w.run(1);
    expect(b.hp).toBe(midway);
  });

  it("doesn't come to strangers from repair drones", async () => {
    const { w, b } = await beside(false, (t) => t.addUnit("a", "repair", 3080, 3000));
    b.hp = 60;
    w.run(4);
    expect(b.hp).toBe(60);
  });

  it("speeds up what an ally is building", async () => {
    const timed = async (allied: boolean) => {
      const { w } = await beside(allied, (t) => {
        for (let i = 0; i < 3; i++) t.addUnit("a", "repair", 3080, 2960 + i * 40);
      });
      const gun = w.addModule("b", "turret", 0, 1);
      gun.hp = 3;
      gun.completesAt = w.state.serverTime + 12_000;
      let ticks = 0;
      while (gun.completesAt > 0 && ticks++ < 600) w.run(1 / 30);
      return ticks / 30;
    };
    expect(await timed(false)).toBeCloseTo(12, 0);
    expect(await timed(true)).toBeLessThan(8);
  });
});
