// The layout of the envelope graph, over the sound library's envelope rules
// in envelope.ts. The drag math is in envelopeDragModel.ts.
//
// Times are milliseconds of game time. The console steps an envelope once per
// audio frame and counts each step as a fixed number of milliseconds, so a
// frame that runs a little long or short stretches every part alike
// (pysar_core's rendering/systems.py, envelope_seconds).
//
// The graph's x runs from 0 to 1. Its y runs from 0 (full volume) down to 1 (60
// dB below), as in SVG. A held note gives each part a width by the log of its
// own length (heldLayout). A wave that doesn't loop puts the parts on one log
// time axis up to where the wave ends (onceLayout). A drag keeps the frame it
// started with, so the handle follows the pointer.

import {
  attackFactor,
  attackMilliseconds,
  decayMilliseconds,
  type Envelope,
  fullSustain,
  holdMilliseconds,
  releaseMilliseconds,
  SILENCE,
  sustainLevel,
} from "./envelope";

export const MAX = 127;

// One millisecond of envelope steps in game milliseconds, by platform.
const CLOCKS: Record<string, number> = {
  DS: (((64 * 2728) / 33_513_982) * 1000) / 5,
  "3DS": (((160 * 8192) / 268_111_856) * 1000) / 5,
};

/** How many game ms an envelope ms lasts on a platform. Most have 1. */
export const envelopeClock = (platform?: string | null) => (platform ? CLOCKS[platform] : undefined) ?? 1;

// The floor in 0.1 dB steps, about where a fade in a game stops being audible.
export const FLOOR = -600;

// The layout, mostly in fractions of the graph's width. Time is log-scaled
// with KNEE_MS so a 10 s release and a 20 ms attack both show.
export const LEAD = 0.025;
const SPAN = 0.82;
const HELD = 0.3;
const MIN_HELD = 0.06;
const KNEE_MS = 12;
const ROOM_MS = 900;
export const ONCE_END = 0.94;
const POINTS = 64;

export type EnvelopePartName = keyof Envelope;

/**
 * The envelope's parts in game milliseconds. sustain is the level in 0.1 dB
 * steps, 0 for full.
 */
export interface EnvelopeTimes {
  attack: number;
  hold: number;
  decay: number;
  release: number;
  sustain: number;

  /** Whether sustain is full volume, so hold and decay have no effect. */
  full: boolean;
  clock: number;
  factor: number;
}

export function envelopeTimes(envelope: Envelope, clock = 1): EnvelopeTimes {
  const full = fullSustain(envelope.sustain);
  return {
    attack: attackMilliseconds(envelope.attack) * clock,
    hold: full ? 0 : holdMilliseconds(envelope.hold) * clock,
    decay: full ? 0 : decayMilliseconds(envelope.decay, envelope.sustain) * clock,
    release: releaseMilliseconds(envelope.release, envelope.sustain) * clock,
    sustain: sustainLevel(envelope.sustain),
    full,
    clock,
    factor: attackFactor(envelope.attack),
  };
}

/** The level at ms into the note, in 0.1 dB steps. The release is left out. */
export function levelOf(times: EnvelopeTimes, ms: number): number {
  if (ms < times.attack) {
    return SILENCE * times.factor ** (ms / times.clock);
  }

  const held = times.attack + times.hold;
  if (ms <= held) {
    return 0;
  }

  if (times.decay <= 0) {
    return times.sustain;
  }

  return Math.max(times.sustain, (times.sustain * (ms - held)) / times.decay);
}

/**
 * The graph's y for a level in 0.1 dB steps: 0 at full volume, 1 at FLOOR and
 * below. y is linear in dB, so decays and releases draw straight.
 */
export const yOf = (level: number) => Math.min(1, Math.max(0, level / FLOOR));

export const scaled = (ms: number) => Math.log1p(Math.max(0, ms) / KNEE_MS);
export const unscaled = (place: number) => KNEE_MS * Math.expm1(Math.max(0, place));
const point = (x: number, y: number) => `${x.toFixed(4)} ${y.toFixed(4)}`;

