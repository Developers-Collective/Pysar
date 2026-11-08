import { useMemo } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { WaveDetails } from "../../shared/details";
import type { SoundPlayer } from "./SoundPlayer";
import { CheckField, FormActions, MoreSoundFields, flatten, has, soundSpecs, useSettingsForm, type Draft, type FieldSpec } from "./SoundSettingsFields";
import { EnvelopeRows, Row, entryLock, numberOf, type RowProps } from "./WaveFields";
import { formatPlaybackTime as time } from "./playerTime";
import styles from "./StreamInspector.module.css";
import view from "./StreamView.module.css";
import wave from "./WaveView.module.css";

// Settings form for a wave sound and the note its wave sound data entry plays. Volume, pitch and
// pan come first. Then the envelope and player, with rarely used fields folded below. The whole
// form applies as one edit.

const FULL = 127;
const MIDDLE = 64;
// The sound library's default priority.
const DEFAULT_PRIORITY = 64;
// Pitch slider range each way, in semitones.
const OCTAVE = 12;

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const keyName = (key: number) => Number.isInteger(key) && key >= 0 && key <= 127 ? `${NOTES[key % 12]}${Math.floor(key / 12) - 1}` : "";

// Note settings. Same fields on every platform but the defaults differ.
const NOTE: FieldSpec[] = [
  { key: "entry.pitch", label: "Pitch", kind: "float", min: 0.001, max: 16, step: 0.01,
    hint: "How fast the wave plays, as a share of its own speed: 2 is an octave higher and twice as fast, 0.5 an octave lower and half as fast. "
      + "The slider goes an octave down or up in semitones." },
  { key: "entry.pan", label: "Pan", kind: "int", hint: "Where the note is heard: 0 is full left, 64 the middle, 127 full right." },
  { key: "entry.surroundPan", label: "Surround pan", kind: "int", hint: "How far back the note is heard with surround sound: 0 is the front, 127 the back." },
  { key: "entry.originalKey", label: "Original key", kind: "int", hint: "The key at which the wave plays at its own pitch, which the note stores." },
  { key: "entry.volume", label: "Note volume", kind: "int", max: 255, hint: "The volume the note stores, 127 full, on top of the sound's." },
];
const ENVELOPE: FieldSpec[] = [
  { key: "entry.attack", label: "Attack", kind: "int", hint: "How fast the note rises to full volume: 127 at once, lower values take longer." },
  { key: "entry.hold", label: "Hold", kind: "int", hint: "How long the note stays at full volume before it decays." },
  { key: "entry.decay", label: "Decay", kind: "int", hint: "How fast the note falls from full volume to the sustain: 127 at once." },
  { key: "entry.sustain", label: "Sustain", kind: "int", hint: "The level the note holds while the sound plays: 127 is full volume." },
  { key: "entry.release", label: "Release", kind: "int", hint: "How fast the note fades out once the game stops the sound: 127 at once." },
];
// Common settings that MoreSoundFields shows in its folded sections.
const FOLDED = /^(panMode|panCurve|remoteFilter|frontBypass|actorPlayerId|sound3d\.|userParams\.)/;
// Settings only wave sounds have.
const OWN: FieldSpec[] = [
  { key: "channelPriority", label: "Channel priority", kind: "int",
    hint: "Which notes keep playing when the console runs out of voices: the higher, the likelier. 64 is the default." },
  { key: "releasePriorityFix", label: "Keep priority while fading out", kind: "bool",
    hint: "The note keeps its channel priority during its release, rather than dropping to the lowest, so other notes don't cut it off." },
];

/** Shows a stored float like 0.8999999761581421 as the intended 0.9. An untouched field isn't
    sent back, so the stored value survives. */
const tidy = (value: string) => String(Number(Number(value).toPrecision(6)));

