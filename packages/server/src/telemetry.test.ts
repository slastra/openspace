import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hullOf } from "./simulation.js";
import { ContactProbe } from "./contact-probe.js";
import { NO_TELEMETRY, RateLimit, cleanReport, createTelemetry, fileSink, spread } from "./telemetry.js";
import { createTestWorld } from "./testWorld.js";

const DAY = 86_400_000;
const NOON = Date.UTC(2026, 11, 27, 12);

/** Wait for the sink's appends to land. */
const settle = () => new Promise((r) => setTimeout(r, 50));

describe("the record of play", () => {
  it("writes a line a record, to a file a day, stamped with the time", async () => {
    const dir = mkdtempSync(join(tmpdir(), "telemetry-"));
    let now = NOON;
    const telemetry = createTelemetry(fileSink(dir, () => now), { build: "abc" }, () => now);
    telemetry.log("join", { name: "Ann" });
    now += DAY;
    telemetry.log("leave", { name: "Ann" });
    await settle();
    expect(readdirSync(dir).sort()).toEqual(["2026-12-27.jsonl", "2026-12-28.jsonl"]);
    expect(JSON.parse(readFileSync(join(dir, "2026-12-27.jsonl"), "utf8"))).toEqual({ t: "2026-12-27T12:00:00.000Z", kind: "join", build: "abc", name: "Ann" });
  });

  it("drops files past three weeks old, and leaves other files alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "telemetry-"));
    for (const name of ["2026-11-01.jsonl", "2026-12-20.jsonl", "notes.txt"]) writeFileSync(join(dir, name), "");
    fileSink(dir, () => NOON).write("{}");
    await settle();
    expect(readdirSync(dir).sort()).toEqual(["2026-12-20.jsonl", "2026-12-27.jsonl", "notes.txt"]);
  });

  it("is silent when it is off", () => {
    expect(NO_TELEMETRY.on).toBe(false);
    NO_TELEMETRY.log("join", {});
  });

  it("takes only small flat facts from a client", () => {
    expect(cleanReport({ fps: 59.987, touch: true, agent: "x".repeat(900), nested: { a: 1 }, "bad key": 1, kind: "spoof", t: 1, nan: NaN })).toEqual({
      fps: 59.99,
      touch: true,
      agent: "x".repeat(400),
    });
    expect(cleanReport("nope")).toBeNull();
    expect(Object.keys(cleanReport(Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`k${i}`, i])))!)).toHaveLength(40);
  });

  it("limits how often one client is heard", () => {
    const limit = new RateLimit(2, 1000);
    expect([limit.allow("a", 0), limit.allow("a", 1), limit.allow("a", 2), limit.allow("b", 2), limit.allow("a", 1001)]).toEqual([true, true, false, true, true]);
  });

  it("sums up samples", () => {
    expect(spread([])).toEqual({ p50: 0, p99: 0, max: 0 });
    expect(spread(Array.from({ length: 100 }, (_, i) => i + 1))).toEqual({ p50: 51, p99: 100, max: 100 });
  });
});