/**
 * The graph's layout. Pass end null for a held note, or the wave's end in ms
 * for a one-shot. Pass kept during a drag, with the frame the drag started in.
 */
export function graphLayout(times: EnvelopeTimes, end: number | null, kept?: Frame): GraphLayout {
  if (end === null) {
    return heldLayout(times, kept?.kind === "held" ? kept : undefined);
  }

  return onceLayout(times, end, kept?.kind === "once" ? kept : undefined);
}

/** A point to drag. axis is the direction it moves in. */
export interface Handle {
  part: EnvelopePartName;
  x: number;
  y: number;
  axis: "x" | "y";
}

/**
 * What a drag keeps from its start. A held note keeps its width per log
 * millisecond (unit) and the width of its sustain (held). A one-shot keeps the
 * scale of its time axis.
 */
export type Frame =
  | {
      kind: "held";
      unit: number;
      held: number;
    }
  | { kind: "once"; scale: number };

/**
 * A stretch of the drawn line. name matches the rows' data-part, "held" being
 * the sustain.
 */
export interface Stroke {
  name: EnvelopePartName | "held" | "silence";
  path: string;
}

/** Envelope strokes and handles in the graph coordinate system. */
export interface GraphLayout {
  frame: Frame;
  strokes: Stroke[];

  /** Single SVG path used for the filled area and other regions' envelopes. */
  outline: string;
  area: string;
  handles: Handle[];

  /** Each part's start in graph x units, used to convert drags back to time. */
  starts: Record<EnvelopePartName, number>;

  /**
   * Graph x coordinate where the note ends. A held note ends when the game
   * stops it. A one-shot ends with its wave.
   */
  stop: number;

  /** SVG path cut off by the wave's end before sustain. null means none. */
  ghost: string | null;
}

/** Editable envelope parts in playback order. */
export const ORDER: EnvelopePartName[] = ["attack", "hold", "decay", "sustain", "release"];

/** Layout for a note held until the game stops it. kept is a drag's frame. */
export function heldLayout(times: EnvelopeTimes, kept?: Extract<Frame, { kind: "held" }>): GraphLayout {
  const widths = {
    attack: scaled(times.attack),
    hold: scaled(times.hold),
    decay: scaled(times.decay),
    release: scaled(times.release),
  };
  const total = widths.attack + widths.hold + widths.decay + widths.release;
  const per = kept?.unit ?? (SPAN - HELD) / Math.max(total, 4 * scaled(ROOM_MS));
  const held = kept?.held ?? Math.max(MIN_HELD, SPAN - total * per);
  const sustainY = yOf(times.sustain);

  const strokes: Stroke[] = [];
  let x = 0;
  const add = (name: Stroke["name"], span: number, ms: number, level: (t: number) => number) => {
    const count = span > 0 && ms > 0 ? 17 : 2;
    const points = Array.from({ length: count }, (_, index) =>
      point(x + (span * index) / (count - 1), yOf(level(index / (count - 1)))),
    );
    strokes.push({ name, path: `M${points.join("L")}` });
    x += span;
  };
  add("silence", LEAD, 0, () => SILENCE);
  const attack = x;

  // An instant attack jumps straight to full volume.
  add("attack", widths.attack * per, times.attack, t =>
    times.attack > 0 ? levelOf(times, t * times.attack) : t < 1 ? SILENCE : 0,
  );
  const hold = x;
  add("hold", widths.hold * per, times.hold, () => 0);
  const decay = x;
  add("decay", widths.decay * per, times.decay, t => times.sustain * t);
  const sustain = x;
  add("held", held, 0, () => times.sustain);
  const release = x;
  add("release", widths.release * per, times.release, t => times.sustain + (SILENCE - times.sustain) * t);
  const end = x;
  add("silence", Math.max(0, 1 - x), 0, () => SILENCE);

  const handles: Handle[] = [{ part: "attack", x: hold, y: 0, axis: "x" }];
  if (!times.full) {
    handles.push({ part: "hold", x: decay, y: 0, axis: "x" }, { part: "decay", x: sustain, y: sustainY, axis: "x" });
  }
  handles.push(
    { part: "sustain", x: (sustain + release) / 2, y: sustainY, axis: "y" },
    {
      part: "release",
      x: end,
      y: 1,
      axis: "x",
    },
  );
  const outline = joined(strokes);
  return {
    frame: { kind: "held", unit: per, held },
    strokes,
    outline,
    area: `${outline}L${point(Math.max(1, x), 1)}L0 1Z`,
    handles,
    starts: { attack, hold, decay, sustain, release },
    stop: release,
    ghost: null,
  };
}

