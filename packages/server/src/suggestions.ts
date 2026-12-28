import { appendFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { SUGGESTION_MAX } from "@openspace/shared";

/** Next to the record of play, but kept for good: that only drops its own days. */
const FILE = "suggestions.jsonl";
/** It stops growing here, so nobody can fill the disk with it. */
const MAX_BYTES = 8 * 1024 * 1024;

/** What a player wrote, tidied up, or null when there is nothing in it. */
export function cleanSuggestion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Line breaks may stay; the other control characters only garble a terminal.
  // eslint-disable-next-line no-control-regex
  const text = raw.slice(0, SUGGESTION_MAX).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ").trim();
  return text || null;
}

/** Write one down in `dir`. Whether it was kept. */
export async function keepSuggestion(dir: string | undefined, line: { name: string; text: string } & Record<string, string | number>): Promise<boolean> {
  if (!dir) return false;
  try {
    await mkdir(dir, { recursive: true });
    const path = join(dir, FILE);
    const size = await stat(path).then((s) => s.size, () => 0);
    if (size > MAX_BYTES) return false;
    await appendFile(path, JSON.stringify({ t: new Date().toISOString(), ...line }) + "\n");
    return true;
  } catch (err) {
    console.error("[suggestions] not kept:", err instanceof Error ? err.message : err);
    return false;
  }
}
