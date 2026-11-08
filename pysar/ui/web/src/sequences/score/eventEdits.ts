// Pure MML edits for the event lanes (EventLanes.tsx): overwrite a command's value, delete the
// command, or insert a new one before a line. Each returns the change or the reason it can't be
// made exactly. The lanes dispatch it as one editor transaction.
//
// pysar_core MML has one command or label per line. A command is a name with optional suffixes,
// comma-separated arguments and an optional comment. Comments start at ";" or at "#" at line
// start or after a space.
// Suffixes: _if runs only if the last comparison was true, _r and _v take the value from a random
// range or a variable, _t/_tr/_tv add a ramp time. The value is the first argument. Only
// literal values get overwritten: plain or hex numbers, porta notes and constants like
// MUTE_STOP. The new value keeps that notation. Argument-less switches like porta_on flip to the other switch.
//
// A new command goes on its own line with the same indent, right before a line that runs exactly
// once in the pass. It then runs at that line's tick and nowhere else.

import { keyOf as keyOfNote, noteName } from './editing/mmlLines';

export { keyOfNote, noteName };

export interface CommandLine {
  indent: string;
  /** word is as written. name is lowercased without suffixes. */
  word: string; name: string;
  suffixes: string[];
  /** Arguments with their offsets in the line. */
  args: { text: string; from: number; to: number }[];
  wordFrom: number; wordTo: number;
}

export interface LineEdit { from: number; to: number; insert: string }
export type EditResult = { edit: LineEdit } | { error: string };

const COMMENT = /;|(?:^|\s)#/;
const SUFFIXES = ['_if', '_r', '_v', '_t', '_tr', '_tv'];
const LABEL = /^(?:::)?[^\s:,]+:$/;
const DECIMAL = /^-?\d+$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
/** Argument-less switches by command: [on, off]. */
export const SWITCHES: Record<string, [string, string]> = {
  porta_sw: ['porta_on', 'porta_off'], damper: ['damper_on', 'damper_off'], monophonic: ['monophonic_on', 'monophonic_off'],
  tie: ['tieon', 'tieoff'], note_wait: ['notewait_on', 'notewait_off'],
};
const SWITCH_WORDS = new Map<string, [string, number]>(Object.entries(SWITCHES).flatMap(([command, [on, off]]) =>
  [[on, [command, 1]], [off, [command, 0]], [`${command}_on`, [command, 1]], [`${command}_off`, [command, 0]]] as [string, [string, number]][]));
/** Named values each command accepts. */
const CONSTANTS: Record<string, string[]> = {
  mute: ['MUTE_OFF', 'MUTE_NO_STOP', 'MUTE_RELEASE', 'MUTE_STOP'],
  mod_type: ['MOD_TYPE_PITCH', 'MOD_TYPE_VOLUME', 'MOD_TYPE_PAN'],
};

/** The line without its comment. */
export function codeOf(text: string): string {
  const match = COMMENT.exec(text);
  return (match ? text.slice(0, match.index + (match[0].length > 1 ? 1 : 0)) : text).trim();
}

/** Parses a line's command. null for blank lines, comments, labels and raw bytes. */
export function parseLine(text: string): CommandLine | null {
  const match = COMMENT.exec(text);
  const end = match ? match.index + (match[0].length > 1 ? 1 : 0) : text.length;
  const code = text.slice(0, end);
  const indent = /^\s*/.exec(code)![0];
  const trimmed = code.trim();
  if (!trimmed || LABEL.test(trimmed)) return null;
  const wordFrom = indent.length;
  const wordTo = wordFrom + /^\S+/.exec(trimmed)![0].length;
  const word = text.slice(wordFrom, wordTo);
  let name = word.toLowerCase();
  if (name === 'raw' || name === '.raw') return null;
  const suffixes: string[] = [];
  for (;;) {
    const suffix = SUFFIXES.find(each => name.endsWith(each) && name !== each);
    if (!suffix) break;
    suffixes.unshift(suffix);
    name = name.slice(0, -suffix.length);
  }
  const args: CommandLine['args'] = [];
  const rest = code.slice(wordTo);
  if (rest.trim()) {
    let at = wordTo;
    for (const part of rest.split(',')) {
      const lead = /^\s*/.exec(part)![0].length, body = part.trim();
      args.push({ text: body, from: at + lead, to: at + lead + body.length });
      at += part.length + 1;
    }
  }
  return { indent, word, name, suffixes, args, wordFrom, wordTo };
}

/** Whether a line still holds the event's command (same name and suffixes, any value). */
export function holds(line: CommandLine | null, text: string): boolean {
  const was = parseLine(`    ${text}`);
  if (!line || !was) return false;
  const now = SWITCH_WORDS.get(line.name)?.[0] ?? line.name, before = SWITCH_WORDS.get(was.name)?.[0] ?? was.name;
  return now === before && line.suffixes.join() === was.suffixes.join();
}

