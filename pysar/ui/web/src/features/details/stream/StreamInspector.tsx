import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type { StreamAudio, StreamDetails } from "../../../../shared/details";
import type { FileSearchMode } from "../../../../shared/playback";
import { errorMessage } from "../../../core/common";
import { useMounted } from "../../../core/useMounted";
import view from "../../../ui/details/Details.module.css";
import { SourceSection } from "../../../ui/details/InspectorParts";
import { PauseIcon, PlayIcon } from "../../../ui/icons";
import { ErrorDetails } from "../../../ui/notify/ErrorDetails";
import { SoundVersions } from "../../history/SoundVersions";
import { formatPlaybackTime as time } from "../../player/playerTime";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { list } from "../../soundActions/commandContext";
import { getStreamDetails } from "../detailsHost";
import { COLLECTION_READ_ONLY, foundOthers, LOCATE_NOTE, loopTitle, playLabel, samplesAt } from "../detailsWords";
import { EncodingPicker } from "../EncodingPicker";
import { GameInfoSections } from "../GameInfoSections";
import { InspectorHeader } from "../InspectorHeader";
import { inspectorVerbs } from "../inspectorActions";
import { SoundIdentity } from "../SoundIdentity";
import { useSoundDetails } from "../useSoundDetails";
import { Waveform } from "../Waveform";
import { RecordingEditor } from "./RecordingEditor";
import { RecordingRecord } from "./RecordingRecord";
import { RecordingUses } from "./RecordingUses";
import { RegionList } from "./RegionList";
import { StreamEntryEditor } from "./StreamEntryEditor";
import { FileSection } from "./StreamFileSection";
import { RegionTimeline } from "./StreamRegions";
import { Tracks } from "./StreamTracks";
import { useRegionEditor } from "./useRegionEditor";

/**
 * The Details panel of a stream sound. It loads the sound's details from the
 * host and runs Locate when the stream file is missing.
 */
