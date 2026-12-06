// Parses MML lines the way pysar_core does (pysar_core/sequence/mml). A line is
// a label, a command or blank. Comments start at ";", or at "#" at line start
// or after a space. A note is "<key>[_if][_r|_v] <velocity>, <length>". _r and
// _v replace the length with a random range or a variable, never the velocity.
// _if plays the note only when the last comparison came out true.

export type Kind = "blank" | "label" | "note" | "wait" | "switch" | "cut" | "other";

/** A source line split into its command and argument tokens. */
export interface Code {
  kind: Kind;
  name?: string;

  /**
   * A note's written key (before the track's transpose), velocity and length.
   * velocity and length are null when not plain numbers (an expression, or
   * _r/_v on the length).
   */
  key?: number;
  velocity?: number | null;
  length?: number | null;
  conditional?: boolean;

  /** The value suffix: 'r' for _r (random range) or 'v' for _v (variable). */
  value?: "r" | "v" | null;
  ticks?: number;

  /** notewait switch: whether notes wait from here on. */
  on?: boolean;

  /**
   * A tie or monophonic switch: true turns the mode on. null when that isn't
   * known, like with _if or an expression.
   */
  tie?: boolean | null;

  /** transpose value. null when not static (random, variable, _if or timed). */
  transpose?: number | null;

  /**
   * Why this line ends a straight run of code, like 'jump', 'wait' or
   * 'invalid'. Control flow and waits that can't be counted end a run. So do
   * raw bytes and invalid commands.
   */
  cut?: string;

  /** open_track: starts a track at the label in its second argument. */
  opens?: boolean;

  /** Offsets of the command word and arguments in the line. */
  word?: [number, number];
  args?: [number, number][];
}

export const BLANK: Code = { kind: "blank" };
const INVALID: Code = { kind: "cut", cut: "invalid" };