export function WaveEntryEditor({ archive, details, player, onEdited }: {
  archive: ArchiveDocument; details: WaveDetails; player: SoundPlayer; onEdited(details: WaveDetails): void;
}) {
  const entry = details.entry.settings;
  const defaults = details.entry.defaults;
  const specs = useMemo(() => [
    ...soundSpecs(details.settings, details.limits),
    ...OWN.filter(spec => has(details.settings, spec.key)),
    ...(entry ? [...NOTE, ...ENVELOPE] : []),
  ], [details, entry]);
  const baseline = useMemo(() => {
    const flat = flatten({ ...details.settings, ...(entry ? { entry } : {}) });
    for (const key of ["entry.pitch", "sound3d.decayRatio"]) if (typeof flat[key] === "string") flat[key] = tidy(flat[key]);
    return flat;
  }, [details, entry]);
  const form = useSettingsForm({ archive, details, specs, baseline, player, onEdited,
    send: patch => window.desktop.editWaveEntry(archive.id, details.soundId, patch) });
  const { draft, set, busy } = form;
  const spec = (key: string) => specs.find(each => each.key === key);
  const value = (key: string) => numberOf(draft, key);
  const row = (key: string, props: Omit<RowProps, "spec" | "draft" | "baseline" | "set" | "busy"> = {}) => {
    const found = spec(key);
    // Fields the entry's file doesn't store are locked at what the game plays.
    return found && <Row key={key} spec={found} draft={draft} baseline={baseline} set={set} busy={busy}
      {...(key.startsWith("entry.") ? entryLock(details.entry, key) : {})} {...props} />;
  };
  // Priorities rank rather than get tried by ear, so no slider.
  const priority = (key: string) => row(key, { idle: value(key) === DEFAULT_PRIORITY });
  const volume = value("volume");
  const pitch = value("entry.pitch");
  const pan = value("entry.pan");
  const surround = value("entry.surroundPan");
  const key = value("entry.originalKey");
  const noteVolume = value("entry.volume");
  const audio = details.audio;
  const releaseFix = spec("releasePriorityFix");
  const playerSpec = spec("playerId");

  return <form id={form.id} className={view.settings} aria-label="Edit wave sound" noValidate
    onSubmit={event => { event.preventDefault(); void form.apply(); }}>
    <section className={view.section}>
      <h4 className={view.heading} title="The volume is the sound's; the pitch and the pan are its note's, in the wave sound data, like the envelope">Sound</h4>
      {row("volume", {
        readout: volume === null ? "" : volume === 0 ? "Silent" : `${Math.round(volume / FULL * 100)}%`,
        warn: volume !== null && volume > FULL,
        slider: { min: 0, max: 255, at: number => number, value: place => String(Math.round(place)), mark: FULL, fill: 0 },
      })}
      {entry ? <>
        {row("entry.pitch", {
          readout: pitch === null || pitch <= 0 ? "" : <PitchMeaning pitch={pitch} duration={audio?.duration ?? null} />,
          idle: pitch !== null && Math.abs(semitones(pitch)) < 0.005,
          slider: { min: -OCTAVE, max: OCTAVE, at: number => number > 0 ? semitones(number) : -OCTAVE, mark: 0,
            // Dragging snaps to semitones. Ratios in between can be typed.
            value: place => tidy(String(2 ** (Math.round(place) / OCTAVE))) },
        })}
        {row("entry.pan", {
          readout: pan === null ? "" : panned(pan),
          idle: pan === defaults.pan,
          slider: { min: 0, max: 127, at: number => number, value: place => String(Math.round(place)), mark: MIDDLE },
        })}
      </> : <p className={wave.problem} role="alert">
        The note can't be read: {details.entry.error ?? "its entry is missing."}</p>}
    </section>

    {entry && <section className={view.section}>
      <h4 className={view.heading} title="How the note's volume goes over time, from 0 to 127 each; the times are the sound library's">Envelope</h4>
      <EnvelopeRows specs={specs} draft={draft} baseline={baseline} set={set} busy={busy} defaults={defaults} entry={details.entry} audio={audio}
        platform={details.platform} />
    </section>}

    {(playerSpec || spec("playerPriority") || spec("channelPriority") || releaseFix) && <section className={view.section}>
      <h4 className={view.heading}><b className={`${wave.title} ${draft.playerId !== baseline.playerId ? wave.changed : ""}`}>Player</b></h4>
      {playerSpec && <PlayerChoice draft={draft} set={set} busy={busy} players={details.players} />}
      {priority("playerPriority")}
      {priority("channelPriority")}
      {releaseFix && <div className={wave.check}><CheckField spec={releaseFix} draft={draft} set={set} busy={busy} /></div>}
    </section>}

    {(entry || specs.some(each => FOLDED.test(each.key))) && <section className={`${view.section} ${wave.more}`}>
      {entry && <details className={styles.advanced}>
        <summary className={changed(draft, baseline, ["entry.surroundPan", "entry.originalKey", "entry.volume"]) ? wave.changed : undefined}>Note</summary>
        {row("entry.surroundPan", { readout: surround === null ? "" : surround === 0 ? "Front" : surround >= 127 ? "Back" : `${Math.round(surround / 127 * 100)}% back`,
          idle: surround === defaults.surroundPan })}
        {row("entry.originalKey", { readout: key === null ? "" : keyName(key), idle: key === defaults.originalKey })}
        {row("entry.volume", { readout: noteVolume === null ? "" : `${Math.round(noteVolume / FULL * 100)}%`, warn: noteVolume !== null && noteVolume > FULL,
          idle: noteVolume === defaults.volume })}
      </details>}
      <MoreSoundFields specs={specs} draft={draft} set={set} busy={busy} locked={details.protected} />
    </section>}
    <FormActions form={form} kind="wave" discard={{ archive, soundId: details.soundId, name: details.name, player }} />
  </form>;
}

/** The pitch in semitones and the length of one pass through the wave at that pitch */
function PitchMeaning({ pitch, duration }: { pitch: number; duration: number | null }) {
  const steps = semitones(pitch);
  if (Math.abs(steps) < 0.005) return <>Original pitch</>;
  const size = Math.abs(steps);
  const cents = Math.round(steps * 100);
  const words = `${steps > 0 ? "+" : "\u2212"}${size.toLocaleString("en-US", { maximumFractionDigits: 2 })} semitone${Math.abs(size - 1) < 0.005 ? "" : "s"}`;
  const hint = `${pitch.toLocaleString("en-US", { maximumFractionDigits: 5 })}× the wave's speed: ${Math.abs(cents).toLocaleString("en-US")} cents ${cents > 0 ? "higher" : "lower"}`
    + (duration ? `. One pass through the wave takes ${time(duration / pitch)} rather than ${time(duration)}` : "");
  // The space before the length is where a narrow row wraps.
  return <span title={hint}>{words}{duration ? <> · {time(duration / pitch)}</> : null}</span>;
}

function PlayerChoice({ draft, set, busy, players }: {
  draft: Draft; set(key: string, value: string): void; busy: boolean; players: WaveDetails["players"];
}) {
  const current = String(draft.playerId);
  return <label className={wave.choice} title="The player the game plays the sound on, which limits how many of its sounds play at once">
    <select aria-label="Player" value={current} disabled={busy || !players.length} onChange={event => set("playerId", event.target.value)}>
      {!players.some(choice => String(choice.id) === current) && <option value={current}>Unknown player {current}</option>}
      {players.map(choice => <option key={choice.id} value={choice.id}>{choice.name} ({choice.id})</option>)}
    </select>
  </label>;
}

function semitones(pitch: number): number {
  return OCTAVE * Math.log2(pitch);
}

/** Like "Center", "38% left" or "Full right" */
function panned(pan: number): string {
  const offset = pan - MIDDLE;
  if (offset === 0) return "Center";
  if (pan <= 0) return "Full left";
  if (pan >= 127) return "Full right";
  return offset < 0 ? `${Math.round(-offset / MIDDLE * 100)}% left` : `${Math.round(offset / (127 - MIDDLE) * 100)}% right`;
}

function changed(draft: Draft, baseline: Draft, keys: string[]): boolean {
  return keys.some(key => draft[key] !== baseline[key]);
}
