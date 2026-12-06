// Details for a sequence, laid out like Details for a stream or a wave. Below
// the track timeline and the facts come the settings, the game info and the
// Source section. The overview arrives from the host after the details.

import { useState, useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type { SequenceDetails } from "../../../../shared/sequences";
import view from "../../../ui/details/Details.module.css";
import { type SourceFact, SourceSection } from "../../../ui/details/InspectorParts";
import { ErrorDetails } from "../../../ui/notify/ErrorDetails";
import { SoundVersions } from "../../history/SoundVersions";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { getSequenceDetails } from "../detailsHost";
import { GameInfoSections } from "../GameInfoSections";
import { InspectorHeader } from "../InspectorHeader";
import { inspectorVerbs } from "../inspectorActions";
import { SoundIdentity } from "../SoundIdentity";
import { Transport } from "../stream/StreamInspector";
import { formatBytes, useSoundDetails } from "../useSoundDetails";
import { editorHint as editorWords, FILE_ALONE, fileHint } from "./inspectorWords";
import { SequenceSettings } from "./SequenceSettings";
import { Facts, Timeline, TimeRuler, useSequenceOverview } from "./SequenceTimeline";
import seq from "./SequenceView.module.css";

/**
 * Details for a sequence: its timeline, playback and settings. onOpen opens
 * the sequence in the editor.
 */
export function SequenceInspector({
  archive,
  sound,
  player,
  onOpen,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  onOpen(): void;
}) {
  const { details, setDetails, error, errorDetails, retry } = useSoundDetails<
    SequenceDetails & { peaksPending?: boolean }
  >(archive, sound, getSequenceDetails);

  // The timeline shows the variation picked in the player while the player
  // holds this sound. The snapshot is a string, so the inspector renders again
  // only when the pick changes, not with every tick of playback.
  const variation = useSyncExternalStore(player.subscribe, () => {
    const { documentId, sound: held, selection } = player.getSnapshot();
    const mine = documentId === archive.id && held?.sound_id === sound.sound_id && !selection.sequenceDraft;

    return mine ? selection.variation : undefined;
  });
  const overview = useSequenceOverview(archive, sound, variation);

  // The hovered track. The timeline's lanes and their legend highlight it.
  const [focus, setFocus] = useState<number | null>(null);
  return (
    <section
      className={`${view.inspector} ${seq.inspector}`}
      aria-label="Sequence details"
      aria-busy={!details && !error}
    >
      <InspectorHeader
        archive={archive}
        sound={sound}
        verbs={inspectorVerbs({
          kind: "SEQ",
          readOnly: archive.readOnly,
          editor: details ? details.status === "ready" : undefined,
          file: Boolean(archive.file),
        })}
        editor={{ open: onOpen, enabled: details?.status === "ready", hint: details ? editorHint(details) : undefined }}
        identity={
          <SoundIdentity
            kind="sequence"
            platform={details?.platform ?? archive.platform}
            extension={details?.file?.extension}
            version={details?.file?.version ?? undefined}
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
            <Timeline
              archive={archive}
              sound={sound}
              player={player}
              details={details}
              overview={overview}
              focus={focus}
              onFocus={setFocus}
            />
            {overview.value && !details.empty && <TimeRuler overview={overview.value} />}
            {/* Reserve ruler height while the overview loads. */}
            {overview.status === "pending" && !details.empty && (
              <div className={view.ruler} aria-hidden="true">
                <span>{"\u00a0"}</span>
              </div>
            )}
            <Transport
              archive={archive}
              sound={sound}
              player={player}
              audio={{ duration: overview.value?.seconds ?? null }}
              empty={details.empty}
            />
            <Facts archive={archive} sound={sound} player={player} details={details} overview={overview} />
          </div>

          {archive.file ? (
            <SequenceFileNote details={details} />
          ) : (
            <>
              <SequenceSettings
                archive={archive}
                details={details}
                overview={overview}
                player={player}
                onEdited={setDetails}
              />

              <GameInfoSections archive={archive} sound={sound} />
              <SoundVersions archive={archive} sound={sound} />

              <SourceSection facts={sourceFacts(details)} groups={details.groups} soundSets={[]} />
            </>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The Instruments section for a sequence file opened on its own. Without an
 * archive the file has no bank to play its notes. The section says so.
 */
function SequenceFileNote({ details }: { details: SequenceDetails }) {
  return (
    <section className={view.section}>
      <h4 className={view.heading}>Instruments</h4>
      {details.status !== "ready" && details.error && (
        <p className={seq.problem} role="status" data-calm="">
          {details.error}
        </p>
      )}
      {details.banks.length === 0 && <p className={view.note}>{FILE_ALONE}</p>}
    </section>
  );
}

/** The tooltip of Open in editor. It names the language the code shows in. */
function editorHint(details: SequenceDetails): string {
  return editorWords(details.readOnly, details.dialect ?? `${details.platform} MML`);
}

/** Format the sequence file and its size for Source. */
function sourceFacts({ file }: SequenceDetails): SourceFact[] {
  if (!file) {
    return [];
  }

  return [
    { label: "File", value: `${file.kind} ${file.id}`, hint: fileHint(file) },
    { label: "Size", value: formatBytes(file.size) },
  ];
}
