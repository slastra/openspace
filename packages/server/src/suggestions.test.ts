import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUGGESTION_MAX } from "@openspace/shared";
import { afterEach, describe, expect, it } from "vitest";
import { cleanSuggestion, keepSuggestion } from "./suggestions.js";
import { fileSink } from "./telemetry.js";

describe("suggestions", () => {
  const dir = mkdtempSync(join(tmpdir(), "openspace-"));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("takes text, and nothing else", () => {
    expect(cleanSuggestion("  more bosses\nplease \u001b[31m ")).toBe("more bosses\nplease  [31m");
    expect(cleanSuggestion("x".repeat(5000))).toHaveLength(SUGGESTION_MAX);
    for (const raw of ["", "  \n ", null, undefined, 7, { text: "a" }]) expect(cleanSuggestion(raw)).toBeNull();
  });

  it("are written down one to a line, and outlive the record of play", async () => {
    expect(await keepSuggestion(dir, { name: "a", text: "one\ntwo" })).toBe(true);
    expect(await keepSuggestion(dir, { name: "b", text: "three" })).toBe(true);
    fileSink(dir, () => Date.now() + 400 * 86_400_000).write("{}");
    const lines = readFileSync(join(dir, "suggestions.jsonl"), "utf8").trim().split("\n");
    expect(lines.map((l) => (JSON.parse(l) as { text: string }).text)).toEqual(["one\ntwo", "three"]);
  });

  it("say so when there is nowhere to keep them", async () => {
    expect(await keepSuggestion(undefined, { name: "a", text: "one" })).toBe(false);
  });
});