// The suffixes, in the order that pysar_core strips them. See
// CONDITIONAL_SUFFIX, VALUE_SUFFIXES and TIME_SUFFIXES in
// sequence/mml/names.py.
const SUFFIXES = ["_if", "_r", "_v", "_t", "_tr", "_tv"];
const ALIASES: Record<string, string> = { alloctrack: "alloc_track", opentrack: "open_track", notewait: "note_wait" };
const NOTEWAIT: Record<string, boolean> = {
  notewait_on: true,
  notewait_off: false,
  note_wait_on: true,
  note_wait_off: false,
};
const TIES: Record<string, boolean> = {
  tieon: true,
  tieoff: false,
  tie_on: true,
  tie_off: false,
  monophonic_on: true,
  monophonic_off: false,
};
const SWITCHES = new Set(["porta_on", "porta_off", "porta_sw_on", "porta_sw_off", "damper_on", "damper_off"]);
const CUTS = new Set(["jump", "call", "ret", "fin", "loop_start", "loop_end"]);
const NOTE_NAME = /^(?:([a-g])([ns#b]?)(-?[0-9]{1,40}|m[0-9]{1,40})?|n([0-9]{1,40}))$/;
const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SHARPS = ["c", "cs", "d", "ds", "e", "f", "fs", "g", "gs", "a", "as", "b"];
const FLATS = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"];
export const COMMENT = /;|(?:^|\s)#/;
const NOT_CODE = /[^\t\x20-\x7e]/;
const PLAIN = /^[0-9]{1,40}$/;
export const MAX_KEY = 127;
export const MAX_VELOCITY = 127;
export const MAX_LENGTH = 0x0fffffff;

const plain = (text: string | undefined) => (text !== undefined && PLAIN.test(text) ? Number(text) : null);

/**
 * The MIDI key of a note name, like 60 for "c4". pysar_core's key_of reads
 * note names the same way. null when name isn't a note name.
 */
export function keyOf(name: string): number | null {
  const match = NOTE_NAME.exec(name.toLowerCase());
  if (!match) {
    return null;
  }

  if (match[4] !== undefined) {
    return Number(match[4]);
  }

  let key = STEPS[match[1]!]!;
  if (match[2] === "s" || match[2] === "#") {
    key++;
  } else if (match[2] === "b") {
    key--;
  }
  const octave = match[3] === undefined ? 4 : match[3].startsWith("m") ? -Number(match[3].slice(1)) : Number(match[3]);
  return (octave + 1) * 12 + key;
}

/**
 * pysar_core's spelling of a key: c4 is middle C. Sharps use s. Negative
 * octaves use a minus sign.
 */
export const noteName = (key: number) => `${SHARPS[key % 12]}${Math.floor(key / 12) - 1}`;

/**
 * Parses one MML line like pysar_core (sequence/mml/reading.py and
 * commands.py).
 */
export function parseLine(text: string): Code {
  const comment = COMMENT.exec(text);
  const code = comment ? text.slice(0, comment.index) : text;
  if (NOT_CODE.test(code)) {
    return INVALID;
  }

  const stripped = code.trim();
  if (!stripped) {
    return BLANK;
  }

  if (stripped.endsWith(":")) {
    const label = /^(?:::)?([^\s:,]+):$/.exec(stripped);
    if (label) {
      return { kind: "label", name: label[1]! };
    }
  }
  const lead = code.length - code.trimStart().length;
  const gap = /\s+/.exec(stripped);
  const word = gap ? stripped.slice(0, gap.index) : stripped;
  const rest = gap ? stripped.slice(gap.index + gap[0].length) : "";
  const args: [number, number][] = [];
  const texts: string[] = [];
  if (rest) {
    let at = lead + gap!.index + gap![0].length;
    for (const piece of rest.split(",")) {
      const skip = piece.length - piece.trimStart().length;
      const value = piece.trim();
      args.push([at + skip, at + skip + value.length]);
      texts.push(value);
      at += piece.length + 1;
    }
  }
  if (texts.some(each => !each)) {
    return INVALID;
  }

  const where = { word: [lead, lead + word.length] as [number, number], args };
  let name = word.toLowerCase();
  if (name === "raw" || name === ".raw") {
    return { kind: "cut", cut: "raw", ...where };
  }

  let conditional = false;
  let value: "r" | "v" | null = null;
  let time: string | null = null;
  for (;;) {
    const suffix = SUFFIXES.find(each => name.endsWith(each) && name !== each);
    if (!suffix) {
      break;
    }

    name = name.slice(0, -suffix.length);
    if (suffix === "_if") {
      if (conditional) {
        return INVALID;
      }

      conditional = true;
    } else if (suffix === "_r" || suffix === "_v") {
      if (value) {
        return INVALID;
      }

      value = suffix === "_r" ? "r" : "v";
    } else {
      if (time) {
        return INVALID;
      }

      time = suffix;
    }
  }
  const base = ALIASES[name] ?? name;
  const bare = !value && !time && !texts.length;
  if (base in NOTEWAIT) {
    return !bare
      ? INVALID
      : conditional
        ? { kind: "cut", cut: "switch", ...where }
        : {
            kind: "switch",
            on: NOTEWAIT[base]!,
            ...where,
          };
  }
  if (base in TIES) {
    return !bare ? INVALID : { kind: "other", tie: conditional ? null : TIES[base]!, ...where };
  }

  if (SWITCHES.has(base)) {
    return !bare ? INVALID : { kind: "other", ...where };
  }

  const key = keyOf(base);
  if (key !== null) {
    if (key < 0 || key > MAX_KEY || time || texts.length !== (value === "r" ? 3 : 2)) {
      return INVALID;
    }

    const velocity = plain(texts[0]);
    const length = value ? null : plain(texts[1]);
    if ((velocity ?? 0) > MAX_VELOCITY || (length ?? 0) > MAX_LENGTH) {
      return INVALID;
    }

    return { kind: "note", key, velocity, length, conditional, value, ...where };
  }
  if (CUTS.has(base)) {
    return { kind: "cut", cut: base, conditional, ...where };
  }

  if (base === "wait") {
    const ticks = !conditional && !value && !time && texts.length === 1 ? plain(texts[0]) : null;
    return ticks === null || ticks > MAX_LENGTH
      ? { kind: "cut", cut: "wait", ...where }
      : {
          kind: "wait",
          ticks,
          ...where,
        };
  }
  if (base === "note_wait") {
    const on = !conditional && !value && !time && texts.length === 1 ? plain(texts[0]) : null;
    return on === 0 || on === 1
      ? { kind: "switch", on: on === 1, ...where }
      : {
          kind: "cut",
          cut: "switch",
          ...where,
        };
  }
  if (base === "tie" || base === "monophonic") {
    const on = !conditional && !value && !time && texts.length === 1 ? plain(texts[0]) : null;
    return { kind: "other", tie: on === null ? null : on !== 0, ...where };
  }
  if (base === "transpose") {
    const known = !conditional && !value && !time && texts.length === 1 && /^[-+]?[0-9]{1,4}$/.test(texts[0]!);
    return { kind: "other", transpose: known ? Number(texts[0]) : null, ...where };
  }
  if (base.startsWith("0x")) {
    return { kind: "cut", cut: "opcode", ...where };
  }

  if (base === "open_track") {
    return texts.length === 2 ? { kind: "other", opens: true, conditional, ...where } : INVALID;
  }

  return { kind: "other", ...where };
}

/**
 * Transposes a note line, keeping its spelling style.
 *
 * Sharps stay s or #. Flats stay b. An explicit natural n stays. Letter case,
 * the negative octave form (m1 or -1) and suffixes are kept. Returns null for
 * non-notes or keys outside 0-127.
 */
export function transposeLine(text: string, semitones: number): string | null {
  const code = parseLine(text);
  if (code.kind !== "note" || !code.word) {
    return null;
  }

  const [from, to] = code.word;
  const word = text.slice(from, to);
  let base = word.toLowerCase();
  for (;;) {
    const suffix = SUFFIXES.find(each => base.endsWith(each) && base !== each);
    if (!suffix) {
      break;
    }

    base = base.slice(0, -suffix.length);
  }
  const name = word.slice(0, base.length);
  const suffixes = word.slice(base.length);
  const match = NOTE_NAME.exec(base)!;
  const next = code.key! + semitones;
  if (next < 0 || next > MAX_KEY) {
    return null;
  }

  if (!semitones) {
    return text;
  }

  let spelled: string;
  if (match[4] !== undefined) {
    spelled = `${name[0]}${next}`;
  } else {
    const accidental = match[2]!;
    const written = name.slice(1, 1 + accidental.length);
    let pitch = (accidental === "b" ? FLATS : SHARPS)[next % 12]!;
    if (accidental === "#") {
      pitch = pitch.replace("s", "#");
    }
    if (pitch.length === 1 && accidental === "n") {
      pitch += "n";
    }
    const letter = name[0] !== name[0]!.toLowerCase() ? pitch[0]!.toUpperCase() : pitch[0]!;
    const sign = written && written !== written.toLowerCase() ? pitch.slice(1).toUpperCase() : pitch.slice(1);
    const octave = Math.floor(next / 12) - 1;
    const octaveText = match[3];
    const written8 =
      octaveText === undefined && octave === 4
        ? ""
        : octave < 0
          ? `${octaveText?.startsWith("-") ? "-" : "m"}${-octave}`
          : String(octave);
    spelled = `${letter}${sign}${written8}`;
  }
  return text.slice(0, from) + spelled + suffixes + text.slice(to);
}

/**
 * Return text with the command's argument at index replaced by value. Throws
 * a RangeError when the command has no such argument.
 */
export function withArgument(text: string, code: Code, index: number, value: number | string): string {
  const range = code.args?.[index];
  if (!range) {
    throw new RangeError(`no argument ${index} in ${JSON.stringify(text)}`);
  }

  return text.slice(0, range[0]) + String(value) + text.slice(range[1]);
}
export const indentOf = (text: string) => /^[\t ]*/.exec(text)![0];
