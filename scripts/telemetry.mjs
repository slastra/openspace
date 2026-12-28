#!/usr/bin/env node
// The record of play the server keeps (packages/server/src/telemetry.ts).
//
//   node scripts/telemetry.mjs pull              copy the files from the server into ./telemetry
//   node scripts/telemetry.mjs report [day|all]  sum up a day (default: the newest)
//   node scripts/telemetry.mjs suggestions       what players asked for
//   node scripts/telemetry.mjs traces [day|all]  list the contact traces
//   node scripts/telemetry.mjs trace <n> [day]   write trace n to ./telemetry/trace-<n>.json
//
// `pull` needs TELEMETRY_SSH (user@host) and TELEMETRY_REMOTE (the folder there).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.env.TELEMETRY_LOCAL ?? "telemetry";
const [cmd = "report", ...args] = process.argv.slice(2);

function days() {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).sort();
}

function load(which) {
  const all = days();
  const files = which === "all" ? all : which ? all.filter((f) => f.startsWith(which)) : all.slice(-1);
  if (files.length === 0) throw new Error(`nothing to read in ./${DIR}${which ? ` for ${which}` : ""}: run "pull" first`);
  const out = [];
  for (const f of files) {
    for (const line of readFileSync(join(DIR, f), "utf8").split("\n")) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // A line cut short by a restart.
      }
    }
  }
  return { files, lines: out };
}

const of = (lines, kind) => lines.filter((l) => l.kind === kind);
const num = (v, places = 1) => (typeof v === "number" ? v.toFixed(places) : "-");
const max = (xs) => (xs.length ? Math.max(...xs) : 0);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const clock = (t) => t.slice(11, 19);
const table = (rows) => {
  if (rows.length === 0) return "  (none)";
  const widths = rows[0].map((_, i) => max(rows.map((r) => String(r[i]).length)));
  return rows.map((r) => "  " + r.map((c, i) => String(c).padEnd(widths[i])).join("  ")).join("\n");
};

function pull() {
  const host = process.env.TELEMETRY_SSH;
  const remote = process.env.TELEMETRY_REMOTE;
  if (!host || !remote) throw new Error("set TELEMETRY_SSH (user@host) and TELEMETRY_REMOTE (the folder on it)");
  mkdirSync(DIR, { recursive: true });
  // tar over ssh: the server needs nothing installed for it.
  const packed = execFileSync("ssh", [host, `cd '${remote}' && tar -czf - *.jsonl`], { maxBuffer: 1 << 30 });
  execFileSync("tar", ["-xzf", "-", "-C", DIR], { input: packed });
  console.log(`${days().length} day(s) in ./${DIR}: ${days().map((d) => d.slice(0, 10)).join(" ")}`);
}

