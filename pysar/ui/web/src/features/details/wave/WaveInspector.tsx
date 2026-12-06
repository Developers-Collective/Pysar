// The Details panel of a wave sound, laid out like a stream sound's. The
// waveform and facts come first. Below them are the sound and note settings
// and where the sound sits in the archive.

import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type { WaveDetails } from "../../../../shared/details";
import view from "../../../ui/details/Details.module.css";
import { type SourceFact, SourceSection } from "../../../ui/details/InspectorParts";
import { ErrorDetails } from "../../../ui/notify/ErrorDetails";
import { SoundVersions } from "../../history/SoundVersions";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { getWaveDetails } from "../detailsHost";
import { ENTRY_HINT, WAVE_ARCHIVE_HINT, waveHint, waveOf, waveSource } from "../detailsWords";
import { EncodingPicker } from "../EncodingPicker";
import { InspectorHeader } from "../InspectorHeader";
import { inspectorVerbs } from "../inspectorActions";
import { SoundIdentity } from "../SoundIdentity";
import { Facts, Ruler, Transport } from "../stream/StreamInspector";
import { useSoundDetails } from "../useSoundDetails";
import { Waveform } from "../Waveform";
import { WaveEntryEditor } from "./WaveEntryEditor";
import wave from "./WaveView.module.css";

/**
 * The Details panel of a wave sound. It loads the sound's details and shows
 * its waveform, playback and settings. The envelope can be edited there.
 */
export function WaveInspector({
  archive,
  sound,
  player,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
}) {
  const { details, setDetails, error, errorDetails, retry } = useSoundDetails(archive, sound, getWaveDetails);
  const audio = details?.audio ?? null;

  // The stream inspector's Ruler, Transport and Facts read only the header
  // fields of a stream's audio. A wave has no tracks, so its header gets an
  // empty track list.
  const header = audio && { ...audio, tracks: [], tracksFrom: "stream" as const };
  return (
    <section className={`${view.inspector} ${wave.inspector}`} aria-label="Wave details" aria-busy={!details && !error}>
      <InspectorHeader
        archive={archive}
        sound={sound}
        verbs={inspectorVerbs({
          kind: "WAVE",
          readOnly: archive.readOnly,
          family: archive.family,
          file: Boolean(archive.file),
        })}
        identity={
          <SoundIdentity
            kind="wave"
            platform={details?.platform ?? archive.platform}
            extension={details?.wave?.extension}
            version={audio?.version}
            empty={details?.empty}
          />
        }
      />

      {error ? (
        <div className={view.problem} role="alert">
          <p>{error}</p>
          <ErrorDetails details={errorDetails} />
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      ) : !details ? (
        <div className={view.loading} role="status" aria-label="Loading details">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <>
          <div className={view.hero}>
            {audio && header ? (
              <>
                <Waveform
                  kind="wave"
                  peaks={details.peaks}
                  pending={details.peaksPending}
                  samples={audio.samples}
                  loop={audio.loop}
                  duration={details.played ?? audio.duration}
                  documentId={archive.id}
                  sound={sound}
                  player={player}
                />
                <Ruler audio={header} played={details.played} />
                <Transport
                  archive={archive}
                  sound={sound}
                  player={player}
                  audio={{ duration: details.played ?? audio.duration }}
                  empty={details.empty}
                />
                <Facts
                  audio={header}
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
              </>
            ) : (
              <div className={view.missing}>
                <strong>Wave unreadable</strong>
                {details.audioError && <p>{details.audioError}</p>}
              </div>
            )}
          </div>

          {/* Standalone waves store samples and loops but no sound settings. */}
          {!archive.file && (
            <>
              <WaveEntryEditor archive={archive} details={details} player={player} onEdited={setDetails} />

              <SoundVersions archive={archive} sound={sound} />

              <SourceSection facts={sourceFacts(details)} groups={details.groups} soundSets={details.soundSets} />
            </>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The Source section's facts: the file of the wave sound data, the entry the
 * sound plays and the wave that the note plays.
 */
function sourceFacts({ fileId, entry, wave: played, platform }: WaveDetails): SourceFact[] {
  const found: SourceFact[] = [];
  if (fileId !== null) {
    found.push({ label: "File", value: String(fileId) });
  }

  found.push({ label: "Entry", value: String(entry.index), hint: ENTRY_HINT });
  if (played) {
    const where = waveSource(played.archive ?? null, platform === "Wii", played.archiveId);
    found.push({ label: "Wave", value: waveOf(played.index, played.count), hint: waveHint(where) });
    if (played.archive) {
      found.push({ label: "Wave archive", value: played.archive, hint: WAVE_ARCHIVE_HINT });
    }
  }

  return found;
}
