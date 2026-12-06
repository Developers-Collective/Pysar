// A Switch recording's settings (pysar/ui/views/alto_recordings.py). A
// recording stores its loop and its audio. The markers of its BARS entry are
// edited here too. Replace audio keeps the channel layout. It also keeps the
// codec unless another encoding is picked.

import { useEffect, useId, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../../shared/archives";
import type { StreamDetails } from "../../../../shared/details";
import { useMounted } from "../../../core/useMounted";
import view from "../../../ui/details/Details.module.css";
import { useInlineError } from "../../../ui/notify/ErrorDetails";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { editStreamEntry, replaceStreamAudio } from "../detailsHost";
import {
  ARCHIVE_CLOSED,
  AUDIO_REPLACED,
  alsoPlaysIn,
  LOOP_END_HINT,
  loopRangeError,
  MARKER_ERROR,
  NO_CHANGES,
  NO_REPLACING,
  recordingChanged,
} from "../fieldWords";
import { CheckField, FormActions, NumberField } from "../SoundSettingsFields";
import { type Draft, type FieldSpec } from "../soundSettingsModel";
import { markerName } from "./RecordingRecord";
import styles from "./StreamInspector.module.css";

const KEEP = "";

function baselineOf(details: StreamDetails): Draft {
  const audio = details.audio;
  const draft: Draft = {
    looping: Boolean(audio?.loop),
    loopStart: String(audio?.loop?.start ?? 0),
    loopEnd: String(audio?.loop?.end ?? audio?.samples ?? 0),
  };
  details.recording?.metadata?.markers.forEach((marker, index) => {
    draft[markerKey(index)] = String(marker.start);
  });
  return draft;
}

function markerKey(index: number): string {
  return `marker${index}`;
}

/**
 * The form for a Switch recording in Details. It edits the loop and the
 * markers, and it replaces the audio in the chosen encoding.
 */
export function RecordingEditor({
  archive,
  details,
  player,
  onEdited,
}: {
  archive: ArchiveDocument;
  details: StreamDetails;
  player: SoundPlayer;
  onEdited(details: StreamDetails): void;
}) {
  const id = useId();
  const recording = details.recording!;
  const samples = details.audio?.samples ?? 0;
  const baseline = baselineOf(details);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [codec, setCodec] = useState(KEEP);
  const [busy, setBusy] = useState(false);

  // The error of the last edit, with the technical details the host sent.
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  const key = JSON.stringify(baseline);
  useEffect(() => {
    setDraft(baseline);
  }, [key]);
  useEffect(() => {
    if (!archive.dirty) {
      setMessage("");
    }
  }, [archive.dirty]);

  const markers = recording.metadata?.markers ?? [];
  const loopChanged =
    draft.looping !== baseline.looping ||
    (Boolean(draft.looping) && (draft.loopStart !== baseline.loopStart || draft.loopEnd !== baseline.loopEnd));
  const markersChanged = markers.some((_, index) => draft[markerKey(index)] !== baseline[markerKey(index)]);
  const changed = loopChanged || markersChanged;
  const specs: FieldSpec[] = [
    { key: "loopStart", label: "Loop start", kind: "int", max: Math.max(0, samples - 1), hint: "In samples" },
    { key: "loopEnd", label: "Loop end", kind: "int", min: 1, max: samples, hint: LOOP_END_HINT },
  ];
  const markerSpecs: FieldSpec[] = markers.map((marker, index) => ({
    key: markerKey(index),
    label: markerName(marker),
    kind: "int",
    hint: "Start in samples",
  }));

  function set(name: string, value: string | boolean) {
    setDraft(current => ({ ...current, [name]: value }));
    setError("");
    setMessage("");
  }
  function reset() {
    setDraft(baseline);
    setError("");
    setMessage("");
  }

  async function run<T>(work: () => Promise<T>, done: (result: T) => void) {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await work();
      if (mounted.current) {
        done(result);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  function apply() {
    if (!changed) {
      return;
    }

    const start = Number(draft.loopStart);
    const end = Number(draft.loopEnd);
    if (
      loopChanged &&
      draft.looping &&
      !(Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start < end && end <= samples)
    ) {
      setError(loopRangeError(samples));
      return;
    }

    // The markers go as a flat list of starts. The host bridge flattens
    // objects nested in a list.
    const moved = markers.map((_, index) => Number(draft[markerKey(index)]));
    if (markersChanged && moved.some(start => !Number.isInteger(start) || start < 0)) {
      setError(MARKER_ERROR);
      return;
    }
    const patch = {
      ...(loopChanged ? { loop: draft.looping ? { start, end } : null } : {}),
      ...(markersChanged ? { markers: moved } : {}),
    };
    void run(
      () => editStreamEntry(archive.id, details.soundId, patch),
      result => {
        if (!result || "error" in result) {
          setError(result && "error" in result ? result.error : ARCHIVE_CLOSED);
          return;
        }
        if (result.changed && loopChanged) {
          player.replay(archive.id, details.soundId);
        }
        onEdited(result.details);
        setMessage(result.changed ? recordingChanged(loopChanged, markersChanged) : NO_CHANGES);
      },
    );
  }

  function replace() {
    void run(
      () =>
        replaceStreamAudio(archive.id, details.soundId, archive.editRevision, codec === KEEP ? null : Number(codec)),
      result => {
        if (!result) {
          setError(NO_REPLACING);
        } else if ("error" in result) {
          setError(result.error);
        } else if (result.replaced) {
          player.replay(archive.id, details.soundId);
          setMessage(AUDIO_REPLACED);
        }
      },
    );
  }

  const form = { id, changed, busy, error, errorDetails: failure?.details, message, reset };
  return (
    <form
      id={id}
      aria-label="Edit recording"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        apply();
      }}
    >
      <CheckField spec={{ key: "looping", label: "Loop", kind: "bool" }} draft={draft} set={set} busy={busy} />
      {draft.looping &&
        specs.map(spec => <NumberField key={spec.key} spec={spec} draft={draft} set={set} busy={busy} />)}
      {markerSpecs.map(spec => (
        <NumberField key={spec.key} spec={spec} draft={draft} set={set} busy={busy} />
      ))}
      <label className={styles.field}>
        <span>Encoding</span>
        <select aria-label="Encoding" value={codec} disabled={busy} onChange={event => setCodec(event.target.value)}>
          <option value={KEEP}>Keep {details.audio?.codec ?? "current"}</option>
          {recording.codecs.map(choice => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      <div className={view.actions}>
        <button type="button" disabled={busy} onClick={replace}>
          Replace audio…
        </button>
      </div>
      {recording.sounds > 1 && <p>{alsoPlaysIn(recording.sounds - 1)}</p>}
      {recording.modFolder && <p title={recording.modFolder}>Saves to {recording.modFolder}</p>}
      <FormActions form={form} kind="stream" />
    </form>
  );
}
