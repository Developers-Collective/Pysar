// Layout and drag math for the envelope graph (EnvelopeGraph.tsx), over the sound library's
// envelope rules in envelope.ts.
//
// Times are milliseconds of game time. The console steps an envelope once per audio frame and
// counts each step as a fixed number of milliseconds, so a frame that runs a little long or short
// stretches every part alike (pysar_core's rendering/systems.py, envelope_seconds).
//
// The graph's x runs from 0 to 1. Its y runs from 0 (full volume) down to 1 (60 dB below), as in
// SVG. A held note gives each part a width by the log of its own length (heldLayout). A wave that
// doesn't loop puts the parts on one log time axis up to where the wave ends (onceLayout). A drag
// keeps the frame it started with, so the handle follows the pointer.

import { SILENCE, attackFactor, attackMilliseconds, decayMilliseconds, fullSustain, holdMilliseconds, releaseMilliseconds, sustainLevel,
  type Envelope } from "./envelope";

const MAX = 127;
// One millisecond of envelope steps in game milliseconds, by platform
const CLOCKS: Record<string, number> = {
  DS: 64 * 2728 / 33_513_982 * 1000 / 5,
  "3DS": 160 * 8192 / 268_111_856 * 1000 / 5,
};

/** How long an envelope millisecond lasts on a platform's console */
export const envelopeClock = (platform?: string | null) => (platform ? CLOCKS[platform] : undefined) ?? 1;

// The floor in 0.1 dB steps, about where a fade in a game stops being audible
const FLOOR = -600;
// Layout as fractions of the width, as in envelope.ts's sketch. Time is log-scaled with KNEE_MS
// so a 10 s release and a 20 ms attack both show.
const LEAD = 0.025;
const SPAN = 0.82;
const HELD = 0.3;
const MIN_HELD = 0.06;
const KNEE_MS = 12;
const ROOM_MS = 900;
const ONCE_END = 0.94;
const POINTS = 64;

export type EnvelopePartName = keyof Envelope;

