// The model that EventLanes.tsx draws from a score's events. Per track, each
// control kind becomes a strip. Kinds set once from one line with one value
// (like a program at the start) become chips. The player's own controls (tempo,
// main volume) form a global stack under the ruler. lineRuns counts how often
// each line runs in the pass. It decides where a new command can go.

import type { SequenceScore, SequenceScoreEvent } from "../../../../shared/sequences";
import { keyName } from "./scoreModel";
import { randomEventValue } from "./scoreWords";

export type ScoreEvent = SequenceScoreEvent;
export type EventKinds = NonNullable<SequenceScore["eventKinds"]>;

/** Display and value-range rules for one event kind. */
export interface KindMeta {
  label: string;
  short: string;

  /** step: a held-value line. flag: a name at each event. */
  shape: "step" | "flag";
  order: number;

  /**
   * A fixed drawing range. Without one, a strip spans its events' values.
   * center marks a middle value, like a pan's 64.
   */
  range?: [number, number];
  center?: number;

  /** A player control, not a track's. */
  global?: boolean;
}

const FULL: [number, number] = [0, 127];
const KINDS: Record<string, KindMeta> = {
  program: { label: "Program", short: "Prg", shape: "flag", order: 0 },
  bank_select: { label: "Bank", short: "Bank", shape: "flag", order: 1 },
  volume: { label: "Volume", short: "Vol", shape: "step", order: 2, range: FULL },
  volume2: { label: "Volume 2", short: "Vol 2", shape: "step", order: 3, range: FULL },
  pan: { label: "Pan", short: "Pan", shape: "step", order: 4, range: FULL, center: 64 },
  pitch_bend: { label: "Pitch bend", short: "Bend", shape: "step", order: 5, range: [-128, 127], center: 0 },
  transpose: { label: "Transpose", short: "Trsp", shape: "step", order: 6, center: 0 },
  bend_range: { label: "Bend range", short: "B.rng", shape: "step", order: 7 },
  mod_depth: { label: "Mod depth", short: "Mod", shape: "step", order: 8 },
  mod_speed: { label: "Mod speed", short: "M.spd", shape: "step", order: 9 },
  mod_type: { label: "Mod target", short: "M.tgt", shape: "flag", order: 10 },
  mod_range: { label: "Mod range", short: "M.rng", shape: "step", order: 11 },
  mod_delay: { label: "Mod delay", short: "M.dly", shape: "step", order: 12 },
  mod_phase: { label: "Mod phase", short: "M.phs", shape: "step", order: 13 },
  mod_curve: { label: "Mod curve", short: "M.crv", shape: "flag", order: 14 },
  mod_period: { label: "Mod period", short: "M.per", shape: "step", order: 15 },
  porta_sw: { label: "Portamento", short: "Porta", shape: "flag", order: 16 },
  porta: { label: "Porta from", short: "P.key", shape: "flag", order: 17 },
  porta_time: { label: "Porta time", short: "P.time", shape: "step", order: 18 },
  sweep_pitch: { label: "Sweep", short: "Swp", shape: "step", order: 19, center: 0 },
  init_pan: { label: "Note pan", short: "N.pan", shape: "step", order: 20, range: FULL, center: 64 },
  surround_pan: { label: "Surround", short: "Surr", shape: "step", order: 21, range: FULL },
  mute: { label: "Mute", short: "Mute", shape: "flag", order: 22 },
  damper: { label: "Damper", short: "Dmp", shape: "step", order: 23, range: FULL },
  attack: { label: "Attack", short: "Atk", shape: "step", order: 24, range: FULL },
  decay: { label: "Decay", short: "Dec", shape: "step", order: 25, range: FULL },
  sustain: { label: "Sustain", short: "Sus", shape: "step", order: 26, range: FULL },
  release: { label: "Release", short: "Rel", shape: "step", order: 27, range: FULL },
  env_hold: { label: "Hold", short: "Hold", shape: "step", order: 28, range: FULL },
  velocity_range: { label: "Velocity range", short: "V.rng", shape: "step", order: 29, range: FULL },
  prio: { label: "Priority", short: "Prio", shape: "step", order: 30 },
  lpf_cutoff: { label: "Low pass", short: "LPF", shape: "step", order: 31 },
  biquad_type: { label: "Biquad type", short: "Bq.t", shape: "flag", order: 32 },
  biquad_value: { label: "Biquad", short: "Bq", shape: "step", order: 33 },
  mainsend: { label: "Main send", short: "Send", shape: "step", order: 34, range: FULL },
  fxsend_a: { label: "Effect A", short: "FX A", shape: "step", order: 35, range: FULL },
  fxsend_b: { label: "Effect B", short: "FX B", shape: "step", order: 36, range: FULL },
  fxsend_c: { label: "Effect C", short: "FX C", shape: "step", order: 37, range: FULL },
  front_bypass: { label: "Front bypass", short: "Byp", shape: "flag", order: 38 },
  tempo: { label: "Tempo", short: "Tempo", shape: "step", order: 0, global: true },
  main_volume: { label: "Main volume", short: "Main", shape: "step", order: 1, global: true, range: FULL },
};
const MUTES = ["Off", "No stop", "Release", "Stop"];
const TARGETS = ["Pitch", "Volume", "Pan"];