/** Writes a value in the notation of the text it replaces: porta note, constant, hex or decimal. */
export function formatValue(command: string, value: number, like?: string): string {
  if (command === 'porta' && (like === undefined || keyOfNote(like) !== null && !DECIMAL.test(like))) return noteName(value);
  const names = CONSTANTS[command];
  if (like !== undefined && names?.includes(like) && names[value]) return names[value]!;
  if (like !== undefined && HEX.test(like) && value >= 0) {
    const digits = value.toString(16);
    return `${like.slice(0, 2)}${/[A-F]/.test(like.slice(2)) ? digits.toUpperCase() : digits}`;
  }
  return String(Math.round(value));
}

/** The value of a written argument, or null if an edit can't overwrite it. */
export function plainValue(command: string, text: string): number | null {
  if (DECIMAL.test(text)) return Number(text);
  if (HEX.test(text)) return parseInt(text.slice(2), 16);
  const names = CONSTANTS[command];
  if (names?.includes(text)) return names.indexOf(text);
  if (command === 'porta') return keyOfNote(text);
  return null;
}

/** Overwrites a command's value on its line.

    command comes from eventKinds, range is the dialect's limits and text is what the line held. */
export function setValue(lineText: string, text: string, command: string, value: number, range: { min: number; max: number }): EditResult {
  const line = parseLine(lineText);
  if (!line || !holds(line, text)) return { error: 'Command changed. Wait for the score to update.' };
  if (!Number.isInteger(value)) return { error: 'Enter a whole number.' };
  if (value < range.min || value > range.max) return { error: `Enter a ${command} value from ${range.min} to ${range.max}.` };
  if (line.suffixes.includes('_if')) return { error: `${command} is conditional (_if). Edit it in the code.` };
  if (line.suffixes.includes('_r') || line.suffixes.includes('_v')) return { error: `${command} uses ${line.suffixes.includes('_r') ? 'a random range (_r)' : 'a variable (_v)'}. Edit it in the code.` };
  const switched = SWITCH_WORDS.get(line.name);
  if (switched) {
    if (line.args.length) return { error: 'Switch has unexpected arguments. Edit it in the code.' };
    const names = SWITCHES[switched[0]]!;
    // Flip a switch. A value other than 0 or 1 is written as `command value`.
    const insert = value === 1 || value === 0 ? names[value === 1 ? 0 : 1]! : `${command} ${value}`;
    const cased = line.word === line.word.toUpperCase() && value <= 1 ? insert.toUpperCase() : insert;
    return { edit: { from: line.wordFrom, to: line.wordTo, insert: cased } };
  }
  const argument = line.args[0];
  if (!argument) return { error: `${command} has no value. Edit it in the code.` };
  if (plainValue(command, argument.text) === null) return { error: `${command} uses an expression (${argument.text}). Edit it in the code.` };
  return { edit: { from: argument.from, to: argument.to, insert: formatValue(command, value, argument.text) } };
}

/** 1-based line lookup. */
export type Lines = (number: number) => string | undefined;

/** Deletes a command's line with its newline.

    Refused when it would leave a label naming nothing or a loop holding only its jump back. */
export function deleteLine(lineOf: Lines, count: number, number: number, text: string): { line: number } | { error: string } {
  const own = lineOf(number);
  if (own === undefined || !holds(parseLine(own), text)) return { error: 'Command changed. Wait for the score to update.' };
  const isCode = (each: string) => Boolean(codeOf(each));
  let before = number - 1;
  while (before >= 1 && !isCode(lineOf(before)!)) before--;
  let after = number + 1;
  while (after <= count && !isCode(lineOf(after)!)) after++;
  const label = before >= 1 ? codeOf(lineOf(before)!) : '';
  if (LABEL.test(label)) {
    if (after > count) return { error: `Label ${label.replace(/^::|:$/g, '')} would have no command. Edit it in the code.` };
    const next = parseLine(lineOf(after)!);
    const name = label.replace(/^::|:$/g, '');
    if (next && next.name === 'jump' && !next.suffixes.length && next.args[0]?.text === name) {
      return { error: `Removing this command creates a loop with no wait at ${name}.` };
    }
  }
  return { line: number };
}

/** The code for a command with a value. Switches become their on or off form. */
export function commandText(command: string, value: number, range: { min: number; max: number }): { text: string } | { error: string } {
  if (!Number.isInteger(value)) return { error: 'Enter a whole number.' };
  if (value < range.min || value > range.max) return { error: `Enter a ${command} value from ${range.min} to ${range.max}.` };
  const switched = SWITCHES[command];
  return { text: switched && (value === 0 || value === 1) ? switched[value ? 0 : 1] : `${command} ${formatValue(command, value)}` };
}

/** Inserts a command on its own line before `lineText`, with the same indent. */
export function insertBefore(lineText: string, command: string, value: number, range: { min: number; max: number }): EditResult {
  const written = commandText(command, value, range);
  if ('error' in written) return written;
  const line = parseLine(lineText);
  if (!line) return { error: 'No command on this line. Choose a line with a command.' };
  if (line.suffixes.includes('_if')) return { error: 'Line is conditional (_if). Add the command in the code.' };
  return { edit: { from: 0, to: 0, insert: `${line.indent || '    '}${written.text}\n` } };
}
