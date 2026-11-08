import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import type { WaveDetails } from "../../shared/details";
import type { SoundPlayer } from "./SoundPlayer";
import { SourceChips, type SourceChip } from "./InspectorParts";
import { SoundIdentity } from "./SoundIdentity";
import { InspectorSoundName } from "./SoundName";
import { Facts, Ruler, Transport } from "./StreamInspector";
import { useSoundDetails } from "./useSoundDetails";
import { WaveEntryEditor } from "./WaveEntryEditor";
import { SoundVersions } from "./SoundVersions";
import { Waveform } from "./Waveform";
import view from "./StreamView.module.css";
import wave from "./WaveView.module.css";

// The wave sound inspector, laid out like the stream inspector. Waveform and facts come first.
// Then the sound and note settings and where it sits in the archive.

export function WaveInspector({ archive, sound, player }: { archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer }) {
  const { details, setDetails, error, retry } = useSoundDetails(archive, sound, window.desktop.getWaveDetails);
  const audio = details?.audio ?? null;
  // The stream inspector's ruler, transport and facts only need header fields. Waves have no
  // tracks.
  const header = audio && { ...audio, tracks: [], tracksFrom: "stream" as const };
  return <section className={`${view.inspector} ${wave.inspector}`} aria-label="Wave details" aria-busy={!details && !error}>
    <header className={view.header}>
      <div className={view.kicker}>
        <SoundIdentity kind="wave" platform={details?.platform ?? archive.platform} extension={details?.wave?.extension} version={audio?.version} empty={details?.empty} />
        {archive.dirty && <button type="button" className={view.save} onClick={() => { void window.desktop.saveArchive(archive.id); }}>Save archive</button>}
      </div>
      <InspectorSoundName archive={archive} sound={sound} />
    </header>

    {error ? <div className={view.problem} role="alert"><p>{error}</p><button type="button" onClick={retry}>Retry</button></div>
      : !details ? <div className={view.loading} role="status" aria-label="Loading details"><span /><span /><span /></div> : <>
        <div className={view.hero}>
          {audio && header ? <>
            <Waveform kind="wave" peaks={details.peaks} pending={details.peaksPending} samples={audio.samples} loop={audio.loop} duration={audio.duration}
              documentId={archive.id} sound={sound} player={player} />
            <Ruler audio={header} />
            <Transport archive={archive} sound={sound} player={player} audio={header} empty={details.empty} />
            <Facts audio={header} />
          </> : <div className={view.missing}>
            <strong>Wave unreadable</strong>
            {details.audioError && <p>{details.audioError}</p>}
          </div>}
        </div>

        <WaveEntryEditor archive={archive} details={details} player={player} onEdited={setDetails} />

        <SoundVersions archive={archive} sound={sound} />

        <SourceChips details={details} chips={chips(details)} />
      </>}
  </section>;
}

function chips({ entry, wave: played, platform }: WaveDetails): SourceChip[] {
  const found: SourceChip[] = [{ label: `Entry ${entry.index}`, hint: "The entry of the wave sound data that the sound plays" }];
  if (played) {
    // On the Wii the wave sound data holds its own unnamed waves.
    const where = played.archive ?? (platform === "Wii" ? "the wave sound data's own waves" : `wave archive ${played.archiveId}`);
    found.push({ label: `Wave ${played.index} of ${played.count.toLocaleString("en-US")}`, hint: `The wave the note plays, of ${where}` });
    if (played.archive) found.push({ label: played.archive, hint: "The wave archive that holds the wave" });
  }
  return found;
}