/**
 * How a kind is drawn and named. The 3DS's extra LFOs take the first LFO's
 * rules under their own name, like "LFO 2 depth" for mod2_depth.
 */
export function kindMeta(kind: string): KindMeta {
  const known = KINDS[kind];
  if (known) {
    return known;
  }

  const lfo = /^mod(\d)_(\w+)$/.exec(kind);
  if (lfo && KINDS[`mod_${lfo[2]}`]) {
    const first = KINDS[`mod_${lfo[2]}`]!;
    return {
      ...first,
      label: `LFO ${lfo[1]} ${first.label.replace(/^Mod /, "").toLowerCase()}`,
      short: `L${lfo[1]}.${first.short.replace(/^M\./, "")}`,
      order: 50 + first.order,
    };
  }
  return { label: kind.replace(/_/g, " "), short: kind.slice(0, 5), shape: "step", order: 90 };
}

/** The value to draw: the played value if known, else the written one. */
export const valueOf = (event: ScoreEvent): number =>
  event.played ?? (typeof event.value === "number" ? event.value : (event.value[0] ?? 0));

/**
 * Format the value using its kind's units. Examples include L12 for pan and D3
 * for a key. Bend values include their sign.
 */
export function formatEventValue(kind: string, value: number): string {
  switch (kind.replace(/^mod\d_/, "mod_")) {
    case "pan":
    case "init_pan":
      return value === 64 ? "C" : value < 64 ? `L${64 - value}` : `R${value - 64}`;
    case "pitch_bend":
    case "transpose":
    case "sweep_pitch":
      return value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0";
    case "mute":
      return MUTES[value] ?? String(value);
    case "mod_type":
      return TARGETS[value] ?? String(value);
    case "porta_sw":
      return value ? "On" : "Off";
    case "porta":
      return keyName(value);
    case "damper":
      return value >= 64 ? `On (${value})` : `Off (${value})`;
    default:
      return String(value);
  }
}

/**
 * An event's value for hints. A value from a random range (_r) or a variable
 * (_v) also shows its written form.
 */
export function describeValue(event: ScoreEvent): string {
  const played = formatEventValue(event.kind, valueOf(event));
  if (typeof event.value === "number") {
    return played;
  }

  if (event.value.length === 2) {
    return randomEventValue(
      formatEventValue(event.kind, event.value[0]!),
      formatEventValue(event.kind, event.value[1]!),
      played,
    );
  }
  return `variable ${event.value[0]}, ${played} this pass`;
}

/** One parameter lane with its events in time order. */
export interface EventStrip {
  kind: string;
  meta: KindMeta;

  /** Indices into the score's events, in time order. */
  events: number[];

  /** low and high are the drawing range. */
  low: number;
  high: number;
  height: number;
}

/**
 * A kind set from one line with one value. That line may run repeatedly, like
 * at a loop start.
 */
export interface EventChip {
  kind: string;
  meta: KindMeta;
  events: number[];
}

/**
 * The controls under one track's lane, or the player's controls under the
 * ruler. Chips sit on top and strips below.
 */
export interface EventStack {
  /** null for the player's stack. */
  track: number | null;
  chips: EventChip[];
  strips: EventStrip[];

  /**
   * stripsTop is where the strips start, below the chips. height is the whole
   * stack's height. Both are in px.
   */
  stripsTop: number;
  height: number;
}

/** Event lanes and stacks derived from the sequence score. */
export interface EventModel {
  events: ScoreEvent[];
  kinds: EventKinds;
  stacks: Map<number, EventStack>;
  global: EventStack | null;

  /** How many notes, marks and events each line produces in the pass. */
  lineRuns: Map<number, number>;
  lineEvents: Map<number, number[]>;
}

export const CHIPS_HEIGHT = 20;
export const STEP_HEIGHT = 24;
export const FLAG_HEIGHT = 19;
export const STACK_PAD = 3;