function report(which) {
  const { files, lines } = load(which);
  console.log(`${files.join(" ")}: ${lines.length} lines, builds ${[...new Set(lines.map((l) => l.build).filter(Boolean))].join(" ")}\n`);

  const leaves = of(lines, "leave");
  console.log(`VISITS  ${of(lines, "join").length} joined, ${leaves.length} left, longest ${Math.round(max(leaves.map((l) => l.secs)) / 60)} min`);
  console.log(table(leaves.map((l) => [clock(l.t), l.name ?? l.id, `${Math.round(l.secs / 60)} min`, `${l.parts} parts`, `${l.minerals ?? "-"} minerals`])));
  // Whoever joined and has no leave on record: still playing, or the server stopped under them.
  const gone = new Set(leaves.map((l) => l.id));
  const last = lines.at(-1)?.t;
  const here = of(lines, "join").filter((l) => !gone.has(l.id));
  if (here.length > 0) console.log(table(here.map((l) => [clock(l.t), l.name ?? l.id, `${Math.round((Date.parse(last) - Date.parse(l.t)) / 60000)} min so far`, "no leave on record"])));

  const hellos = of(lines, "client-hello");
  console.log(`\nDEVICES`);
  console.log(table(hellos.map((l) => [clock(l.t), l.name ?? l.id, `${l.width}x${l.height}@${l.pixelRatio}`, l.touch ? "touch" : "mouse", String(l.agent ?? "").replace(/^Mozilla\/5\.0 /, "").slice(0, 70)])));

  const server = of(lines, "server");
  console.log(`\nSERVER  ${server.length} minutes on record`);
  if (server.length) {
    const busiest = server.reduce((a, b) => (b.tickMs.p99 > a.tickMs.p99 ? b : a));
    console.log(`  tick ms: middle ${num(mean(server.map((s) => s.tickMs.p50)), 2)}, p99 at worst ${num(busiest.tickMs.p99, 2)} (${clock(busiest.t)}, ${busiest.pilots} pilots, ${busiest.units} units, ${busiest.parts} parts), longest ${num(max(server.map((s) => s.tickMs.max)), 1)}`);
    console.log(`  most at once: ${max(server.map((s) => s.pilots))} pilots, ${max(server.map((s) => s.units))} units, ${max(server.map((s) => s.parts))} parts; memory ${max(server.map((s) => s.rssMb))} MB; schedule slipped ${max(server.map((s) => s.slipMs))} ms`);
  }

  const slow = of(lines, "slow-tick");
  if (slow.length > 0) {
    // What each is put down to: its longest part, or whatever held it up before it began.
    const cause = (l) => (l.late > l.ms ? "(began late)" : (Object.keys(l.parts ?? {})[0] ?? "(spread out)"));
    console.log(`\nSLOW TICKS  ${slow.length} on record`);
    console.log(table([["mostly", "times", "mean ms", "worst ms", "worst at"], ...[...Map.groupBy(slow, cause)].sort((a, b) => b[1].length - a[1].length).map(([name, ls]) => {
      const cost = (l) => Math.max(l.ms, l.late);
      const worst = ls.reduce((a, b) => (cost(b) > cost(a) ? b : a));
      return [name, ls.length, num(mean(ls.map(cost))), num(cost(worst)), clock(worst.t)];
    })]));
  }

  console.log(`\nCLIENTS  (a line is every 15 s of play)`);
  const byPilot = Map.groupBy(of(lines, "client-perf"), (l) => l.name ?? l.id);
  console.log(table([["pilot", "reports", "fps mean", "fps worst", "slow frames", "worst frame ms", "drift mean", "drift worst", "late snapshots", "worst gap ms"],
    ...[...byPilot].map(([name, ls]) => [name, ls.length, num(mean(ls.map((l) => l.fps)), 0), num(Math.min(...ls.map((l) => l.fps)), 0), ls.reduce((s, l) => s + l.slowFrames, 0), num(max(ls.map((l) => l.frameMaxMs)), 0), num(mean(ls.map((l) => l.driftMean)), 2), num(max(ls.map((l) => l.driftMax)), 0), ls.reduce((s, l) => s + l.lateSnapshots, 0), num(max(ls.map((l) => l.snapshotMaxMs)), 0)])]));

  const errors = of(lines, "client-error");
  console.log(`\nERRORS  ${errors.length}`);
  for (const [message, ls] of Map.groupBy(errors, (l) => l.message)) console.log(`  ${ls.length}x ${message}  ${ls[0].where ?? ""}`.slice(0, 200));

  const careers = of(lines, "pirate");
  if (careers.length > 0) {
    console.log(`\nPIRATES  ${careers.length} came and went`);
    const styles = Map.groupBy(careers, (c) => (c.counter ? `${c.style} (scouted)` : c.style));
    const about = (list, key) => (list.length ? Math.round(mean(list.map((c) => c[key]))) : "-");
    console.log(table([["style", "came", "sunk", "threat", "budget", "fought s", "lived s if sunk"],
      ...[...styles].map(([style, all]) => {
        const sunk = all.filter((c) => c.sunk);
        return [style, all.length, sunk.length, about(all, "threat"), about(all, "budget"), about(all, "fought"), about(sunk, "lived")];
      })]));
  }

  const kills = of(lines, "kill");
  console.log(`\nKILLS  ${kills.length}, ${kills.filter((k) => k.edge).length} by the edge`);

  const jumps = of(lines, "jump");
  console.log(`\nJUMPS  ${jumps.length}, ${jumps.filter((j) => j.hit).length} into another ship`);

  const contacts = of(lines, "contact");
  const secs = contacts.reduce((s, c) => s + c.touch, 0) / 30;
  console.log(`\nCONTACTS  ${contacts.length}, ${Math.round(secs)} s touching in all`);
  const rate = (c) => ((c.a.flips + c.b.flips) * 30) / Math.max(30, c.touch);
  console.log(table([["when", "ships (parts)", "touch s", "turn flips a/b", "held a/b", "worst jolt a/b", "lurch deg a/b", "jumps a/b", "flips per s"],
    ...contacts.slice().sort((x, y) => rate(y) - rate(x)).slice(0, 12).map((c) => [clock(c.t), `${c.a.name} (${c.a.parts}) / ${c.b.name} (${c.b.parts})`, num(c.touch / 30), `${c.a.flips}/${c.b.flips}`, `${c.a.held}/${c.b.held}`, `${num(c.a.hop)}/${num(c.b.hop)}`, `${num(c.a.lurch ?? 0)}/${num(c.b.lurch ?? 0)}`, `${c.a.jumps ?? 0}/${c.b.jumps ?? 0}`, num(rate(c), 2)])]));

  const marks = of(lines, "mark");
  console.log(`\nMARKS  ${marks.length} (a pilot pressed F2)`);
  console.log(table(marks.map((m) => [clock(m.t), m.name ?? m.id, `${m.traced} contact(s) traced`, `${m.parts ?? "-"} parts`, `drift ${num(m.driftMax)}`, `fps ${num(m.fps, 0)}`])));
  listTraces(lines);
}

function suggestions() {
  const path = join(DIR, "suggestions.jsonl");
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  console.log(`SUGGESTIONS  ${lines.length}`);
  for (const l of lines) console.log(`  ${l.t.slice(0, 16).replace("T", " ")}  ${l.name}: ${l.text.replaceAll("\n", "\n    ")}`);
}

function listTraces(lines) {
  const traces = of(lines, "contact-trace");
  console.log(`\nTRACES  ${traces.length} (node scripts/telemetry.mjs trace <n> writes one out)`);
  console.log(table(traces.map((t, i) => [i, clock(t.t), t.why, `${t.a.name} (${t.a.hull.length}) / ${t.b.name} (${t.b.hull.length})`, `${t.rows.length} ticks`, t.build])));
}

try {
  if (cmd === "pull") pull();
  else if (cmd === "report") report(args[0]);
  else if (cmd === "suggestions") suggestions();
  else if (cmd === "traces") listTraces(load(args[0]).lines);
  else if (cmd === "trace") {
    const trace = of(load(args[1]).lines, "contact-trace")[Number(args[0])];
    if (!trace) throw new Error(`no trace ${args[0]}`);
    const path = join(DIR, `trace-${args[0]}.json`);
    writeFileSync(path, JSON.stringify(trace));
    console.log(path);
  } else throw new Error(`unknown command "${cmd}": pull, report, suggestions, traces or trace`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
