import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import type { StreamAudio, StreamDetails, StreamFile } from "../../shared/details";
import type { StreamLocationMode } from "../../shared/playback";
import { errorMessage, plural } from "../common";
import { CheckIcon, CloseIcon, FileIcon, LoopIcon, PauseIcon, PencilIcon, PlayIcon } from "../icons";
import type { SoundPlayer } from "./SoundPlayer";
import { SoundIdentity } from "./SoundIdentity";
import { breakable } from "./InspectorParts";
import { InspectorSoundName } from "./SoundName";
import { RecordingEditor } from "./RecordingEditor";
import { StreamEntryEditor } from "./StreamEntryEditor";
import { formatPlaybackTime as time } from "./playerTime";
import { formatBytes, useSoundDetails } from "./useSoundDetails";
import { Waveform } from "./Waveform";
import { GameInfoSections } from "./GameInfoSections";
import { RecordingUses } from "./RecordingUses";
import { SoundVersions } from "./SoundVersions";
import { useMounted } from "./useMounted";
import view from "./StreamView.module.css";

// The stream sound inspector. Waveform, transport and facts come first. The tracks and file
// follow, then the settings and archive location. WaveInspector reuses Ruler, Transport and
// Facts.

const STATUS: Record<StreamFile["status"], string> = {
  stored: "In the archive",
  found: "Found",
  missing: "Missing",
  replaced: "New audio",
  none: "No file",
};

