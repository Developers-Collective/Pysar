import type { AudioInfo, WaveEntry } from "../../../../shared/details";
import {
  attackCutHint,
  CUT_BY_END,
  cutBeforeHint,
  cutDuringHint,
  envelopeLabel,
  releaseIfStoppedHint,
  sustainUnreachedHint,
} from "../fieldWords";
import type { Draft, FieldSpec } from "../soundSettingsModel";
import { EnvelopeGraph } from "./EnvelopeGraph";
import { type Envelope, formatMilliseconds, formatSustain } from "./envelope";
import { type EnvelopePartName, type EnvelopeTimes, envelopeClock, envelopeTimes, levelOf } from "./envelopeLayout";
import { entryLock, numberOf, Row } from "./WaveFields";
import wave from "./WaveView.module.css";

// The envelope's parts, in the order the note goes through them.
export const PARTS = ["attack", "hold", "decay", "sustain", "release"] as const;

/**
 * An envelope row's readout, like "46 ms". note adds a few words like
 * "cut short" or "if stopped", and hint explains them in the tooltip. quiet
 * marks a part that can't be heard.
 */
export interface Readout {
  text: string;
  note?: string;
  hint?: string;
  quiet?: boolean;
}

/** Format a level in 0.1 dB steps using a minus sign and the dB suffix. */
export const decibels = (level: number) => `\u2212${Math.round(-level / 10)}\u00a0dB`;

/**
 * How many ms a non-looping wave plays at pitch. The note and the sound end
 * with the wave. Returns null for a looping wave (it sustains until the game
 * stops it) or for audio that can't be read.
 */
export function oneShotMilliseconds(audio: AudioInfo | null | undefined, pitch: number): number | null {
  if (!audio || audio.loop || !(audio.duration > 0) || !(pitch > 0)) {
    return null;
  }

  return (audio.duration * 1000) / pitch;
}

/** Envelope values and edit controls shared with the graph. */
export interface EnvelopeRowsProps {
  specs: FieldSpec[];
  draft: Draft;
  baseline: Draft;
  set(key: string, value: string): void;
  busy: boolean;

  /** Values used for empty fields, including fields with mixed values. */
  defaults: Envelope;
  entry?: WaveEntry;
  audio?: AudioInfo | null;

  /** Console whose envelope clock determines displayed times. */
  platform?: string;

  /**
   * When the wave ends in ms, null when it loops. Taken from audio and the
   * entry's pitch when left out.
   */
  end?: number | null;

  /** Each selected region's envelope when editing several together. */
  variants?: readonly Envelope[];

  /** Additional locks by envelope part, with the explanation for each lock. */
  locks?: Partial<Record<keyof Envelope, string>>;
}

/**
 * The envelope graph and one row per part (time, or level for the sustain).
 *
 * With a full sustain, hold and decay have no effect and their rows say so. A
 * non-looping wave ends the sound when it ends. The graph stops there and the
 * rows say what got cut. Fields the file doesn't store are locked, and so are
 * parts in locks. A field left empty for picked regions that differ reads
 * "Mixed".
 */
