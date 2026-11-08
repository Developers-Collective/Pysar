import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { AudioInfo, WaveEntry } from "../../shared/details";
import type { Draft, FieldSpec } from "./SoundSettingsFields";
import { EnvelopeGraph } from "./EnvelopeGraph";
import { formatMilliseconds, formatSustain, type Envelope } from "./envelope";
import { envelopeClock, envelopeTimes, levelOf, type EnvelopePartName, type EnvelopeTimes } from "./envelopeLayout";
import { COARSE, SCRUB_PIXELS, scrubSteps, stepped } from "./numberEntry";
import wave from "./WaveView.module.css";
import fields from "./WaveFields.module.css";

// Field rows for the wave inspector's settings (WaveEntryEditor.tsx) and the bank inspector
// (views/BankInspector.tsx), plus the envelope graph and its rows.
//
// A row's number takes arrow keys, ten steps at a time with Shift or Page Up and Down. Dragging
// its label sideways scrubs the value.

export interface RowProps {
  spec: FieldSpec;
  draft: Draft;
  baseline: Draft;
  set(key: string, value: string): void;
  busy: boolean;
  locked?: boolean;
  /** Why the row is locked, when it isn't safe mode */
  lockedHint?: string;
  /** Shown beside the label, like "59%" or "Center" */
  readout?: ReactNode;
  /** At its default or without effect. The row recedes. */
  idle?: boolean;
  /** Show the readout in the warning color, like for louder than full */
  warn?: boolean;
  slider?: Slider;
  /** The envelope part this row edits. The graph highlights it on hover. */
  part?: keyof Envelope;
  /** Reads a field that takes more than numbers, like note names. The field is text then. */
  parse?(text: string): number | null;
  /** Gets the field's text when it loses focus, to tidy what was typed */
  commit?(text: string): void;
  /** Where arrows and scrubbing start while the field is empty, like a mixed one */
  fallback?: number;
}

/** A slider on its own scale, like semitones for pitch. The track fills from the default's mark
    (or fill) to the value. */
export interface Slider {
  min: number;
  max: number;
  /** Field value to scale position */
  at(value: number): number;
  /** Scale position to field value */
  value(place: number): string;
  /** The default's position, marked on the track. The fill starts here unless fill is set. */
  mark: number;
  fill?: number;
}

const LOCKED = "Safe mode keeps this for the game, which reads it. Turn safe mode off to change it.";

/** Locks entry fields the file doesn't store. Older Wii files store less and the game plays the
    defaults instead. */
export function entryLock(entry: WaveEntry, key: string): Pick<RowProps, "locked" | "lockedHint"> {
  const name = key.replace(/^entry\./, "") as WaveEntry["stored"][number];
  // No stored list from the host means everything is stored.
  return entry.stored?.includes(name) ?? true ? {} : { locked: true, lockedHint: entry.unstored ?? "The file doesn't store this." };
}

/** Whether a field's number is one it takes: in range, and whole for whole-number fields */
export function inRange(value: number | null, { min = 0, max = 127, kind }: FieldSpec): boolean {
  return value !== null && value >= min && value <= max && (kind !== "int" || Number.isInteger(value));
}

export function numberOf(draft: Draft, key: string): number | null {
  const text = String(draft[key] ?? "").trim();
  const value = Number(text);
  return text && Number.isFinite(value) ? value : null;
}

/** CSS position along the slider track. The thumb's center stays half a thumb from the ends. */
const along = (part: number) => `calc(6px + (100% - 12px) * ${Math.min(1, Math.max(0, part))})`;

