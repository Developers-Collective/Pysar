// MML edits for event lanes: change a command's value, delete the command or
// insert a new one before a line. Each edit returns the change or explains why
// it cannot be made exactly. The lanes dispatch one editor transaction.
//
// pysar_core MML has one command or label per line. A command is a name with
// optional suffixes, comma-separated arguments and an optional comment.
// Comments start at ";" or at "#" at line start or after a space. Suffixes:
// _if requires the last comparison to be true. _r reads the value from a
// random range and _v from a variable. _t/_tr/_tv add a ramp time.
//
// The value is the first argument. Only literal values get overwritten: plain
// or hex numbers, porta notes and constants like MUTE_STOP. The new value
// keeps that notation. Argument-less switches like porta_on flip to the other
// switch.
//
// A new command goes on its own line with the same indent, right before a line
// that runs exactly once in the pass. It then runs at that line's tick and
// nowhere else.

import { keyOf as keyOfNote, noteName } from "./editing/mmlLines";
import {
  COMMAND_CHANGED,
  CONDITIONAL_LINE,
  conditionalCommand,
  expressionCommand,
  externalCommand,
  labelWithoutCommand,
  loopWithoutWait,
  missingCommandValue,
  NO_LINE_COMMAND,
  SWITCH_ARGUMENTS,
  valueRange,
} from "./scoreWords";

export { keyOfNote, noteName };

interface CommandArgument {
  text: string;
  from: number;
  to: number;
}

/** A parsed event command and the source tokens that can be edited. */
export interface CommandLine {
  indent: string;

  /** word is as written. name is lowercased without suffixes. */
  word: string;
  name: string;
  suffixes: string[];

  /** Arguments with their offsets in the line. */
  args: CommandArgument[];
  wordFrom: number;
  wordTo: number;
}

/**
 * A replacement within one source line, made by an event edit. from and to
 * are offsets in the line's text.
 */
export interface LineEdit {
  from: number;
  to: number;
  insert: string;
}
export type EditResult = { edit: LineEdit } | { error: string };

const COMMENT = /;|(?:^|\s)#/;
const SUFFIXES = ["_if", "_r", "_v", "_t", "_tr", "_tv"];
const LABEL = /^(?:::)?[^\s:,]+:$/;
const DECIMAL = /^-?\d+$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

/** Argument-less switches by command: [on, off]. */
export const SWITCHES: Record<string, [string, string]> = {
  porta_sw: ["porta_on", "porta_off"],
  damper: ["damper_on", "damper_off"],
  monophonic: ["monophonic_on", "monophonic_off"],
  tie: ["tieon", "tieoff"],
  note_wait: ["notewait_on", "notewait_off"],
};
const SWITCH_WORDS = new Map<string, [string, number]>(
  Object.entries(SWITCHES).flatMap(
    ([command, [on, off]]) =>
      [
        [on, [command, 1]],
        [off, [command, 0]],
        [`${command}_on`, [command, 1]],
        [`${command}_off`, [command, 0]],
      ] as [string, [string, number]][],
  ),
);

/** The named values that a command accepts. A name's index is its value. */
const CONSTANTS: Record<string, string[]> = {
  mute: ["MUTE_OFF", "MUTE_NO_STOP", "MUTE_RELEASE", "MUTE_STOP"],
  mod_type: ["MOD_TYPE_PITCH", "MOD_TYPE_VOLUME", "MOD_TYPE_PAN"],
};

/** The line without its comment. */
export function codeOf(text: string): string {
  const match = COMMENT.exec(text);
  return (match ? text.slice(0, match.index + (match[0].length > 1 ? 1 : 0)) : text).trim();
}

/**
 * Parses a line's command. null for blank lines, comments, labels and raw
 * bytes.
 */