/**
 * Layout for a non-looping wave that ends the sound after endMs. The release
 * isn't drawn: it's only heard if the game stops the sound before. kept is a
 * drag's frame.
 */
export function onceLayout(times: EnvelopeTimes, endMs: number, kept?: Extract<Frame, { kind: "once" }>): GraphLayout {
  const end = Math.max(0, endMs);
  const settle = times.attack + times.hold + times.decay;
  const axis = kept?.scale ?? (scaled(Math.max(end, settle)) || 1);
  const across = (ms: number) => LEAD + ((ONCE_END - LEAD) * scaled(ms)) / axis;
  const at = (ms: number) => point(across(ms), yOf(levelOf(times, ms)));
  const stretch = (from: number, to: number) => {
    const low = scaled(from);
    const high = scaled(to);
    const count = Math.max(2, Math.ceil((POINTS * (high - low)) / axis) + 1);
    return `M${Array.from(
      {
        length: count,
      },
      (_, index) => at(unscaled(low + ((high - low) * index) / (count - 1))),
    ).join("L")}`;
  };

  const strokes: Stroke[] = [{ name: "silence", path: `M0 1L${LEAD} 1` }];
  const add = (name: Stroke["name"], from: number, to: number) => {
    const upTo = Math.min(to, end);
    if (upTo > from) {
      strokes.push({ name, path: stretch(from, upTo) });
    }
  };
  if (times.attack > 0) {
    add("attack", 0, times.attack);
  } else {
    strokes.push({ name: "attack", path: `M${LEAD} 1L${LEAD} 0` });
  }
  add("hold", times.attack, times.attack + times.hold);
  add("decay", times.attack + times.hold, settle);
  add("held", settle, end);
  const stop = across(end);
  const heard = joined(strokes.slice(1));
  strokes.push({ name: "silence", path: `M${at(end)}L${stop.toFixed(4)} 1L1 1` });

  const sustainY = yOf(times.sustain);
  const handles: Handle[] = [{ part: "attack", x: across(times.attack), y: 0, axis: "x" }];
  if (!times.full) {
    handles.push(
      { part: "hold", x: across(times.attack + times.hold), y: 0, axis: "x" },
      {
        part: "decay",
        x: across(settle),
        y: sustainY,
        axis: "x",
      },
    );
  }

  // The sustain handle sits mid-plateau when the wave lasts past the decay.
  // Otherwise it sits where the sustain would start.
  const plateau = settle < end ? (across(settle) + stop) / 2 : across(settle);
  handles.push({ part: "sustain", x: plateau, y: sustainY, axis: "y" });
  return {
    frame: { kind: "once", scale: axis },
    strokes,
    outline: `M0 1L${LEAD} 1${heard.replace(/^M/, "L")}L${stop.toFixed(4)} 1L1 1`,
    area: `M${LEAD} 1${heard.replace(/^M/, "L")}L${stop.toFixed(4)} 1Z`,
    handles,
    starts: {
      attack: LEAD,
      hold: across(times.attack),
      decay: across(times.attack + times.hold),
      sustain: across(settle),
      release: stop,
    },
    stop,
    ghost: settle > end ? stretch(end, settle) : null,
  };
}

/** Join the strokes into one continuous SVG path. */
function joined(strokes: readonly Stroke[]): string {
  return strokes
    .map(each => each.path)
    .join("")
    .replace(/M/g, "L")
    .replace(/^L/, "M");
}
