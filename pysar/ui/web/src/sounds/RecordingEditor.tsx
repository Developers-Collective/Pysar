import { useEffect, useId, useRef, useState } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { StreamDetails } from "../../shared/details";
import { errorMessage } from "../common";
import type { SoundPlayer } from "./SoundPlayer";
import { CheckField, FormActions, NumberField, type Draft, type FieldSpec } from "./SoundSettingsFields";
import { useMounted } from "./useMounted";
import styles from "./StreamInspector.module.css";
import view from "./StreamView.module.css";

// A Switch recording's settings (pysar/ui/views/alto_recordings.py). A recording stores its loop and its
// audio. Replacing the audio keeps the channel layout and, unless another encoding is picked, the codec.

const KEEP = "";

function baselineOf(details: StreamDetails): Draft {
  const audio = details.audio;
  return { looping: Boolean(audio?.loop), loopStart: String(audio?.loop?.start ?? 0), loopEnd: String(audio?.loop?.end ?? audio?.samples ?? 0) };
}

export function RecordingEditor({ archive, details, player, onEdited }: {
  archive: ArchiveDocument; details: StreamDetails; player: SoundPlayer; onEdited(details: StreamDetails): void;
}) {
  const id = useId();
  const recording = details.recording!;
  const samples = details.audio?.samples ?? 0;
  const baseline = baselineOf(details);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [codec, setCodec] = useState(KEEP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  const key = JSON.stringify(baseline);
  useEffect(() => { setDraft(baseline); }, [key]);
  useEffect(() => { if (!archive.dirty) setMessage(""); }, [archive.dirty]);

  const changed = draft.looping !== baseline.looping
    || (Boolean(draft.looping) && (draft.loopStart !== baseline.loopStart || draft.loopEnd !== baseline.loopEnd));
  const specs: FieldSpec[] = [
    { key: "loopStart", label: "Loop start", kind: "int", max: Math.max(0, samples - 1), hint: "In samples" },
    { key: "loopEnd", label: "Loop end", kind: "int", min: 1, max: samples, hint: "In samples. An end before the last sample cuts the recording there." },
  ];

  function set(name: string, value: string | boolean) { setDraft(current => ({ ...current, [name]: value })); setError(""); setMessage(""); }
  function reset() { setDraft(baseline); setError(""); setMessage(""); }

  async function run<T>(work: () => Promise<T>, done: (result: T) => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await work();
      if (mounted.current) done(result);
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally { pending.current = false; if (mounted.current) setBusy(false); }
  }

  function apply() {
    if (!changed) return;
    const start = Number(draft.loopStart), end = Number(draft.loopEnd);
    if (draft.looping && !(Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start < end && end <= samples)) {
      setError(`The loop must start before it ends, within ${samples.toLocaleString("en-US")} samples.`);
      return;
    }
    void run(() => window.desktop.editStreamEntry(archive.id, details.soundId, { loop: draft.looping ? { start, end } : null }), result => {
      if (!result || "error" in result) { setError(result && "error" in result ? result.error : "This archive is no longer available."); return; }
      if (result.changed) player.replay(archive.id, details.soundId);
      onEdited(result.details);
      setMessage(result.changed ? "Loop changed." : "No changes to apply.");
    });
  }

  function replace() {
    void run(() => window.desktop.replaceStreamAudio(archive.id, details.soundId, archive.editRevision, codec === KEEP ? null : Number(codec)), result => {
      if (!result) setError("Replacing audio is unavailable.");
      else if ("error" in result) setError(result.error);
      else if (result.replaced) { player.replay(archive.id, details.soundId); setMessage("Audio replaced."); }
    });
  }

  const form = { id, changed, busy, error, message, reset };
  return <form id={id} aria-label="Edit recording" noValidate onSubmit={event => { event.preventDefault(); apply(); }}>
    <CheckField spec={{ key: "looping", label: "Loop", kind: "bool" }} draft={draft} set={set} busy={busy} />
    {draft.looping && specs.map(spec => <NumberField key={spec.key} spec={spec} draft={draft} set={set} busy={busy} />)}
    <label className={styles.field}>
      <span>Encoding</span>
      <select aria-label="Encoding" value={codec} disabled={busy} onChange={event => setCodec(event.target.value)}>
        <option value={KEEP}>Keep {details.audio?.codec ?? "current"}</option>
        {recording.codecs.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
    </label>
    <div className={view.actions}>
      <button type="button" disabled={busy} onClick={replace}>Replace audio…</button>
    </div>
    {recording.sounds > 1 && <p>Also plays in {recording.sounds - 1} other {recording.sounds === 2 ? "sound" : "sounds"}.</p>}
    {recording.modFolder && <p title={recording.modFolder}>Saves to {recording.modFolder}</p>}
    <FormActions form={form} kind="stream" />
  </form>;
}