export function buildEvents(score: SequenceScore): EventModel {
  const events = score.events ?? [];
  const kinds = score.eventKinds ?? {};
  const byTrack = new Map<number | null, Map<string, number[]>>();
  const lineEvents = new Map<number, number[]>();
  events.forEach((event, index) => {
    const key = kindMeta(event.kind).global ? null : event.track;
    let track = byTrack.get(key);
    if (!track) {
      byTrack.set(key, (track = new Map()));
    }
    const list = track.get(event.kind);
    if (list) {
      list.push(index);
    } else {
      track.set(event.kind, [index]);
    }
    const lines = lineEvents.get(event.line);
    if (lines) {
      lines.push(index);
    } else {
      lineEvents.set(event.line, [index]);
    }
  });
  const stacks = new Map<number, EventStack>();
  let global: EventStack | null = null;
  for (const [track, byKind] of byTrack) {
    const chips: EventChip[] = [];
    const strips: EventStrip[] = [];
    for (const kind of [...byKind.keys()].sort((a, b) => kindMeta(a).order - kindMeta(b).order || a.localeCompare(b))) {
      const list = byKind.get(kind)!;
      const meta = kindMeta(kind);
      const first = events[list[0]!]!;
      const once = list.every(
        index =>
          events[index]!.line === first.line &&
          valueOf(events[index]!) === valueOf(first) &&
          typeof events[index]!.value === "number",
      );
      if (once) {
        chips.push({ kind, meta, events: list });
        continue;
      }
      const [low, high] = rangeOf(
        meta,
        list.map(index => events[index]!),
        kinds[kind],
      );
      strips.push({ kind, meta, events: list, low, high, height: meta.shape === "step" ? STEP_HEIGHT : FLAG_HEIGHT });
    }
    const stripsTop = chips.length ? CHIPS_HEIGHT : 0;
    const height = stripsTop + strips.reduce((sum, strip) => sum + strip.height, 0) + STACK_PAD;
    const stack: EventStack = { track, chips, strips, stripsTop, height };
    if (track === null) {
      global = stack;
    } else {
      stacks.set(track, stack);
    }
  }
  const lineRuns = new Map<number, number>();
  const run = (line: number) => lineRuns.set(line, (lineRuns.get(line) ?? 0) + 1);

  // Tempo commands appear as both mark and event. Count them once, as a mark.
  for (const note of score.notes) {
    run(note.line);
  }
  for (const mark of score.marks) {
    if (mark.kind !== "label") {
      run(mark.line);
    }
  }
  for (const event of events) {
    if (event.kind !== "tempo") {
      run(event.line);
    }
  }
  return { events, kinds, stacks, global, lineRuns, lineEvents };
}

/**
 * A strip's drawing range: the kind's fixed range, or the events' span
 * including random ranges.
 *
 * The range gets a minimum width and a little padding. It stays within the
 * kind's limits.
 */
function rangeOf(meta: KindMeta, events: ScoreEvent[], kind: EventKinds[string] | undefined): [number, number] {
  if (meta.range) {
    return meta.range;
  }

  let low = Infinity;
  let high = -Infinity;
  for (const event of events) {
    for (const value of [
      valueOf(event),
      ...(typeof event.value !== "number" && event.value.length === 2 ? event.value : []),
    ]) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  if (meta.center !== undefined) {
    const reach = Math.max(Math.abs(low - meta.center), Math.abs(high - meta.center), 4);
    low = meta.center - reach;
    high = meta.center + reach;
  }
  if (high - low < 8) {
    const middle = (low + high) / 2;
    low = Math.floor(middle - 4);
    high = Math.ceil(middle + 4);
  }
  const pad = Math.max(1, Math.round((high - low) * 0.08));
  low -= pad;
  high += pad;
  if (kind) {
    low = Math.max(kind.min, low);
    high = Math.min(kind.max, high);
  }
  return [low, Math.max(high, low + 1)];
}

/** y offset of a value from the strip's top, with a small inset. */
export function valueY(strip: Pick<EventStrip, "low" | "high" | "height">, value: number): number {
  const inner = strip.height - 7;
  const part = (value - strip.low) / Math.max(1, strip.high - strip.low);
  return 3.5 + inner * (1 - Math.min(1, Math.max(0, part)));
}

/** Inverse of valueY, unrounded. */
export function yValue(strip: Pick<EventStrip, "low" | "high" | "height">, y: number): number {
  const inner = strip.height - 7;
  return strip.low + (1 - (y - 3.5) / inner) * (strip.high - strip.low);
}

/**
 * The event closest to `at` within slack seconds. Ties go to the later one.
 * It's drawn on top.
 */
export function nearestEvent(events: ScoreEvent[], list: number[], at: number, slack: number): number | null {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[list[mid]!]!.at < at - slack) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  let best: number | null = null;
  let distance = Infinity;
  for (let i = lo; i < list.length; i++) {
    const event = events[list[i]!]!;
    if (event.at > at + slack) {
      break;
    }

    const d = Math.abs(event.at - at);
    if (d <= distance) {
      distance = d;
      best = list[i]!;
    }
  }
  return best;
}

/**
 * The value that a strip holds at a time: the value of its last event at or
 * before that time. null before the strip's first event.
 */
export function valueAt(model: EventModel, strip: EventStrip, at: number): number | null {
  let found: number | null = null;
  for (const index of strip.events) {
    const event = model.events[index]!;
    if (event.at > at) {
      break;
    }

    found = valueOf(event);
  }
  return found;
}

/** The instrument label of a track's program, from the score. */
export function programLabel(score: SequenceScore, track: number, program: number): string | null {
  return (
    score.tracks.find(each => each.track === track)?.programs.find(each => each.program === program)?.label ?? null
  );
}
