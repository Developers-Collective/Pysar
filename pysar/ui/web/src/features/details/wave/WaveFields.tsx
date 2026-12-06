// Numeric field rows shared by wave sound settings and bank regions. Envelope
// controls use the same validation and slider behavior.
//
// A row's number takes arrow keys, ten steps at a time with Shift or Page Up
// and Down. Dragging its label sideways scrubs the value.

import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useRef } from "react";
import type { WaveEntry } from "../../../../shared/details";
import { NOT_STORED, sliderLabel } from "../fieldWords";
import { COARSE, SCRUB_PIXELS, scrubSteps, stepped } from "../numberEntry";
import type { Draft, FieldSpec } from "../soundSettingsModel";
import { type Envelope } from "./envelope";
import fields from "./WaveFields.module.css";
import wave from "./WaveView.module.css";

/** One field row: its setting, the draft and how the row shows and locks. */
export interface RowProps {
  spec: FieldSpec;
  draft: Draft;
  baseline: Draft;
  set(key: string, value: string): void;
  busy: boolean;
  locked?: boolean;

  /** Why the row is locked, like a setting the archive doesn't store. */
  lockedHint?: string;

  /** Value description beside the label, like "59%" or "Center". */
  readout?: ReactNode;

  /** At its default or without effect. The row recedes. */
  idle?: boolean;

  /** Use warning color for the readout, such as volume above full. */
  warn?: boolean;
  slider?: Slider;

  /** The envelope part this row edits. The graph highlights it on hover. */
  part?: keyof Envelope;

  /**
   * Reads a field that takes more than numbers, like note names. The field is
   * text then.
   */
  parse?(text: string): number | null;

  /** Receive the text on blur so the caller can normalize its formatting. */
  commit?(text: string): void;

  /** Starting value for arrows and scrubbing when the field is empty. */
  fallback?: number;
}

/**
 * A slider on its own scale, like semitones for pitch. The track fills from the
 * default's mark (or fill) to the value.
 */
export interface Slider {
  min: number;
  max: number;

  /** Convert a field value to the slider's scale. */
  at(value: number): number;

  /** Convert a slider position to field text. */
  value(place: number): string;

  /**
   * The default's position, marked on the track. The fill starts here unless
   * fill is set.
   */
  mark: number;
  fill?: number;
}

/**
 * The lock of an entry field that the file doesn't store, or {} when the file
 * stores it. Older Wii files store less, and the game plays the defaults.
 */
export function entryLock(entry: WaveEntry, key: string): Pick<RowProps, "locked" | "lockedHint"> {
  const name = key.replace(/^entry\./, "") as WaveEntry["stored"][number];

  // No stored list from the host means everything is stored.
  return (entry.stored?.includes(name) ?? true) ? {} : { locked: true, lockedHint: entry.unstored ?? NOT_STORED };
}

/**
 * Check whether a number is within the field's range and is an integer when
 * the field requires one. null is invalid.
 */
export function inRange(value: number | null, { min = 0, max = 127, kind }: FieldSpec): boolean {
  return value !== null && value >= min && value <= max && (kind !== "int" || Number.isInteger(value));
}

export function numberOf(draft: Draft, key: string): number | null {
  const text = String(draft[key] ?? "").trim();
  const value = Number(text);
  return text && Number.isFinite(value) ? value : null;
}

/**
 * CSS position along the slider track. The thumb's center stays half a thumb
 * from the ends.
 */
const along = (part: number) => `calc(6px + (100% - 12px) * ${Math.min(1, Math.max(0, part))})`;

/**
 * An end of the slider's colored fill. A fill that starts or ends at an end
 * of the range runs to the track's edge. Placed at the thumb's center, it
 * would leave half a thumb of gray track there.
 */
const fillEdge = (part: number) => (part <= 0 ? "0%" : part >= 1 ? "100%" : along(part));

interface WaveFieldScrub {
  pointer: number;
  x: number;
  from: number;
}

/**
 * A field row in Details: the label, a readout, a number field and an
 * optional slider. Dragging the label sideways scrubs the value.
 */