export function StreamInspector({
  archive,
  sound,
  player,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
}) {
  const { details, setDetails, error, errorDetails, retry, refresh } = useSoundDetails(
    archive,
    sound,
    getStreamDetails,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);

  async function locate(mode: FileSearchMode) {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await player.findFiles(archive.id, details?.file.storedPath ?? null, mode);
      if (!mounted.current || !result) {
        return;
      }

      if (result !== true && "error" in result) {
        setMessage(result.error);
      } else {
        if (result !== true && !result.currentResolved) {
          setMessage(foundOthers(result.matched, result.total));
        }
        refresh();
      }
    } catch (reason) {
      if (mounted.current) {
        setMessage(errorMessage(reason));
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  return (
    <StreamView
      archive={archive}
      sound={sound}
      player={player}
      details={details}
      error={error}
      errorDetails={errorDetails}
      busy={busy}
      message={message}
      onRetry={retry}
      onLocate={mode => {
        void locate(mode);
      }}
      onEdited={setDetails}
    />
  );
}

/**
 * The Details panel of a stream sound, drawn from details. While details is
 * null the panel shows a loading placeholder. When error is set the panel
 * shows the error and Try again.
 */
export function StreamView({
  archive,
  sound,
  player,
  details,
  error,
  errorDetails,
  busy,
  message,
  onRetry,
  onLocate,
  onEdited,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  details: StreamDetails | null;
  error: string;

  /** Technical error text for the Details disclosure. */
  errorDetails?: string;
  busy: boolean;
  message: string;
  onRetry(): void;
  onLocate(mode: FileSearchMode): void;
  onEdited(details: StreamDetails): void;
}) {
  const audio = details?.audio ?? null;
  const file = details?.file;
  return (
    <section className={view.inspector} aria-label="Stream details" aria-busy={busy || (!details && !error)}>
      <InspectorHeader
        archive={archive}
        sound={sound}
        verbs={inspectorVerbs({
          kind: "STRM",
          readOnly: archive.readOnly,
          family: archive.family,
          file: Boolean(archive.file),
        })}
        identity={
          <SoundIdentity
            kind="stream"
            platform={details?.platform ?? archive.platform}
            extension={file?.extension}
            version={audio?.version}
            empty={details?.empty}
          />
        }
      />

      {error ? (
        <div className={view.problem} role="alert">
          <p>{error}</p>
          <ErrorDetails details={errorDetails} />
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : !details || !file ? (
        <div className={view.loading} role="status" aria-label="Loading details">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <>
          {audio ? (
            <AudioHero
              archive={archive}
              sound={sound}
              player={player}
              details={details}
              audio={audio}
              onEdited={onEdited}
            />
          ) : (
            <div className={view.hero}>
              <div className={view.missing}>
                <strong>{file.status === "missing" ? "Stream file missing" : "Stream unreadable"}</strong>
                {details.audioError && <p>{details.audioError}</p>}
                {file.status === "missing" && (
                  <>
                    <p>{LOCATE_NOTE}</p>
                    <div className={view.actions}>
                      <button type="button" className={view.primary} disabled={busy} onClick={() => onLocate("file")}>
                        {"Locate "}
                        {file.extension} file…
                      </button>
                      <button type="button" disabled={busy} onClick={() => onLocate("folder")}>
                        Search folder…
                      </button>
                    </div>
                  </>
                )}
                {message && <p role="status">{message}</p>}
              </div>
            </div>
          )}

          {audio && audio.tracks.length > 0 && (
            <Tracks
              audio={audio}
              flags={details.limits.streamTracks > 1 ? details.settings.trackFlags : undefined}
              file={Boolean(archive.file)}
            />
          )}
          {/* Standalone streams have no archive settings or game context. */}
          {!archive.file && (
            <>
              <FileSection archive={archive} details={details} player={player} onEdited={onEdited} />
              <GameInfoSections archive={archive} sound={sound} />
              {archive.family === "Alto" && <RecordingUses archive={archive} sound={sound} />}
              {details.recording && (
                <RecordingRecord recording={details.recording} sampleRate={audio?.sampleRate ?? null} />
              )}

              <section className={view.section}>
                <h4 className={view.heading}>{details.recording ? "Recording" : "Settings"}</h4>
                {archive.readOnly ? (
                  <p className={view.note}>{COLLECTION_READ_ONLY}</p>
                ) : (
                  <div className={view.settings}>
                    {details.recording ? (
                      <RecordingEditor archive={archive} details={details} player={player} onEdited={onEdited} />
                    ) : (
                      <StreamEntryEditor archive={archive} details={details} player={player} onEdited={onEdited} />
                    )}
                  </div>
                )}
              </section>

              <SoundVersions archive={archive} sound={sound} />

              <SourceSection
                facts={details.fileId === null ? [] : [{ label: "File", value: String(details.fileId) }]}
                groups={details.groups}
                soundSets={details.soundSets}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The waveform with the regions under it, the transport and the facts.
 * Below them comes the list of regions, when the stream has regions or its
 * format can hold them.
 */
function AudioHero({
  archive,
  sound,
  player,
  details,
  audio,
  onEdited,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  details: StreamDetails;
  audio: StreamAudio;
  onEdited(details: StreamDetails): void;
}) {
  const regions = useRegionEditor({ archive, sound, player, details, onEdited });
  return (
    <>
      <div className={view.hero}>
        <Waveform
          kind="stream"
          peaks={details.peaks}
          pending={details.peaksPending}
          samples={audio.samples}
          loop={audio.loop}
          duration={details.played ?? audio.duration}
          documentId={archive.id}
          sound={sound}
          player={player}
        />
        {regions && <RegionTimeline editor={regions} />}
        <Ruler audio={audio} played={details.played} />
        <Transport
          archive={archive}
          sound={sound}
          player={player}
          audio={{ duration: details.played ?? audio.duration }}
          empty={details.empty}
        />
        <Facts
          audio={audio}
          encoding={
            <EncodingPicker
              key={`${archive.id}/${sound.sound_id}`}
              archiveId={archive.id}
              source={{ soundId: sound.sound_id }}
              codec={audio.codec}
              disabled={archive.readOnly}
              onBeforeChange={() => player.stop()}
            />
          }
        />
      </div>
      {regions && (regions.regions.items.length > 0 || regions.regions.supported) && <RegionList editor={regions} />}
    </>
  );
}

/**
 * The times under a waveform: its start, its loop start and its end.
 *
 * played is how long the sound plays in seconds. A pitched sound plays its
 * audio faster or slower, and the times follow that. Without played they are
 * the audio's own.
 */
export function Ruler({ audio, played }: { audio: StreamAudio; played?: number | null }) {
  const loop = audio.loop && audio.samples > 0 ? audio.loop.start / audio.samples : null;
  const length = played ?? audio.duration;

  // Label the loop start only when it doesn't crowd the ends.
  const named = loop !== null && loop > 0.14 && loop < 0.86;
  return (
    <div className={view.ruler} aria-hidden="true">
      <span>0:00</span>
      {named && (
        <span
          className={view.loopMark}
          style={{
            left: `${loop * 100}%`,
          }}
        >
          {time(loop * length)}
        </span>
      )}
      <span>{time(length)}</span>
    </div>
  );
}

/**
 * The Play button and the clock of a sound.
 *
 * The clock's length comes from the player when the player knows it. Pitch
 * can make that length differ from the file's. Pass empty when the sound
 * holds no audio. The button is then disabled with empty as its hover text.
 */
export function Transport({
  archive,
  sound,
  player,
  audio,
  empty,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  audio: { duration: number | null };
  empty?: string | null;
}) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const current = state.documentId === archive.id && state.sound?.sound_id === sound.sound_id;
  const playing = current && (state.status === "playing" || state.status === "loading");
  const heard = current && ["playing", "paused", "loading"].includes(state.status);

  // The selected variation can have a different duration, so include the
  // player's selection when looking up the known duration.
  const known = player.knownDuration(archive.id, sound.sound_id, current ? state.selection : undefined);

  // length stays null while nobody knows it, like for a sequence that the
  // host is still timing. The clock then shows dashes.
  const length = (heard ? state.duration : null) ?? known ?? audio.duration;
  const silent = Boolean(empty) && !heard;
  return (
    <div className={view.transport}>
      <button
        type="button"
        className={view.play}
        data-playing={playing || undefined}
        aria-label={playLabel(sound.name, playing)}
        disabled={silent}
        title={silent ? empty! : undefined}
        onClick={() => {
          // The sound list plays its selected sound with its place in the
          // list. Next and Autoplay then go on from there.
          if (list?.archiveId === archive.id) {
            list.actions.play(sound);
          } else {
            player.toggle(archive.id, sound);
          }
        }}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <span className={view.clock}>
        <strong>{time(heard ? Math.min(state.position, length ?? Infinity) : 0)}</strong>
        <span> / {length === null ? "\u2013:\u2013\u2013" : time(length)}</span>
      </span>
    </div>
  );
}

/**
 * Show the audio's loop, sample rate, channels and encoding.
 *
 * Pass encoding to show an editable control in place of the codec label.
 */
export function Facts({ audio, encoding }: { audio: StreamAudio; encoding?: ReactNode }) {
  const channels = audio.channels === 1 ? "Mono" : audio.channels === 2 ? "Stereo" : `${audio.channels} channels`;
  const loop = audio.loop;

  return (
    <dl className={view.facts}>
      <div title={loop ? loopTitle(loop.start, loop.end) : undefined}>
        <dt>Loop</dt>
        <dd>{loop ? `${time(loop.start / audio.sampleRate)} – ${time(loop.end / audio.sampleRate)}` : "None"}</dd>
      </div>
      <div title={samplesAt(audio.samples, audio.sampleRate)}>
        <dt>Rate</dt>
        <dd>{rate(audio.sampleRate)}</dd>
      </div>
      <div>
        <dt>Channels</dt>
        <dd>{channels}</dd>
      </div>
      {/* Nonbreaking hyphens keep DSP-ADPCM on one line. */}
      <div>
        <dt>Encoding</dt>
        <dd>{encoding ?? audio.codec.replaceAll("-", "\u2011")}</dd>
      </div>
    </dl>
  );
}

/** Format a sample rate in Hz as "32 kHz" or "32.7 kHz". */
function rate(hertz: number): string {
  const kilo = hertz / 1000;
  return `${Number.isInteger(kilo) ? kilo : kilo.toFixed(1)}\u00a0kHz`;
}