export function parseLine(text: string): CommandLine | null {
  const match = COMMENT.exec(text);
  const end = match ? match.index + (match[0].length > 1 ? 1 : 0) : text.length;
  const code = text.slice(0, end);
  const indent = /^\s*/.exec(code)![0];
  const trimmed = code.trim();
  if (!trimmed || LABEL.test(trimmed)) {
    return null;
  }

  const wordFrom = indent.length;
  const wordTo = wordFrom + /^\S+/.exec(trimmed)![0].length;
  const word = text.slice(wordFrom, wordTo);
  let name = word.toLowerCase();
  if (name === "raw" || name === ".raw") {
    return null;
  }

  const suffixes: string[] = [];
  for (;;) {
    const suffix = SUFFIXES.find(each => name.endsWith(each) && name !== each);
    if (!suffix) {
      break;
    }

    suffixes.unshift(suffix);
    name = name.slice(0, -suffix.length);
  }
  const args: CommandLine["args"] = [];
  const rest = code.slice(wordTo);
  if (rest.trim()) {
    let at = wordTo;
    for (const part of rest.split(",")) {
      const lead = /^\s*/.exec(part)![0].length;
      const body = part.trim();
      args.push({ text: body, from: at + lead, to: at + lead + body.length });
      at += part.length + 1;
    }
  }
  return { indent, word, name, suffixes, args, wordFrom, wordTo };
}

/**
 * Whether a line still holds the event's command, given as text. The name and
 * suffixes must match. The value may differ.
 */
export function holds(line: CommandLine | null, text: string): boolean {
  const was = parseLine(`    ${text}`);
  if (!line || !was) {
    return false;
  }

  const now = SWITCH_WORDS.get(line.name)?.[0] ?? line.name;
  const before = SWITCH_WORDS.get(was.name)?.[0] ?? was.name;
  return now === before && line.suffixes.join() === was.suffixes.join();
}

/**
 * Format a value in the notation of `like`, the text that the value replaces.
 *
 * The notation is a porta note, a constant, hex or decimal. Without `like`,
 * porta gets a note name such as "e4". Other commands get a decimal number.
 */
export function formatValue(command: string, value: number, like?: string): string {
  if (command === "porta" && (like === undefined || (keyOfNote(like) !== null && !DECIMAL.test(like)))) {
    return noteName(value);
  }

  const names = CONSTANTS[command];
  if (like !== undefined && names?.includes(like) && names[value]) {
    return names[value]!;
  }

  if (like !== undefined && HEX.test(like) && value >= 0) {
    const digits = value.toString(16);
    return `${like.slice(0, 2)}${/[A-F]/.test(like.slice(2)) ? digits.toUpperCase() : digits}`;
  }
  return String(Math.round(value));
}

/** The value of a written argument, or null if an edit can't overwrite it. */
export function plainValue(command: string, text: string): number | null {
  if (DECIMAL.test(text)) {
    return Number(text);
  }

  if (HEX.test(text)) {
    return parseInt(text.slice(2), 16);
  }

  const names = CONSTANTS[command];
  if (names?.includes(text)) {
    return names.indexOf(text);
  }

  if (command === "porta") {
    return keyOfNote(text);
  }

  return null;
}

/**
 * Overwrite the value of the command on lineText.
 *
 * text is the event's command as the score saw it. The edit is refused when
 * the line no longer holds that command. command is the kind's command from
 * eventKinds. range holds the dialect's limits for the value.
 */