export function Row({
  spec,
  draft,
  baseline,
  set,
  busy,
  locked,
  lockedHint,
  readout,
  idle,
  warn,
  slider,
  part,
  parse,
  commit,
  fallback,
}: RowProps) {
  const { min = 0, max = 127 } = spec;
  const text = String(draft[spec.key] ?? "");
  const value = parse ? parse(text) : numberOf(draft, spec.key);
  const changed = text !== baseline[spec.key];
  const hint = locked && lockedHint ? `${spec.hint ? `${spec.hint}\n\n` : ""}${lockedHint}` : spec.hint;
  const still = busy || locked;
  const start = value ?? fallback ?? min;
  const scrub = useRef<WaveFieldScrub | null>(null);

  function nudge(event: KeyboardEvent<HTMLInputElement>) {
    const up = event.key === "ArrowUp" || event.key === "PageUp";
    if (!up && event.key !== "ArrowDown" && event.key !== "PageDown") {
      return;
    }

    const coarse = event.shiftKey || event.key.startsWith("Page");

    // Number fields step by one themselves.
    if (!coarse && !parse && value !== null) {
      return;
    }

    event.preventDefault();
    set(spec.key, stepped(start, (up ? 1 : -1) * (coarse ? COARSE : 1), spec));
  }
  function grab(event: PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0 || still) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrub.current = { pointer: event.pointerId, x: event.clientX, from: start };
  }
  function drag(event: PointerEvent<HTMLSpanElement>) {
    const held = scrub.current;
    if (!held || held.pointer !== event.pointerId) {
      return;
    }

    const dx = event.clientX - held.x;
    if (Math.abs(dx) < SCRUB_PIXELS) {
      return;
    }

    const next = stepped(held.from, scrubSteps(dx, event.shiftKey), spec);
    if (next !== text) {
      set(spec.key, next);
    }
  }
  const letGo = () => {
    scrub.current = null;
  };

  let rail: ReactNode = null;
  if (slider) {
    const span = slider.max - slider.min;
    const share = (place: number) =>
      span > 0 ? (Math.min(slider.max, Math.max(slider.min, place)) - slider.min) / span : 0;
    const place = value === null ? slider.mark : Math.min(slider.max, Math.max(slider.min, slider.at(value)));
    const from = share(slider.fill ?? slider.mark);
    const to = share(place);
    const style = {
      "--mark": along(share(slider.mark)),
      "--low": fillEdge(Math.min(from, to)),
      "--high": fillEdge(Math.max(from, to)),
    } as CSSProperties;

    // Not in the tab order, like the shared fields' sliders. Keyboard users
    // have the number.
    rail = (
      <div className={wave.rail} style={style}>
        <input
          type="range"
          aria-label={sliderLabel(spec.label)}
          tabIndex={-1}
          min={slider.min}
          max={slider.max}
          step="any"
          value={place}
          disabled={still}
          onChange={event => set(spec.key, slider.value(Number(event.target.value)))}
        />
      </div>
    );
  }
  return (
    <div
      className={wave.row}
      data-idle={idle || undefined}
      data-changed={changed || undefined}
      data-locked={locked || undefined}
      data-part={part}
      title={hint}
    >
      <label className={wave.head}>
        <span
          className={`${wave.label} ${still ? "" : fields.scrub}`}
          onPointerDown={grab}
          onPointerMove={drag}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          onLostPointerCapture={letGo}
        >
          {spec.label}
        </span>
        {readout !== undefined && (
          <span className={wave.readout} data-warn={warn || undefined}>
            {readout}
          </span>
        )}
        {/* The wrapper avoids shared field layout rules. */}
        <span className={wave.box}>
          {parse ? (
            <input
              type="text"
              aria-label={spec.label}
              value={text}
              disabled={still}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={(text.trim() !== "" && value === null) || undefined}
              onChange={event => set(spec.key, event.target.value)}
              onKeyDown={nudge}
              onBlur={() => commit?.(text)}
            />
          ) : (
            <input
              type="number"
              aria-label={spec.label}
              min={min}
              max={max}
              step={spec.step ?? (spec.kind === "float" ? 0.01 : 1)}
              value={text}
              aria-invalid={(text.trim() !== "" && !inRange(value, spec)) || undefined}
              disabled={still}
              onChange={event => set(spec.key, event.target.value)}
              onKeyDown={nudge}
              onBlur={() => commit?.(text)}
            />
          )}
        </span>
      </label>
      {rail}
    </div>
  );
}
