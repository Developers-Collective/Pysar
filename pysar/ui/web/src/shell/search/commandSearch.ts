// Rank commands for text typed after ">" in the search field. The best title
// matches come first.

import { placesOf, shortcutText, titlesOf } from "../../core/commands/commandTable";
import type { CommandContext } from "../../features/soundActions/commandTypes";
import { noteIn, titleIn } from "../commands/availability";
import type { PaletteEntry } from "../commands/commands";
import type { CommandRow } from "./searchTypes";

/** A command's searchable names and whether it can run. */
export interface Searchable {
  title: string;
  aliases?: readonly string[];

  /** Disabled commands sort last among matches with the same score. */
  disabled: boolean;
}

const normalize = (text: string): string => text.toLowerCase().replace(/…/g, "").replace(/\s+/g, " ").trim();

/**
 * Return a match score from 0 to 5, or null when the command does not match.
 *
 * An empty query or exact title scores 0. A title prefix scores 1. Query words
 * that each begin a title word score 2. A title substring scores 3. An alias
 * prefix scores 4. Query letters found in title order score 5.
 */
export function matchScore(query: string, entry: Pick<Searchable, "title" | "aliases">): number | null {
  const typed = normalize(query);
  const title = normalize(entry.title);
  if (!typed) {
    return 0;
  }

  if (title === typed) {
    return 0;
  }

  if (title.startsWith(typed)) {
    return 1;
  }

  const words = title.split(/[\s,/]+/);
  if (typed.split(" ").every(part => words.some(word => word.startsWith(part)))) {
    return 2;
  }

  if (title.includes(typed)) {
    return 3;
  }

  if (entry.aliases?.some(alias => normalize(alias).startsWith(typed))) {
    return 4;
  }

  return inOrder(typed.replace(/ /g, ""), title) ? 5 : null;
}

function inOrder(letters: string, text: string): boolean {
  let at = 0;
  for (const letter of letters) {
    at = text.indexOf(letter, at) + 1;
    if (!at) {
      return false;
    }
  }

  return true;
}

/** A matching command with its score and its place in the input order. */
interface Ranked<T> {
  entry: T;
  index: number;
  score: number;
}

/**
 * Return matching commands in score order.
 *
 * Equal scores put enabled commands first. Remaining ties keep the input order.
 */
export function rankCommands<T extends Searchable>(query: string, entries: readonly T[]): T[] {
  const ranked: Ranked<T>[] = [];
  for (const [index, entry] of entries.entries()) {
    const score = matchScore(query, entry);
    if (score !== null) {
      ranked.push({ entry, index, score });
    }
  }

  ranked.sort((a, b) => a.score - b.score || Number(a.entry.disabled) - Number(b.entry.disabled) || a.index - b.index);
  return ranked.map(found => found.entry);
}

/** Return the indexes of the command rows that can run. */
export function enabledRows(rows: readonly { disabled: boolean }[]): number[] {
  const enabled: number[] = [];
  for (const [index, row] of rows.entries()) {
    if (!row.disabled) {
      enabled.push(index);
    }
  }

  return enabled;
}

/** Rank the command palette for the text after its leading ">". */
export function commandRowsFor(
  query: string,
  context: CommandContext,
  commands: readonly PaletteEntry[],
): (CommandRow & { disabled: boolean })[] {
  const entries = commands.map(({ spec, availability }) => ({
    id: spec.id,
    title: titleIn(spec, context),
    aliases: [...titlesOf(spec), ...(spec.aliases ?? [])],
    availability,
    disabled: availability.state === "disabled",
    places: placesOf(spec, context.platform).join(", "),
    note: noteIn(spec, context),
    shortcut: shortcutText(spec, context.platform),
  }));

  return rankCommands(query, entries);
}