export function Row({ spec, draft, baseline, set, busy, locked, lockedHint, readout, idle, warn, slider, part, parse, commit, fallback }: RowProps) {
  const { min = 0, max = 127 } = spec;
  const text = String(draft[spec.key] ?? "");
  const value = parse ? parse(text) : numberOf(draft, spec.key);
  const changed = text !== baseline[spec.key];
  const hint = locked ? `${spec.hint ? `${spec.hint}\n\n` : ""}${lockedHint ?? LOCKED}` : spec.hint;
  const still = busy || locked;
  const start = value ?? fallback ?? min;
  const scrub = useRef<{ pointer: number; x: number; from: number } | null>(null);

  function nudge(event: KeyboardEvent<HTMLInputElement>) {
    const up = event.key === "ArrowUp" || event.key === "PageUp";
    if (!up && event.key !== "ArrowDown" && event.key !== "PageDown") return;
    const coarse = event.shiftKey || event.key.startsWith("Page");
    // Number fields step by one themselves
    if (!coarse && !parse && value !== null) return;
    event.preventDefault();
    set(spec.key, stepped(start, (up ? 1 : -1) * (coarse ? COARSE : 1), spec));
  }
  function grab(event: PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0 || still) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrub.current = { pointer: event.pointerId, x: event.clientX, from: start };
  }
  function drag(event: PointerEvent<HTMLSpanElement>) {
    const held = scrub.current;
    if (!held || held.pointer !== event.pointerId) return;
    const dx = event.clientX - held.x;
    if (Math.abs(dx) < SCRUB_PIXELS) return;
    const next = stepped(held.from, scrubSteps(dx, event.shiftKey), spec);
    if (next !== text) set(spec.key, next);
  }
  const letGo = () => { scrub.current = null; };

  let rail: ReactNode = null;
  if (slider) {
    const span = slider.max - slider.min;
    const share = (place: number) => span > 0 ? (Math.min(slider.max, Math.max(slider.min, place)) - slider.min) / span : 0;
    const place = value === null ? slider.mark : Math.min(slider.max, Math.max(slider.min, slider.at(value)));
    const from = share(slider.fill ?? slider.mark), to = share(place);
    const style = { "--mark": along(share(slider.mark)), "--low": along(Math.min(from, to)), "--high": along(Math.max(from, to)) } as CSSProperties;
    // Not in the tab order, like the shared fields' sliders. Keyboard users have the number.
    rail = <div className={wave.rail} style={style}>
      <input type="range" aria-label={`${spec.label} slider`} tabIndex={-1} min={slider.min} max={slider.max} step="any" value={place}
        disabled={still} onChange={event => set(spec.key, slider.value(Number(event.target.value)))} />
    </div>;
  }
  return <div className={wave.row} data-idle={idle || undefined} data-changed={changed || undefined} data-locked={locked || undefined} data-part={part} title={hint}>
    <label className={wave.head}>
      <span className={`${wave.label} ${still ? "" : fields.scrub}`} onPointerDown={grab} onPointerMove={drag} onPointerUp={letGo}
        onPointerCancel={letGo} onLostPointerCapture={letGo}>{spec.label}</span>
      {readout !== undefined && <span className={wave.readout} data-warn={warn || undefined}>{readout}</span>}
      {/* Boxed to escape the shared fields' layout rules (StreamView.module.css) */}
      <span className={wave.box}>
        {parse
          ? <input type="text" aria-label={spec.label} value={text} disabled={still} spellCheck={false} autoComplete="off"
            aria-invalid={text.trim() !== "" && value === null || undefined}
            onChange={event => set(spec.key, event.target.value)} onKeyDown={nudge} onBlur={() => commit?.(text)} />
          : <input type="number" aria-label={spec.label} min={min} max={max} step={spec.step ?? (spec.kind === "float" ? 0.01 : 1)} value={text}
            aria-invalid={text.trim() !== "" && !inRange(value, spec) || undefined}
            disabled={still} onChange={event => set(spec.key, event.target.value)} onKeyDown={nudge} onBlur={() => commit?.(text)} />}
      </span>
    </label>
    {rail}
  </div>;
}

// In the order the note goes through them.
const PARTS = ["attack", "hold", "decay", "sustain", "release"] as const;

/** An envelope row's readout. note and hint explain a cut by the wave's end. quiet marks a part
    that can't be heard. */
interface Readout { text: string; note?: string; hint?: string; quiet?: boolean }

/** Like "\u221247 dB" */
const decibels = (level: number) => `\u2212${Math.round(-level / 10)}\u00a0dB`;

/** Milliseconds a non-looping wave plays at pitch. The note and sound end with it. null for a
    looping wave (it sustains until the game stops it) or one that can't be read. */
function oneShotMilliseconds(audio: AudioInfo | null | undefined, pitch: number): number | null {
  if (!audio || audio.loop || !(audio.duration > 0) || !(pitch > 0)) return null;
  return audio.duration * 1000 / pitch;
}

export interface EnvelopeRowsProps {
  specs: FieldSpec[];
  draft: Draft;
  baseline: Draft;
  set(key: string, value: string): void;
  busy: boolean;
  /** Values of fields left empty, like mixed ones */
  defaults: Envelope;
  entry?: WaveEntry;
  audio?: AudioInfo | null;
  /** The console, for its envelope clock (envelopeLayout.ts) */
  platform?: string;
  /** When the wave ends in ms, null when it loops. Taken from audio and the entry's pitch when left out. */
  end?: number | null;
  /** Each picked region's envelope when several are edited together */
  variants?: readonly Envelope[];
  /** Parts locked for another reason, with that reason */
  locks?: Partial<Record<keyof Envelope, string>>;
}

/** The envelope graph and one row per part (time, or level for the sustain).

    With a full sustain, hold and decay have no effect and their rows say so. A non-looping
    wave ends the sound when it ends. The graph stops there and the rows say what got cut.
    Fields the file doesn't store are locked, and so are parts in locks. A field left empty for picked regions that differ
    reads "Mixed". */
