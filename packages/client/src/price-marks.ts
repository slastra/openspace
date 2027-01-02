import { ORES, type Ore, type Price } from "@openspace/shared";

/**
 * A price inside a line of text, for the places that can draw an ore's swatch
 * (the feed, and the note under the cursor): each amount is written
 * `{ruby:10}`, and `noteParts` takes a line apart again. A swatch is shorter
 * than a name and is what the ore looks like everywhere else on the screen.
 */
export type NotePart = { text: string } | { ore: Ore; amount: string };

const MARK = new RegExp(`\\{(${ORES.join("|")}):([^}]*)\\}`, "g");

/** One amount of one ore, as a line of text carries it. */
export function oreMark(ore: Ore, amount: number | string): string {
  return `{${ore}:${amount}}`;
}

/** A price as a line of text carries it: gold, then the ore if it takes any. */
export function priceMarks(price: Price): string {
  const gold = oreMark("gold", price.gold);
  return price.ore && price.amount > 0 ? `${gold} ${oreMark(price.ore, price.amount)}` : gold;
}

/** A line as what is to be drawn: runs of text, and amounts with a swatch. */
export function noteParts(text: string): NotePart[] {
  const parts: NotePart[] = [];
  let from = 0;
  for (const found of text.matchAll(MARK)) {
    if (found.index > from) parts.push({ text: text.slice(from, found.index) });
    parts.push({ ore: found[1] as Ore, amount: found[2]! });
    from = found.index + found[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