describe("the contact probe", () => {
  const record = () => {
    const lines: { kind: string; [k: string]: unknown }[] = [];
    const telemetry = createTelemetry({ write: (line) => void lines.push(JSON.parse(line)) });
    return { lines, telemetry };
  };
  const ship = (id: string, x: number, rotation: number, wanted = rotation) => ({ id, x, y: 0, rotation, wanted, pushed: 1, targetX: 0, targetY: 0 });
  const facts = () => ({ name: "Ann", hull: [{ kind: "armor", gx: 1, gy: 0 }] });

  it("says nothing of ships that never touch", () => {
    const { lines, telemetry } = record();
    const probe = new ContactProbe(telemetry, facts);
    for (let t = 0; t < 100; t++) {
      probe.sample(t, ship("a", 0, 0), ship("b", 100, 0), false);
      probe.endTick(t);
    }
    expect(lines).toEqual([]);
  });

  it("sums up a contact once the two have parted", () => {
    const { lines, telemetry } = record();
    const probe = new ContactProbe(telemetry, facts);
    for (let t = 0; t < 100; t++) {
      // Ten ticks of a steady turn that is held back, then apart.
      probe.sample(t, ship("a", t, t * 0.01, t * 0.01 + (t < 10 ? 0.02 : 0)), ship("b", 100, 0), t < 10);
      probe.endTick(t);
    }
    expect(lines.map((l) => l.kind)).toEqual(["contact"]);
    expect(lines[0]).toMatchObject({ touch: 10, over: true, a: { id: "a", name: "Ann", parts: 1, flips: 0, held: 10, hop: 0 }, b: { id: "b", held: 0 } });
  });

  it("traces a contact in which a ship shakes, once", () => {
    const { lines, telemetry } = record();
    const probe = new ContactProbe(telemetry, facts);
    for (let t = 0; t < 60; t++) {
      probe.sample(t, ship("a", 0, t % 2 ? 0.1 : -0.1), ship("b", 100, 0), true);
      probe.endTick(t);
    }
    const traces = lines.filter((l) => l.kind === "contact-trace");
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({ why: "shaking", a: { id: "a", hull: [["armor", 1, 0]] } });
    const { columns, rows } = traces[0] as unknown as { columns: string[]; rows: number[][] };
    expect(rows[0]).toHaveLength(columns.length);
  });

  it("traces the contacts of a pilot who marks the moment", () => {
    const { lines, telemetry } = record();
    const probe = new ContactProbe(telemetry, facts);
    probe.sample(1, ship("a", 0, 0), ship("b", 100, 0), true);
    expect(probe.mark("c", 2)).toBe(0);
    expect(probe.mark("b", 2)).toBe(1);
    expect(lines.map((l) => [l.kind, l.why])).toEqual([["contact-trace", "marked"]]);
  });

  it("is fed by ships that really are in contact", async () => {
    const { lines, telemetry } = record();
    const w = await createTestWorld();
    w.ctx.probe = new ContactProbe(telemetry, (id) => ({ name: id, hull: hullOf(w.ctx, id).modules }));
    const a = w.addPilot("a", 6000, 6000);
    const b = w.addPilot("b", 6150, 6000);
    for (const p of [a, b]) {
      p.invulnerableUntil = 1e12;
      for (const gx of [-1, 1]) w.addModule(p.id, "armor", gx, 0);
    }
    for (let t = 0; t < 150; t++) {
      // Into each other for two seconds, then apart.
      w.pushInput("a", t < 60 ? b.x + 400 : a.x - 900, a.y);
      w.pushInput("b", t < 60 ? a.x - 400 : b.x + 900, b.y);
      w.tick();
      w.ctx.probe.endTick(w.ctx.tickIndex);
    }
    const contact = lines.find((l) => l.kind === "contact") as unknown as { touch: number; a: { parts: number; pushed: number } };
    expect(contact.touch).toBeGreaterThan(10);
    expect(contact.a.parts).toBeGreaterThanOrEqual(2);
    expect(contact.a.pushed).toBeGreaterThan(0);
  });

  it("tells a jump apart from a jolt", async () => {
    const { lines, telemetry } = record();
    const w = await createTestWorld();
    w.ctx.probe = new ContactProbe(telemetry, (id) => ({ name: id, hull: hullOf(w.ctx, id).modules }));
    const a = w.addPilot("a", 6000, 6000);
    const b = w.addPilot("b", 6170, 6000);
    for (const p of [a, b]) {
      p.invulnerableUntil = 1e12;
      for (const gx of [-1, 1]) w.addModule(p.id, "armor", gx, 0);
    }
    const run = (t: number, more = {}) => {
      w.pushInput("a", b.x + 2000, b.y, more);
      w.pushInput("b", b.x, b.y);
      w.tick();
      w.ctx.probe!.endTick(w.ctx.tickIndex);
      return t;
    };
    // Against it for a while, then a jump past it, and on until they have parted.
    for (let t = 0; t < 60; t++) run(t);
    for (let t = 0; t < 20; t++) run(t, { charge: true });
    const before = a.x;
    run(0, { jump: true });
    expect(a.x - before).toBeGreaterThan(40);
    for (let t = 0; t < 90; t++) run(t);
    const jump = lines.find((l) => l.kind === "jump") as unknown as { id: string; far: number };
    expect(jump.id).toBe("a");
    expect(jump.far).toBeGreaterThan(40);
    const contacts = lines.filter((l) => l.kind === "contact") as unknown as { a: { jumps: number; hop: number } }[];
    expect(contacts.reduce((n, c) => n + c.a.jumps, 0)).toBe(1);
    // The jump itself is far more than this: it used to be told as the worst jolt.
    expect(Math.max(...contacts.map((c) => c.a.hop))).toBeLessThan(30);
  });

  it("doesn't take the ticks a pair went unsampled for one sudden move", () => {
    const { lines, telemetry } = record();
    const probe = new ContactProbe(telemetry, facts);
    // Steady at 5 a tick, with ten ticks in the middle when they were too far apart to be looked at.
    for (let t = 0; t < 40; t++) {
      if (t >= 15 && t < 25) continue;
      probe.sample(t, ship("a", t * 5, 0), ship("b", 100 + t * 5, 0), true);
      probe.endTick(t);
    }
    probe.close();
    const contact = lines.find((l) => l.kind === "contact") as unknown as { a: { hop: number } };
    expect(contact.a.hop).toBe(0);
  });

  it("writes up what is still going on when the arena closes, and a ship that died as it last was", () => {
    const { lines, telemetry } = record();
    let hull = [{ kind: "armor", gx: 1, gy: 0 }, { kind: "armor", gx: 2, gy: 0 }];
    const probe = new ContactProbe(telemetry, (id) => ({ name: hull.length > 0 ? "Ann" : id, hull }));
    for (let t = 0; t < 20; t++) probe.sample(t, ship("a", 0, 0), ship("b", 100, 0), true);
    hull = [];
    probe.close();
    const contact = lines.find((l) => l.kind === "contact") as unknown as { over: boolean; a: { name: string; parts: number } };
    expect(contact.over).toBe(false);
    expect(contact.a).toMatchObject({ name: "Ann", parts: 2 });
  });
});