export function EnvelopeRows({ specs, draft, baseline, set, busy, defaults, entry, audio, platform, end: given, variants, locks }: EnvelopeRowsProps) {
  const typed = (name: keyof Envelope) => {
    const value = numberOf(draft, `entry.${name}`);
    return value !== null && value >= 0 && value <= 127 ? Math.round(value) : null;
  };
  // Draw from the fields, falling back to defaults for empty ones
  const envelope = Object.fromEntries(PARTS.map(name => [name, typed(name) ?? defaults[name]])) as unknown as Envelope;
  const clock = envelopeClock(platform);
  const times = envelopeTimes(envelope, clock);
  const pitch = numberOf(draft, "entry.pitch");
  const end = given !== undefined ? given : oneShotMilliseconds(audio, pitch !== null && pitch > 0 ? pitch : entry?.defaults.pitch ?? 1);
  const readouts = envelopeReadouts(envelope, times, end);
  const mixed = new Set(PARTS.filter(name => baseline[`entry.${name}`] === "" && draft[`entry.${name}`] === ""));
  const said = (name: keyof Envelope) => mixed.has(name) ? "mixed" : readouts[name].text + (readouts[name].note ? `, ${readouts[name].note}` : "");
  const label = `Envelope: attack ${said("attack")}, sustain ${said("sustain")}, release ${said("release")}`
    + (end === null ? "" : `. The wave ends after ${formatMilliseconds(end)}`);
  const editable = new Set(PARTS.filter(name => {
    const spec = specs.find(each => each.key === `entry.${name}`);
    return spec && !(entry && entryLock(entry, spec.key).locked) && !locks?.[name];
  }));
  // Other regions' envelopes as the draft would leave them
  const others = mixed.size && variants ? variants.map(each => Object.fromEntries(PARTS.map(name => [name, typed(name) ?? each[name]])) as unknown as Envelope)
    : undefined;

  return <div className={wave.envelope}>
    <EnvelopeGraph envelope={envelope} clock={clock} end={end} variants={others} editable={editable} mixed={mixed} disabled={busy} label={label}
      onChange={(part: EnvelopePartName, value) => set(`entry.${part}`, String(value))}
      onReset={part => set(`entry.${part}`, String(baseline[`entry.${part}`] ?? ""))} />
    {PARTS.map(name => {
      const spec = specs.find(each => each.key === `entry.${name}`);
      if (!spec) return null;
      const readout = readouts[name];
      const quiet = !mixed.has(name) && (readout.quiet || (times.full && (name === "hold" || name === "decay")) || envelope[name] === defaults[name]);
      return <Row key={name} spec={spec} draft={draft} baseline={baseline} set={set} busy={busy} part={name} fallback={defaults[name]}
        {...(entry ? entryLock(entry, spec.key) : {})}
        {...(locks?.[name] ? { locked: true, lockedHint: locks[name] } : {})}
        readout={mixed.has(name) ? "Mixed"
          : <span title={readout.hint}>{readout.text}{readout.note && <span className={wave.cut}>{` · ${readout.note}`}</span>}</span>}
        idle={quiet} />;
    })}
  </div>;
}

/** Readouts for each envelope row. end is when the wave ends in ms, or null if it loops. */
function envelopeReadouts(envelope: Envelope, times: EnvelopeTimes, end: number | null): Record<keyof Envelope, Readout> {
  const { full, attack, hold, decay, release } = times;
  const ends = end === null ? "" : `The wave ends after ${formatMilliseconds(end)}`;
  /** A timed part starting at from, and what the wave's end cuts of it */
  const timed = (from: number, ms: number, what: string): Readout => {
    const text = formatMilliseconds(ms);
    if (end === null || ms < 0.5 || from + ms <= end) return { text };
    if (from >= end) return { text: "Cut by the wave's end", hint: `${ends}, before the ${what} starts: it isn't heard.`, quiet: true };
    return { text, note: "cut short", hint: `${ends}, during the ${what}.` };
  };

  const settle = attack + hold + decay;
  const sustain = formatSustain(envelope.sustain);
  const attackRead = timed(0, attack, "attack");
  if (attackRead.note && end !== null) {
    attackRead.hint = `${ends}, when the attack has only reached ${decibels(levelOf(times, end))}: the note never gets to full volume.`;
  }
  return {
    attack: attackRead,
    hold: full ? { text: "No effect" } : hold === 0 ? { text: "None" } : timed(attack, hold, "hold"),
    decay: full ? { text: "No effect" } : timed(attack + hold, decay, "decay"),
    sustain: end !== null && settle > end
      ? { text: "Not reached", hint: `${ends}, before the note gets to its sustain${full ? "" : ` of ${sustain}`}.`, quiet: true }
      : { text: full ? "Full" : sustain },
    release: end !== null && release >= 0.5
      ? { text: formatMilliseconds(release), note: "if stopped",
        hint: `Heard only if the game stops the sound before its wave ends, after ${formatMilliseconds(end)}. Otherwise the sound stops with the wave.` }
      : { text: formatMilliseconds(release) },
  };
}