export function EnvelopeRows({
  specs,
  draft,
  baseline,
  set,
  busy,
  defaults,
  entry,
  audio,
  platform,
  end: given,
  variants,
  locks,
}: EnvelopeRowsProps) {
  const typed = (name: keyof Envelope) => {
    const value = numberOf(draft, `entry.${name}`);
    return value !== null && value >= 0 && value <= 127 ? Math.round(value) : null;
  };

  // Draw from the fields, falling back to defaults for empty ones.
  const envelope = Object.fromEntries(PARTS.map(name => [name, typed(name) ?? defaults[name]])) as unknown as Envelope;
  const clock = envelopeClock(platform);
  const times = envelopeTimes(envelope, clock);
  const pitch = numberOf(draft, "entry.pitch");
  const end =
    given !== undefined
      ? given
      : oneShotMilliseconds(audio, pitch !== null && pitch > 0 ? pitch : (entry?.defaults.pitch ?? 1));
  const readouts = envelopeReadouts(envelope, times, end);
  const mixed = new Set(PARTS.filter(name => baseline[`entry.${name}`] === "" && draft[`entry.${name}`] === ""));
  const said = (name: keyof Envelope) =>
    mixed.has(name) ? "mixed" : readouts[name].text + (readouts[name].note ? `, ${readouts[name].note}` : "");
  const label = envelopeLabel(
    said("attack"),
    said("sustain"),
    said("release"),
    end === null ? null : formatMilliseconds(end),
  );
  const editable = new Set(
    PARTS.filter(name => {
      const spec = specs.find(each => each.key === `entry.${name}`);
      return spec && !(entry && entryLock(entry, spec.key).locked) && !locks?.[name];
    }),
  );

  // Other regions' envelopes as the draft would leave them.
  const others =
    mixed.size && variants
      ? variants.map(
          each => Object.fromEntries(PARTS.map(name => [name, typed(name) ?? each[name]])) as unknown as Envelope,
        )
      : undefined;

  return (
    <div className={wave.envelope}>
      <EnvelopeGraph
        envelope={envelope}
        clock={clock}
        end={end}
        variants={others}
        editable={editable}
        mixed={mixed}
        disabled={busy}
        label={label}
        onChange={(part: EnvelopePartName, value) => set(`entry.${part}`, String(value))}
        onReset={part => set(`entry.${part}`, String(baseline[`entry.${part}`] ?? ""))}
      />
      {PARTS.map(name => {
        const spec = specs.find(each => each.key === `entry.${name}`);
        if (!spec) {
          return null;
        }

        const readout = readouts[name];
        const quiet =
          !mixed.has(name) &&
          (readout.quiet || (times.full && (name === "hold" || name === "decay")) || envelope[name] === defaults[name]);
        return (
          <Row
            key={name}
            spec={spec}
            draft={draft}
            baseline={baseline}
            set={set}
            busy={busy}
            part={name}
            fallback={defaults[name]}
            {...(entry ? entryLock(entry, spec.key) : {})}
            {...(locks?.[name] ? { locked: true, lockedHint: locks[name] } : {})}
            readout={
              mixed.has(name) ? (
                "Mixed"
              ) : (
                <span title={readout.hint}>
                  {readout.text}
                  {readout.note && <span className={wave.cut}>{` (${readout.note})`}</span>}
                </span>
              )
            }
            idle={quiet}
          />
        );
      })}
    </div>
  );
}

/**
 * Readouts for each envelope row. end is when the wave ends in ms, or null if
 * it loops.
 */
export function envelopeReadouts(
  envelope: Envelope,
  times: EnvelopeTimes,
  end: number | null,
): Record<keyof Envelope, Readout> {
  const { full, attack, hold, decay, release } = times;
  const ends = end === null ? "" : formatMilliseconds(end);

  /**
   * The readout of a part that starts at from and lasts ms. what names the
   * part in the hint, like "attack".
   */
  const timed = (from: number, ms: number, what: string): Readout => {
    const text = formatMilliseconds(ms);
    if (end === null || ms < 0.5 || from + ms <= end) {
      return { text };
    }

    if (from >= end) {
      return { text: CUT_BY_END, hint: cutBeforeHint(ends, what), quiet: true };
    }

    return { text, note: "cut short", hint: cutDuringHint(ends, what) };
  };

  const settle = attack + hold + decay;
  const sustain = formatSustain(envelope.sustain);
  const attackRead = timed(0, attack, "attack");
  if (attackRead.note && end !== null) {
    attackRead.hint = attackCutHint(ends, decibels(levelOf(times, end)));
  }
  return {
    attack: attackRead,
    hold: full ? { text: "No effect" } : hold === 0 ? { text: "None" } : timed(attack, hold, "hold"),
    decay: full ? { text: "No effect" } : timed(attack + hold, decay, "decay"),
    sustain:
      end !== null && settle > end
        ? { text: "Not reached", hint: sustainUnreachedHint(ends, full ? null : sustain), quiet: true }
        : { text: full ? "Full" : sustain },
    release:
      end !== null && release >= 0.5
        ? {
            text: formatMilliseconds(release),
            note: "if stopped",
            hint: releaseIfStoppedHint(formatMilliseconds(end)),
          }
        : { text: formatMilliseconds(release) },
  };
}