export function StreamInspector({ archive, sound, player }: { archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer }) {
  const { details, setDetails, error, retry, refresh } = useSoundDetails(archive, sound, window.desktop.getStreamDetails);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);

  async function locate(mode: StreamLocationMode) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await player.findStreams(archive.id, sound.sound_id, mode);
      if (!mounted.current || !result) return;
      if (result !== true && "error" in result) setMessage(result.error);
      else {
        if (result !== true && !result.currentResolved) setMessage(`Found ${result.matched} of ${result.total} stream files. This one is still missing.`);
        refresh();
      }
    } catch (reason) {
      if (mounted.current) setMessage(errorMessage(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <StreamView archive={archive} sound={sound} player={player} details={details} error={error} busy={busy} message={message}
    onRetry={retry} onLocate={mode => { void locate(mode); }} onEdited={setDetails} />;
}

/** The stream inspector body, or the error that keeps the details away */
export function StreamView({ archive, sound, player, details, error, busy, message, onRetry, onLocate, onEdited }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; details: StreamDetails | null; error: string; busy: boolean; message: string;
  onRetry(): void; onLocate(mode: StreamLocationMode): void; onEdited(details: StreamDetails): void;
}) {
  const audio = details?.audio ?? null;
  const file = details?.file;
  return <section className={view.inspector} aria-label="Stream details" aria-busy={busy || (!details && !error)}>
    <header className={view.header}>
      <div className={view.kicker}>
        <SoundIdentity kind="stream" platform={details?.platform ?? archive.platform} extension={file?.extension} version={audio?.version} empty={details?.empty} />
        {archive.dirty && <button type="button" className={view.save} onClick={() => { void window.desktop.saveArchive(archive.id); }}>Save archive</button>}
      </div>
      <InspectorSoundName archive={archive} sound={sound} />
    </header>

    {error ? <div className={view.problem} role="alert"><p>{error}</p><button type="button" onClick={onRetry}>Try again</button></div>
      : !details || !file ? <div className={view.loading} role="status" aria-label="Loading details"><span /><span /><span /></div> : <>
        <div className={view.hero}>
          {audio ? <>
            <Waveform kind="stream" peaks={details.peaks} pending={details.peaksPending} samples={audio.samples} loop={audio.loop} duration={audio.duration}
              documentId={archive.id} sound={sound} player={player} />
            <Ruler audio={audio} />
            <Transport archive={archive} sound={sound} player={player} audio={audio} empty={details.empty} />
            <Facts audio={audio} />
            <StreamExportButton archive={archive} sound={sound} extension={file.extension} />
          </> : <div className={view.missing}>
            <strong>{file.status === "missing" ? "Stream file missing" : "Stream unreadable"}</strong>
            {details.audioError && <p>{details.audioError}</p>}
            {file.status === "missing" && <>
              <p>Locate the file or choose a folder. The stored path is unchanged.</p>
              <div className={view.actions}>
                <button type="button" className={view.primary} disabled={busy} onClick={() => onLocate("file")}>Locate {file.extension} file…</button>
                <button type="button" disabled={busy} onClick={() => onLocate("folder")}>Choose folder…</button>
              </div>
            </>}
            {message && <p role="status">{message}</p>}
          </div>}
        </div>

        {audio && audio.tracks.length > 0 && <Tracks audio={audio} flags={details.limits.streamTracks > 1 ? details.settings.trackFlags : undefined} />}
        <FileSection archive={archive} details={details} player={player} onEdited={onEdited} />
        <GameInfoSections archive={archive} sound={sound} />
        {archive.family === "Alto" && <RecordingUses archive={archive} sound={sound} />}

        <section className={view.section}>
          <h4 className={view.heading}>{details.recording ? "Recording" : "Settings"}</h4>
          {archive.readOnly ? <p className={view.note}>This collection is read-only.</p> : <div className={view.settings}>
            {details.recording ? <RecordingEditor archive={archive} details={details} player={player} onEdited={onEdited} />
              : <StreamEntryEditor archive={archive} details={details} player={player} onEdited={onEdited} />}
          </div>}
        </section>

        <SoundVersions archive={archive} sound={sound} />

        <footer className={view.source}>
          <span>Sound {details.soundId}</span>
          {details.fileId !== null && <span>File {details.fileId}</span>}
          {details.groups.map(group => <span key={`group:${group}`}>{group}</span>)}
          {details.soundSets.map(set => <span key={`set:${set}`}>{set}</span>)}
        </footer>
      </>}
  </section>;
}

/** Exports the stream as a WAV with its loop at the stream's own rate, or as the platform's
    stream file (extension, like .ast). */
function StreamExportButton({ archive, sound }: { archive: ArchiveDocument; sound: SoundRow; extension: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const exportStream = async (opus = false) => {
    setBusy(true);
    setNote(null);
    try {
      const result = opus
        ? await window.desktop.exportOpusStream(archive.id, sound.sound_id)
        : await window.desktop.exportStream(archive.id, sound.sound_id);
      if (result === null) setNote({ text: `${opus ? "Opus BWAV" : "Stream"} export is unavailable.`, error: true });
      else if (result.error) setNote({ text: result.error, error: true });
      else if (result.saved) setNote({ text: `Saved ${result.path?.split(/[\\/]/).pop() ?? "it"}.`, error: false });
    } catch (error) {
      setNote({ text: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  };
  return <>
    <div className={view.actions}>
      <button type="button" disabled={busy} onClick={() => { void exportStream(); }}>Export as WAV…</button>
      {archive.family === "Alto" && <button type="button" disabled={busy} onClick={() => { void exportStream(true); }}
        title="Save a separate BWAV with lossy Opus compression at 48 kHz, preserving its loop">Export as Opus BWAV…</button>}
    </div>
    {note && <p className={view.note} role={note.error ? "alert" : "status"}>{note.text}</p>}
  </>;
}

/** Start, loop and end times under the waveform */
export function Ruler({ audio }: { audio: StreamAudio }) {
  const loop = audio.loop && audio.samples > 0 ? audio.loop.start / audio.samples : null;
  // Label the loop start only when it doesn't crowd the ends.
  const named = loop !== null && loop > 0.14 && loop < 0.86;
  return <div className={view.ruler} aria-hidden="true">
    <span>0:00</span>
    {named && <span className={view.loopMark} style={{ left: `${loop * 100}%` }}>{time(audio.loop!.start / audio.sampleRate)}</span>}
    <span>{time(audio.duration)}</span>
  </div>;
}

/** Play button and clock. The length is the player's timing when known, since pitch makes it
    differ from the file's length. empty is the reason an empty sound can't play. */
export function Transport({ archive, sound, player, audio, empty }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; audio: { duration: number | null }; empty?: string | null;
}) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const current = state.documentId === archive.id && state.sound?.sound_id === sound.sound_id;
  const playing = current && (state.status === "playing" || state.status === "loading");
  const heard = current && ["playing", "paused", "loading"].includes(state.status);
  // The clock shows when there's no length yet, like a sequence the host is still timing.
  const length = (heard ? state.duration : null) ?? player.knownDuration(archive.id, sound.sound_id) ?? audio.duration;
  const silent = Boolean(empty) && !heard;
  return <div className={view.transport}>
    <button type="button" className={view.play} data-playing={playing || undefined} aria-label={playing ? `Pause ${sound.name}` : `Play ${sound.name}`}
      disabled={silent} title={silent ? empty! : undefined} onClick={() => player.toggle(archive.id, sound)}>
      {playing ? <PauseIcon /> : <PlayIcon />}
    </button>
    <span className={view.clock}><strong>{time(heard ? Math.min(state.position, length ?? Infinity) : 0)}</strong>
      <span> / {length === null ? "\u2013:\u2013\u2013" : time(length)}</span></span>
  </div>;
}

export function Facts({ audio }: { audio: StreamAudio }) {
  const channels = audio.channels === 1 ? "Mono" : audio.channels === 2 ? "Stereo" : `${audio.channels} channels`;
  const loop = audio.loop;
  return <>
    <dl className={view.facts}>
      <div title={loop ? `From sample ${loop.start.toLocaleString("en-US")} to ${loop.end.toLocaleString("en-US")}` : undefined}>
        <dt><LoopIcon />Loop</dt><dd>{loop ? `${time(loop.start / audio.sampleRate)} – ${time(loop.end / audio.sampleRate)}` : "None"}</dd>
      </div>
      <div><dt>Rate</dt><dd>{rate(audio.sampleRate)}</dd></div>
      <div><dt>Channels</dt><dd>{channels}</dd></div>
      {/* Non-breaking hyphens so DSP-ADPCM stays on one line */}
      <div><dt>Encoding</dt><dd>{audio.codec.replaceAll("-", "\u2011")}</dd></div>
    </dl>
    <p className={view.samples}>{audio.samples.toLocaleString("en-US")}{"\u00a0"}samples at {audio.sampleRate.toLocaleString("en-US")}{"\u00a0"}Hz</p>
  </>;
}

/** Like 32 kHz or 32.7 kHz */
function rate(hertz: number): string {
  const kilo = hertz / 1000;
  return `${Number.isInteger(kilo) ? kilo : kilo.toFixed(1)}\u00a0kHz`;
}

type Track = StreamAudio["tracks"][number];

/** Stored track volume and pan defaults */
const FULL = 127;
const MIDDLE = 64;

/** One lane per track across the stereo field, with its volume at the end. Pan numbers show
    only off center. Stored values are in each lane's hint. */
function Tracks({ audio, flags }: { audio: StreamAudio; flags: number | undefined }) {
  const { tracks } = audio;
  const archive = audio.tracksFrom === "archive";
  const intro = tracks.length > 1 ? "Layers the game can mix on their own, like drums that join in later.\n" : "";
  const source = archive ? "The archive stores this mix for the sound: change it under Settings, Track mix" : "This mix comes with the stream file";
  const heading = <h4 className={view.heading} title={intro + source}>
    Tracks <span>{plural(tracks.length, "track")}<span className={view.detail}>{archive ? " · set in the archive" : ` · ${plural(audio.channels, "channel")}`}</span></span>
  </h4>;
  // A single track skips its number and channels. The heading and facts already say them.
  const only = tracks.length === 1;
  const played = (index: number) => flags === undefined || Boolean(flags & (1 << index));
  // Mono tracks playing the channel of their own index don't need a channel label.
  const plain = tracks.every((track, index) => track.channels.length === 1 && track.channels[0] === index);
  return <section className={view.section}>
    {heading}
    <ol className={view.lanes}>
      <li className={view.axis} aria-hidden="true">
        <span className={view.field}><span>L</span><span>C</span><span>R</span></span>
        <span className={view.volumeHead}><span className={view.long}>Volume</span><span className={view.short}>Vol.</span></span>
      </li>
      {tracks.map((track, index) => {
        const off = !played(index);
        return <li key={index} className={view.lane} data-off={off || undefined} title={hint(track, only ? null : index, off)}>
          {!only && <span className={view.trackNumber}>{index + 1}</span>}
          {!only && !plain && <span className={view.trackChannels}>{channelList(track.channels)}</span>}
          <Lane track={track} />
          <span className={view.pan}>{side(track.pan)}</span>
          <span className={view.volume} data-level={track.volume === FULL ? "full" : track.volume > FULL ? "loud" : undefined}>{percent(track.volume)}</span>
        </li>;
      })}
    </ol>
  </section>;
}

/** A lane from full left to full right. The mark is a dot for one channel and a bar for more.
    It's fainter when quieter and ringed above full volume. */
function Lane({ track }: { track: Track }) {
  const style = { "--at": place(track.pan), "--level": 0.3 + 0.7 * Math.min(1, track.volume / FULL) } as CSSProperties;
  return <span className={view.field}>
    <span className={view.mark} style={style} data-stereo={track.channels.length > 1 || undefined} data-loud={track.volume > FULL || undefined} />
  </span>;
}

function hint(track: Track, index: number | null, off: boolean): string {
  return [
    index === null ? layout(track.channels) : `Track ${index + 1}: ${layout(track.channels)}`,
    `Volume ${percent(track.volume)}. Stored as ${track.volume}: 127 is full volume, up to 255 amplifies`,
    `Pan ${heard(track.pan)}. Stored as ${track.pan}: 0 is full left, 64 the middle, 127 full right`,
    ...(off ? ["The sound's settings leave this track out"] : []),
  ].join("\n");
}

/** Like "Stereo · channels 3 and 4" */
function layout(channels: number[]): string {
  const numbers = channels.map(channel => channel + 1);
  if (numbers.length === 1) return `Mono · channel ${numbers[0]}`;
  const list = numbers.length === 2 ? `${numbers[0]} and ${numbers[1]}` : numbers.join(", ");
  return `${numbers.length === 2 ? "Stereo" : `${numbers.length} channels`} · channels ${list}`;
}

/** Like 3–4, or "1, 4" when not consecutive */
function channelList(channels: number[]): string {
  const numbers = channels.map(channel => channel + 1);
  const run = numbers.every((number, index) => index === 0 || number - 1 === numbers[index - 1]);
  return run && numbers.length > 1 ? `${numbers[0]}–${numbers[numbers.length - 1]}` : numbers.join(", ");
}

/** Mark position 0-1 with 64 at the exact middle. The sides are uneven (0-64 and 64-127). */
function place(pan: number): number {
  const clamped = Math.min(127, Math.max(0, pan));
  return clamped <= MIDDLE ? clamped / MIDDLE / 2 : 0.5 + (clamped - MIDDLE) / (127 - MIDDLE) / 2;
}

/** Like L38 or R51. null at center. */
function side(pan: number): string | null {
  const offset = pan - MIDDLE;
  return offset === 0 ? null : offset < 0 ? `L${Math.round(-offset / 64 * 100)}` : `R${Math.round(offset / 63 * 100)}`;
}

/** Like "center" or "38% left" */
function heard(pan: number): string {
  const offset = pan - MIDDLE;
  return offset === 0 ? "center" : offset < 0 ? `${Math.round(-offset / 64 * 100)}% left` : `${Math.round(offset / 63 * 100)}% right`;
}

function percent(volume: number): string {
  return `${Math.round(volume / FULL * 100)}%`;
}

function FileSection({ archive, details, player, onEdited }: {
  archive: ArchiveDocument; details: StreamDetails; player: SoundPlayer; onEdited(details: StreamDetails): void;
}) {
  const { file, audio } = details;
  const path = file.path ?? file.storedPath;
  const name = path ? path.split(/[\\/]/).pop() : null;
  const meta = [file.size !== null ? formatBytes(file.size) : null, file.external ? "next to the archive" : file.status === "stored" ? "inside the archive" : null,
    file.prefetch ? "prefetch" : null, file.fileType && file.fileType !== "STREAM" ? file.fileType : null].filter(Boolean);
  return <section className={view.section}>
    <h4 className={view.heading}>File</h4>
    <div className={view.file} data-status={file.status}>
      <FileIcon className={view.fileIcon} />
      <span className={view.fileText}>
        <strong>{name ? breakable(name) : file.status === "stored" ? "Stored in the archive" : "No stream file"}</strong>
        {meta.length > 0 && <span>{meta.join(" · ")}</span>}
      </span>
      <span className={view.status}>{STATUS[file.status]}</span>
    </div>
    {(file.external || details.sourceName) && <dl className={view.paths}>
      {details.sourceName && <div><dt>Resource entry</dt><dd>{details.sourceName}</dd></div>}
      {/* Remount for another sound or a changed path, including by undo */}
      {file.storedPath && <StoredPath key={`${details.soundId}:${file.storedPath}`} archive={archive} details={details} player={player} onEdited={onEdited} />}
      {file.path && <div><dt>{file.status === "missing" ? "Looked for at" : file.status === "replaced" ? "Saved to" : "Found at"}</dt><dd>{file.path}</dd></div>}
    </dl>}
    {file.status === "replaced" && <p className={view.note}>Saving the archive writes the new audio there.</p>}
    {audio === null && file.status !== "missing" && file.fileType === "AAC" && <p className={view.note}>AAC playback is unavailable.</p>}
  </section>;
}

/** Worded like LOCKED in SoundSettingsFields.tsx */
const PATH_LOCKED = "Safe mode keeps this for the game, which finds the file by it. Turn safe mode off to change it.";

/** The archive's stored path for the stream file, editable in place via the pencil.

    Enter or blur applies it as an undoable archive edit and Esc cancels. The file itself isn't
    moved. The details just look for it at the new path. */
function StoredPath({ archive, details, player, onEdited }: {
  archive: ArchiveDocument; details: StreamDetails; player: SoundPlayer; onEdited(details: StreamDetails): void;
}) {
  const { file, soundId } = details;
  const stored = file.storedPath ?? "";
  const locked = archive.readOnly === true || file.pathProtected === true;
  const others = file.sharedWith ?? 0;
  // null while not editing.
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const mounted = useMounted();
  // The last refused path and its error, so blur doesn't resend it.
  const refused = useRef<{ path: string; error: string } | null>(null);
  const editing = draft !== null;

  // Select the whole path so typing or pasting replaces it.
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  // Turning safe mode on cancels the edit.
  useEffect(() => { if (locked) setDraft(null); }, [locked]);
  // Grow the textarea to fit the wrapped path.
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [draft]);

  function edit() {
    if (locked) return;
    refused.current = null;
    setError("");
    setDraft(stored);
  }

  /** Cancels the edit. refocus returns focus to the pencil after Esc or the cross. */
  function cancel(refocus: boolean) {
    setDraft(null);
    setError("");
    if (refocus) requestAnimationFrame(() => pencil.current?.focus());
  }

  async function apply(leaving: boolean) {
    if (draft === null || busy) return;
    // The archive stores forward slashes.
    const path = draft.trim().replaceAll("\\", "/");
    if (path === stored) { cancel(!leaving); return; }
    if (!path) { setError("Enter a file path."); return; }
    if (leaving && path === refused.current?.path) { setError(refused.current.error); return; }
    // Show what's sent, since a refusal message refers to it.
    setDraft(path);
    setBusy(true);
    setError("");
    try {
      const result = await window.desktop.editStreamEntry(archive.id, soundId, { storedPath: path });
      if (result && !("error" in result) && result.changed) player.replay(archive.id, soundId);
      if (!mounted.current) return;
      if (!result || "error" in result) {
        refused.current = { path, error: result ? result.error : "This archive is no longer available." };
        setError(refused.current.error);
        return;
      }
      onEdited(result.details);
      setDraft(null);
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const hint = archive.readOnly ? "This audio collection opens read-only." : locked ? PATH_LOCKED : [
    "Change the path the archive stores. The file isn't moved: the sound plays what's at the new path",
    ...(others > 0 ? [`Also the file of ${plural(others, "other sound")}, whose path changes with it`] : []),
  ].join("\n");
  // The buttons beside the field keep its focus so blur doesn't apply first.
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  return <div className={view.storedPath} data-editing={editing || undefined} data-missing={file.status === "missing" || undefined}>
    <dt>
      <span>Stored as</span>
      {!editing ? <button ref={pencil} type="button" className={view.pathButton} aria-label="Edit stored path" aria-disabled={locked || undefined}
        title={hint} onClick={edit}><PencilIcon /></button>
        : busy ? <span className={view.pathBusy} role="status">Applying…</span>
        : <span className={view.pathActions}>
          <button type="button" className={view.pathButton} aria-label="Apply path" title="Apply (Enter)" onMouseDown={keepFocus}
            onClick={() => { void apply(false); }}><CheckIcon /></button>
          <button type="button" className={view.pathButton} aria-label="Cancel" title="Cancel (Esc)" onMouseDown={keepFocus}
            onClick={() => cancel(true)}><CloseIcon /></button>
        </span>}
    </dt>
    <dd>{editing ? <textarea ref={field} className={view.pathField} aria-label="Stored path" rows={1} value={draft} autoFocus readOnly={busy}
      spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" aria-invalid={Boolean(error) || undefined}
      title="Relative to the archive, with forward slashes. Enter applies, Esc puts it back"
      onChange={event => { setDraft(event.target.value.replace(/[\r\n]+/g, "")); setError(""); }}
      onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void apply(false); }
        else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(true); }
      }}
      // hasFocus: don't apply when the window loses focus. The field is still there on return.
      onBlur={() => { if (document.hasFocus()) void apply(true); }} /> : stored}</dd>
    {error && <dd className={view.pathError} role="alert">{error}</dd>}
  </div>;
}