/** The envelope's parts in game milliseconds. sustain is the level in 0.1 dB steps, 0 for full. */
export interface EnvelopeTimes {
  attack: number;
  hold: number;
  decay: number;
  release: number;
  sustain: number;
  /** Hold and decay have no effect at a full sustain */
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

/** The level ms into the note before any release, in 0.1 dB steps */
export function levelOf(times: EnvelopeTimes, ms: number): number {
  if (ms < times.attack) return SILENCE * times.factor ** (ms / times.clock);
  const held = times.attack + times.hold;
  if (ms <= held) return 0;
  if (times.decay <= 0) return times.sustain;
  return Math.max(times.sustain, times.sustain * (ms - held) / times.decay);
}

/** y for a level in 0.1 dB steps. Linear in dB, so decays and releases are straight. */
export const yOf = (level: number) => Math.min(1, Math.max(0, level / FLOOR));

const scaled = (ms: number) => Math.log1p(Math.max(0, ms) / KNEE_MS);
const unscaled = (place: number) => KNEE_MS * Math.expm1(Math.max(0, place));
const point = (x: number, y: number) => `${x.toFixed(4)} ${y.toFixed(4)}`;

/** The layout for a held note (end null) or a one-shot, in a drag's frame if given */
export function graphLayout(times: EnvelopeTimes, end: number | null, kept?: Frame): GraphLayout {
  if (end === null) return heldLayout(times, kept?.kind === "held" ? kept : undefined);
  return onceLayout(times, end, kept?.kind === "once" ? kept : undefined);
}

/** A point to drag. axis is the direction it moves in. */
export interface Handle { part: EnvelopePartName; x: number; y: number; axis: "x" | "y" }

/** What a drag keeps from its start: the width per log millisecond and the held note's, or the
    time axis's scale */
export type Frame = { kind: "held"; unit: number; held: number } | { kind: "once"; scale: number };

/** A stretch of the drawn line. name matches the rows' data-part, "held" being the sustain. */
export interface Stroke { name: EnvelopePartName | "held" | "silence"; path: string }

export interface GraphLayout {
  frame: Frame;
  strokes: Stroke[];
  /** The line as one path, for the area under it and for other regions' envelopes */
  outline: string;
  area: string;
  handles: Handle[];
  /** Where each part starts, for turning a dragged x back into time */
  starts: Record<EnvelopePartName, number>;
  /** x of the note's end: the game stopping it on a held note, the wave's end on a one-shot */
  stop: number;
  /** What the wave's end cuts off before the sustain, dotted */
  ghost: string | null;
}

/** The parts that move, in the order the note goes through them */
const ORDER: EnvelopePartName[] = ["attack", "hold", "decay", "sustain", "release"];

/** Layout for a note held until the game stops it. kept is a drag's frame. */
export function heldLayout(times: EnvelopeTimes, kept?: Extract<Frame, { kind: "held" }>): GraphLayout {
  const widths = { attack: scaled(times.attack), hold: scaled(times.hold), decay: scaled(times.decay), release: scaled(times.release) };
  const total = widths.attack + widths.hold + widths.decay + widths.release;
  const per = kept?.unit ?? (SPAN - HELD) / Math.max(total, 4 * scaled(ROOM_MS));
  const held = kept?.held ?? Math.max(MIN_HELD, SPAN - total * per);
  const sustainY = yOf(times.sustain);

  const strokes: Stroke[] = [];
  let x = 0;
  const add = (name: Stroke["name"], span: number, ms: number, level: (t: number) => number) => {
    const count = span > 0 && ms > 0 ? 17 : 2;
    const points = Array.from({ length: count }, (_, index) => point(x + span * index / (count - 1), yOf(level(index / (count - 1)))));
    strokes.push({ name, path: `M${points.join("L")}` });
    x += span;
  };
  add("silence", LEAD, 0, () => SILENCE);
  const attack = x;
  // An instant attack jumps straight to full volume
  add("attack", widths.attack * per, times.attack, t => times.attack > 0 ? levelOf(times, t * times.attack) : t < 1 ? SILENCE : 0);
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
  handles.push({ part: "sustain", x: (sustain + release) / 2, y: sustainY, axis: "y" }, { part: "release", x: end, y: 1, axis: "x" });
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

/** Layout for a wave that doesn't loop and ends after endMs, which ends the sound. The release
    isn't drawn: it's only heard if the game stops the sound before. kept is a drag's frame. */
export function onceLayout(times: EnvelopeTimes, endMs: number, kept?: Extract<Frame, { kind: "once" }>): GraphLayout {
  const end = Math.max(0, endMs);
  const settle = times.attack + times.hold + times.decay;
  const axis = kept?.scale ?? (scaled(Math.max(end, settle)) || 1);
  const across = (ms: number) => LEAD + (ONCE_END - LEAD) * scaled(ms) / axis;
  const at = (ms: number) => point(across(ms), yOf(levelOf(times, ms)));
  const stretch = (from: number, to: number) => {
    const low = scaled(from), high = scaled(to);
    const count = Math.max(2, Math.ceil(POINTS * (high - low) / axis) + 1);
    return `M${Array.from({ length: count }, (_, index) => at(unscaled(low + (high - low) * index / (count - 1)))).join("L")}`;
  };

  const strokes: Stroke[] = [{ name: "silence", path: `M0 1L${LEAD} 1` }];
  const add = (name: Stroke["name"], from: number, to: number) => {
    const upTo = Math.min(to, end);
    if (upTo > from) strokes.push({ name, path: stretch(from, upTo) });
  };
  if (times.attack > 0) add("attack", 0, times.attack);
  else strokes.push({ name: "attack", path: `M${LEAD} 1L${LEAD} 0` });
  add("hold", times.attack, times.attack + times.hold);
  add("decay", times.attack + times.hold, settle);
  add("held", settle, end);
  const stop = across(end);
  const heard = joined(strokes.slice(1));
  strokes.push({ name: "silence", path: `M${at(end)}L${stop.toFixed(4)} 1L1 1` });

  const sustainY = yOf(times.sustain);
  const handles: Handle[] = [{ part: "attack", x: across(times.attack), y: 0, axis: "x" }];
  if (!times.full) {
    handles.push({ part: "hold", x: across(times.attack + times.hold), y: 0, axis: "x" }, { part: "decay", x: across(settle), y: sustainY, axis: "x" });
  }
  // On the plateau while the wave lasts past the settle, else where the sustain would start
  const plateau = settle < end ? (across(settle) + stop) / 2 : across(settle);
  handles.push({ part: "sustain", x: plateau, y: sustainY, axis: "y" });
  return {
    frame: { kind: "once", scale: axis },
    strokes,
    outline: `M0 1L${LEAD} 1${heard.replace(/^M/, "L")}L${stop.toFixed(4)} 1L1 1`,
    area: `M${LEAD} 1${heard.replace(/^M/, "L")}L${stop.toFixed(4)} 1Z`,
    handles,
    starts: { attack: LEAD, hold: across(times.attack), decay: across(times.attack + times.hold), sustain: across(settle), release: stop },
    stop,
    ghost: settle > end ? stretch(end, settle) : null,
  };
}

/** One path through the strokes */
function joined(strokes: readonly Stroke[]): string {
  return strokes.map(each => each.path).join("").replace(/M/g, "L").replace(/^L/, "M");
}

/** The value from 0 to 127 whose length in ms comes closest to target, compared on the log scale */
export function closestValue(length: (value: number) => number, target: number): number {
  const goal = scaled(target);
  let best = 0, distance = Infinity;
  for (let value = 0; value <= MAX; value++) {
    const off = Math.abs(scaled(length(value)) - goal);
    if (off < distance - 1e-9) { best = value; distance = off; }
  }
  return best;
}

/** The sustain value whose level is closest to y. The bottom is 0, the quietest. */
export function sustainAt(y: number): number {
  if (y >= 1) return 0;
  const level = Math.max(0, y) * FLOOR;
  let best = MAX, distance = Infinity;
  for (let value = MAX; value >= 0; value--) {
    const off = Math.abs(sustainLevel(value) - level);
    if (off < distance - 1e-9) { best = value; distance = off; }
  }
  return best;
}

/** The value a part gets when its handle is dragged to (x, y). layout is the drag's start. */
export function dragValue(part: EnvelopePartName, layout: GraphLayout, envelope: Envelope, clock: number, x: number, y: number): number {
  if (part === "sustain") return sustainAt(y);
  const { frame, starts } = layout;
  let ms: number;
  if (frame.kind === "held") {
    ms = unscaled((x - starts[part]) / frame.unit);
  } else {
    const time = (place: number) => unscaled((place - LEAD) * frame.scale / (ONCE_END - LEAD));
    ms = time(x) - time(starts[part]);
  }
  if (part === "attack") return closestValue(value => attackMilliseconds(value) * clock, ms);
  if (part === "hold") return closestValue(value => holdMilliseconds(value) * clock, ms);
  if (part === "decay") return closestValue(value => decayMilliseconds(value, envelope.sustain) * clock, ms);
  return closestValue(value => releaseMilliseconds(value, envelope.sustain) * clock, ms);
}

/** The handle a press grabs once the pointer has moved by dx and dy.

    candidates are the handles under the press. Handles at the same spot, like the attack's and
    the hold's with no hold, are told apart by the move: along their axis, and the later part
    when moving right. */
export function grabbed(candidates: readonly Handle[], dx: number, dy: number): Handle | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0]!;
  const vertical = Math.abs(dy) > Math.abs(dx);
  const along = candidates.filter(each => (each.axis === "y") === vertical);
  const pool = along.length ? along : [...candidates];
  pool.sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));
  return dx > 0 && !vertical ? pool.at(-1)! : pool[0]!;
}