export function setValue(
  lineText: string,
  text: string,
  command: string,
  value: number,
  range: { min: number; max: number },
): EditResult {
  const line = parseLine(lineText);
  if (!line || !holds(line, text)) {
    return { error: COMMAND_CHANGED };
  }

  if (!Number.isInteger(value)) {
    return { error: "Enter a whole number." };
  }

  if (value < range.min || value > range.max) {
    return { error: valueRange(command, range.min, range.max) };
  }

  if (line.suffixes.includes("_if")) {
    return { error: conditionalCommand(command) };
  }

  if (line.suffixes.includes("_r") || line.suffixes.includes("_v")) {
    return {
      error: externalCommand(command, line.suffixes.includes("_r") ? "a random range (_r)" : "a variable (_v)"),
    };
  }

  const switched = SWITCH_WORDS.get(line.name);
  if (switched) {
    if (line.args.length) {
      return { error: SWITCH_ARGUMENTS };
    }

    const names = SWITCHES[switched[0]]!;

    // Flip a switch. A value other than 0 or 1 is written as `command value`.
    const insert = value === 1 || value === 0 ? names[value === 1 ? 0 : 1]! : `${command} ${value}`;
    const cased = line.word === line.word.toUpperCase() && value <= 1 ? insert.toUpperCase() : insert;
    return { edit: { from: line.wordFrom, to: line.wordTo, insert: cased } };
  }
  const argument = line.args[0];
  if (!argument) {
    return { error: missingCommandValue(command) };
  }

  if (plainValue(command, argument.text) === null) {
    return { error: expressionCommand(command, argument.text) };
  }

  return { edit: { from: argument.from, to: argument.to, insert: formatValue(command, value, argument.text) } };
}

/** The text of a line by its 1-based number, or undefined past the end. */
export type Lines = (number: number) => string | undefined;

/**
 * Check that a command's line can be deleted, and return its line number.
 *
 * The caller deletes the line. text is the event's command as the score saw
 * it. The result is an error when the line no longer holds that command. It
 * is also an error when the deletion would leave a label naming nothing, or a
 * loop holding only its jump back.
 */
export function deleteLine(
  lineOf: Lines,
  count: number,
  number: number,
  text: string,
): { line: number } | { error: string } {
  const own = lineOf(number);
  if (own === undefined || !holds(parseLine(own), text)) {
    return { error: COMMAND_CHANGED };
  }

  const isCode = (each: string) => Boolean(codeOf(each));
  let before = number - 1;
  while (before >= 1 && !isCode(lineOf(before)!)) {
    before--;
  }
  let after = number + 1;
  while (after <= count && !isCode(lineOf(after)!)) {
    after++;
  }
  const label = before >= 1 ? codeOf(lineOf(before)!) : "";
  if (LABEL.test(label)) {
    if (after > count) {
      return { error: labelWithoutCommand(label.replace(/^::|:$/g, "")) };
    }

    const next = parseLine(lineOf(after)!);
    const name = label.replace(/^::|:$/g, "");
    if (next && next.name === "jump" && !next.suffixes.length && next.args[0]?.text === name) {
      return { error: loopWithoutWait(name) };
    }
  }
  return { line: number };
}

/**
 * The code for a command with a value, like "volume 80". A switch with the
 * value 1 or 0 becomes its on or off form, like "porta_on".
 */
export function commandText(
  command: string,
  value: number,
  range: { min: number; max: number },
): { text: string } | { error: string } {
  if (!Number.isInteger(value)) {
    return { error: "Enter a whole number." };
  }

  if (value < range.min || value > range.max) {
    return { error: valueRange(command, range.min, range.max) };
  }

  const switched = SWITCHES[command];
  return {
    text:
      switched && (value === 0 || value === 1) ? switched[value ? 0 : 1] : `${command} ${formatValue(command, value)}`,
  };
}

/**
 * The edit that puts a new command on its own line before `lineText`, with
 * the same indent. The edit is refused before a line with _if, because that
 * line might not run.
 */
export function insertBefore(
  lineText: string,
  command: string,
  value: number,
  range: { min: number; max: number },
): EditResult {
  const written = commandText(command, value, range);
  if ("error" in written) {
    return written;
  }

  const line = parseLine(lineText);
  if (!line) {
    return { error: NO_LINE_COMMAND };
  }

  if (line.suffixes.includes("_if")) {
    return { error: CONDITIONAL_LINE };
  }

  return { edit: { from: 0, to: 0, insert: `${line.indent || "    "}${written.text}\n` } };
}
